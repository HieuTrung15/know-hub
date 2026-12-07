alter table public.user_settings
  add column ai_free_only boolean,
  add column skimming_enabled boolean,
  add column disabled_summary_providers text[]
    check (disabled_summary_providers <@ array['openai','anthropic','cloudflare']::text[]),
  drop constraint user_settings_ai_provider_override_check,
  add constraint user_settings_ai_provider_override_check check (ai_provider_override in ('openai','anthropic','cloudflare'));

alter table public.article_summaries add column source_references jsonb
  check (source_references is null or jsonb_typeof(source_references) = 'array');

create table public.skimming_sources (
  article_id uuid primary key references public.articles on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  source_url text not null check (length(source_url) <= 2048),
  file_id text not null check (length(file_id) between 1 and 200)
);

create table public.skimming_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  article_id uuid references public.articles on delete set null,
  job_id uuid references public.processing_jobs on delete set null,
  operation text not null check (operation in ('ingest','chat')),
  status text not null check (status in ('reserved','ok','error')),
  error_code text,
  created_at timestamptz not null default now()
);

create index skimming_requests_month on public.skimming_requests (created_at);
create index skimming_requests_owner_recent on public.skimming_requests (user_id, created_at desc);
alter table public.skimming_sources enable row level security;
alter table public.skimming_requests enable row level security;
revoke all on public.skimming_sources, public.skimming_requests from public, anon, authenticated;
grant all on public.skimming_sources, public.skimming_requests to service_role;

create function public.hub_skimming_reserve(owner uuid, article_uuid uuid, job_uuid uuid, operation text, allowance integer)
returns jsonb language plpgsql set search_path = '' as $$
declare
  month_utc timestamptz := date_trunc('month', now(), 'UTC');
  resume timestamptz;
  request_id uuid;
begin
  if allowance is null or allowance not between 1 and 1000 or
      (article_uuid is not null and not exists (
        select 1 from public.processing_jobs where id = job_uuid and user_id = owner and article_id = article_uuid
          and status = 'processing' and lease_until > now()
      )) or (article_uuid is null and job_uuid is not null) then
    raise exception using errcode = '22023', message = 'invalid_skimming_request';
  end if;

  -- Every API key belongs to this app server; count requests across its users.
  perform pg_advisory_xact_lock(705019503);
  select resume_at into resume from public.ai_quota_windows where provider = 'skimming' and resume_at > now();
  if found then return jsonb_build_object('reason','provider','resume_at',resume); end if;
  if (select count(*) from public.skimming_requests where created_at >= month_utc) >= allowance then
    return jsonb_build_object('reason','budget','resume_at',
      ((month_utc at time zone 'UTC') + interval '1 month') at time zone 'UTC');
  end if;
  insert into public.skimming_requests (user_id,article_id,job_id,operation,status)
    values (owner,article_uuid,job_uuid,operation,'reserved') returning id into request_id;
  return jsonb_build_object('id',request_id);
end $$;

create function public.hub_skimming_pause(resume timestamptz)
returns void language sql set search_path = '' as $$
  insert into public.ai_quota_windows (provider,resume_at) values ('skimming',resume)
  on conflict (provider) do update set resume_at = greatest(public.ai_quota_windows.resume_at,excluded.resume_at)
$$;

revoke execute on function public.hub_skimming_reserve(uuid,uuid,uuid,text,integer),
  public.hub_skimming_pause(timestamptz) from public,anon,authenticated;
grant execute on function public.hub_skimming_reserve(uuid,uuid,uuid,text,integer),
  public.hub_skimming_pause(timestamptz) to service_role;

create or replace function public.hub_finish(job_uuid uuid, lease uuid, result jsonb) returns boolean
language plpgsql set search_path = '' as $$
declare job public.processing_jobs; entry public.articles; analysis jsonb := result->'analysis'; final_status text := result->>'status';
  error_text text := result->>'error'; category_slug text; matching_category uuid; current_manual timestamptz;
begin
  select * into job from public.processing_jobs
    where id = job_uuid and status = 'processing' and lease_id = lease and lease_until > now() for update;
  if not found then return false; end if;
  select * into strict entry from public.articles where id = job.article_id for update;

  select extracted_at into current_manual from public.article_contents where article_id = job.article_id and content_origin = 'manual';
  if result ? 'manual_version' and current_manual is distinct from (result->>'manual_version')::timestamptz then
    update public.processing_jobs set status = 'queued', attempts = 0, lease_id = null, lease_until = null,
      next_retry_at = now(), updated_at = now(), last_error = null, error_stage = null where id = job_uuid;
    update public.articles set ai_status = 'pending', updated_at = now() where id = job.article_id;
    insert into public.processing_history (job_id,attempt,status) values (job.id,job.attempts,'source_updated');
    return true;
  end if;

  if analysis is not null then
    insert into public.article_summaries (article_id,short_summary,key_points,main_takeaway,provider,model,
      input_tokens,output_tokens,content_hash,source_quality,summary_title,source_references)
    values (entry.id,analysis->>'short_summary',array(select jsonb_array_elements_text(analysis->'key_points')),
      analysis->>'main_takeaway',result->>'provider',result->>'model',(result->>'input_tokens')::int,
      (result->>'output_tokens')::int,result->>'hash',result->>'quality',analysis->>'title',result->'references')
    on conflict (article_id) do update set short_summary = excluded.short_summary, key_points = excluded.key_points,
      main_takeaway = excluded.main_takeaway, provider = excluded.provider, model = excluded.model,
      input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, generated_at = now(),
      content_hash = excluded.content_hash, source_quality = excluded.source_quality, summary_title = excluded.summary_title, source_references = excluded.source_references
    where not public.article_summaries.is_user_edited;

    category_slug := public.hub_slug(analysis->>'category');
    if not entry.user_category_edited then
      select id into matching_category from public.categories where user_id = entry.user_id and slug = category_slug;
    end if;
    if not entry.user_tags_edited then
      perform public.hub_replace_tags(entry.user_id,entry.id,analysis->'hashtags');
    end if;
    update public.articles set
      category_id = case when entry.user_category_edited then entry.category_id else matching_category end,
      suggested_category = case when not entry.user_category_edited and matching_category is null and category_slug <> ''
        then analysis->>'category' else null end,
      content_type = case when entry.content_type = 'Video' then entry.content_type else analysis->>'content_type' end where id = entry.id;
  end if;

  update public.processing_jobs set status = final_status, lease_id = null, lease_until = null, last_error = error_text, error_stage = result->>'stage',
    updated_at = now(), next_retry_at = coalesce((result->>'resume_at')::timestamptz, now() + make_interval(secs => coalesce((result->>'delay')::int,0))),
    attempts = case when final_status = 'waiting_for_quota' then greatest(attempts - 1, 0) else attempts end
    where id = job_uuid;
  update public.articles set ai_status = final_status, updated_at = now(),
    reading_status = case when final_status = 'completed' and reading_status = 'unread' and not user_reading_edited then 'summarized' else reading_status end
    where id = entry.id;
  perform public.hub_refresh_search(entry.id);
  insert into public.processing_history (job_id,attempt,status,error_message)
    values (job.id,job.attempts,final_status,error_text);
  return true;
end $$;

