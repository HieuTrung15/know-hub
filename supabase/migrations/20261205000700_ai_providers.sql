
alter table public.articles drop constraint articles_ai_status_check,
  add constraint articles_ai_status_check check (ai_status in ('pending','processing','retrying','waiting_for_quota','completed','needs_input','failed'));
alter table public.processing_jobs drop constraint processing_jobs_status_check,
  add constraint processing_jobs_status_check check (status in ('queued','processing','retrying','waiting_for_quota','completed','needs_input','failed'));

drop index public.jobs_one_active;
create unique index jobs_one_active on public.processing_jobs (article_id)
  where status in ('queued','processing','retrying','waiting_for_quota');
drop index public.jobs_due;
create index jobs_due on public.processing_jobs (next_retry_at)
  where status in ('queued','retrying','waiting_for_quota');

alter table public.user_settings add column ai_provider_override text check (ai_provider_override in ('openai','anthropic'));
alter table public.article_summaries add column summary_title text,
  add column summary_version integer not null default 1 check (summary_version >= 1);

create function public.hub_summary_version() returns trigger language plpgsql set search_path = '' as $$
begin
  if row(new.summary_title,new.short_summary,new.key_points,new.main_takeaway,new.provider,new.model,new.source_quality)
      is distinct from row(old.summary_title,old.short_summary,old.key_points,old.main_takeaway,old.provider,old.model,old.source_quality) then
    new.summary_version := old.summary_version + 1;
  end if;
  return new;
end $$;
revoke execute on function public.hub_summary_version() from public,anon,authenticated;
create trigger hub_summary_version before update on public.article_summaries
  for each row execute function public.hub_summary_version();

create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  job_id uuid references public.processing_jobs on delete set null,
  provider text not null,
  model text not null,
  requested_model text not null,
  kind text not null check (kind in ('job','test')),
  status text not null check (status in ('ok','error','quota')),
  error_code text,
  input_tokens integer,
  output_tokens integer,
  elapsed_ms integer not null,
  created_at timestamptz not null default now()
);
create index ai_runs_owner_time on public.ai_runs (user_id, created_at desc);
alter table public.ai_runs enable row level security;
create policy ai_runs_owner on public.ai_runs for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.ai_runs from public, anon, authenticated;
grant select on public.ai_runs to authenticated;
grant all on public.ai_runs to service_role;

create table public.ai_quota_windows (
  provider text primary key,
  resume_at timestamptz not null
);
alter table public.ai_quota_windows enable row level security;
revoke all on public.ai_quota_windows from public, anon, authenticated;
grant all on public.ai_quota_windows to service_role;

create or replace function public.hub_enqueue(owner uuid, entry_id uuid, force boolean, job_mode text)
returns jsonb language plpgsql set search_path = '' as $$
declare job public.processing_jobs;
begin
  perform 1 from public.articles where id = entry_id and user_id = owner for update;
  if not found then return null; end if;
  select * into job from public.processing_jobs where article_id = entry_id and status in ('queued','processing','retrying','waiting_for_quota');
  if found then
    if job_mode <> 'auto' and job.status in ('queued','retrying') then
      perform 1 from public.processing_jobs where id = job.id and status in ('queued','retrying') for update skip locked;
      if found then
        update public.processing_jobs set mode = job_mode, force_ai = force, status = 'queued', next_retry_at = now(),
          attempts = 0, last_error = null, error_stage = null, updated_at = now() where id = job.id;
        update public.articles set ai_status = 'pending', updated_at = now() where id = entry_id;
      end if;
    end if;
    return jsonb_build_object('job_id',job.id,'existing',true);
  end if;
  insert into public.processing_jobs (article_id,user_id,force_ai,mode) values (entry_id,owner,force,job_mode) returning * into job;
  update public.articles set ai_status = 'pending', updated_at = now() where id = entry_id;
  return jsonb_build_object('job_id',job.id,'existing',false);
end $$;

create or replace function public.hub_claim(job_uuid uuid, concurrency integer, max_attempts integer) returns jsonb
language plpgsql set search_path = '' as $$
declare job public.processing_jobs; entry public.articles; timeout_message constant text := 'Quá thời gian xử lý. Bạn có thể thử lại.';
begin
  perform pg_advisory_xact_lock(705019501);
  select * into job from public.processing_jobs where id = job_uuid for update;
  if not found or job.status not in ('queued','processing','retrying','waiting_for_quota') then return null; end if;
  if (job.status = 'processing' and job.lease_until > now()) or
    (job.status <> 'processing' and job.next_retry_at > now()) then return null; end if;

  if job.attempts >= max_attempts then
    update public.processing_jobs set status = 'failed', last_error = timeout_message, lease_id = null,
      lease_until = null, updated_at = now() where id = job_uuid;
    update public.articles set ai_status = 'failed', updated_at = now() where id = job.article_id;
    insert into public.processing_history (job_id,attempt,status,error_message) values (job_uuid,job.attempts,'failed',timeout_message);
    return null;
  end if;
  if (select count(*) from public.processing_jobs where status = 'processing' and lease_until > now()) >= concurrency
    then return null; end if;

  update public.processing_jobs set status = 'processing', attempts = attempts + 1, lease_until = now() + interval '3 minutes',
    lease_id = gen_random_uuid(), updated_at = now() where id = job_uuid returning * into job;
  update public.articles set ai_status = 'processing', updated_at = now() where id = job.article_id returning * into entry;
  insert into public.processing_history (job_id,attempt,status) values (job.id,job.attempts,'processing');
  return jsonb_build_object('job',to_jsonb(job),'article',public.hub_document(entry,true),
    'categories',(select coalesce(jsonb_agg(name order by name),'[]') from public.categories where user_id = job.user_id));
end $$;

create or replace function public.hub_due(batch_size integer, owner_filter uuid default null) returns setof uuid
language sql stable set search_path = '' as $$
  select id from public.processing_jobs
  where (owner_filter is null or user_id = owner_filter)
    and ((status in ('queued','retrying','waiting_for_quota') and next_retry_at <= now())
      or (status = 'processing' and lease_until <= now()))
  order by case when status = 'processing' then lease_until else next_retry_at end, id limit batch_size
$$;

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
      input_tokens,output_tokens,content_hash,source_quality,summary_title)
    values (entry.id,analysis->>'short_summary',array(select jsonb_array_elements_text(analysis->'key_points')),
      analysis->>'main_takeaway',result->>'provider',result->>'model',(result->>'input_tokens')::int,
      (result->>'output_tokens')::int,result->>'hash',result->>'quality',analysis->>'title')
    on conflict (article_id) do update set short_summary = excluded.short_summary, key_points = excluded.key_points,
      main_takeaway = excluded.main_takeaway, provider = excluded.provider, model = excluded.model,
      input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, generated_at = now(),
      content_hash = excluded.content_hash, source_quality = excluded.source_quality, summary_title = excluded.summary_title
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

create function public.hub_bulk_jobs(owner uuid, operation text, batch_size integer) returns uuid[]
language plpgsql set search_path = '' as $$
declare picked record; queued uuid; ids uuid[] := '{}';
begin
  if operation not in ('pending','failed') or batch_size < 1 or batch_size > 25 then
    raise exception using errcode = '22023', message = 'invalid_batch';
  end if;
  for picked in
    select a.id, a.extraction_status
      from public.articles a
      where a.user_id = owner
        and case when operation = 'failed' then a.ai_status = 'failed'
          else a.ai_status in ('pending','needs_input','retrying') end
        and (a.extraction_status not in ('blocked','unavailable') or
          exists (select 1 from public.article_contents c where c.article_id = a.id and length(trim(c.extracted_text)) >= 35))
        and not exists (select 1 from public.article_summaries s where s.article_id = a.id and length(trim(s.short_summary)) > 0)
        and not exists (select 1 from public.processing_jobs j where j.article_id = a.id and j.status in ('queued','processing','retrying','waiting_for_quota'))
      order by a.saved_at, a.id limit batch_size for update of a skip locked
  loop
    insert into public.processing_jobs(article_id,user_id,mode)
      select picked.id,owner,case when exists (
        select 1 from public.article_contents c where c.article_id = picked.id and c.source_quality is not null
          and length(trim(c.extracted_text)) >= 35) then 'summarize' else 'auto' end
      on conflict do nothing returning id into queued;
    if found then
      ids := array_append(ids,queued);
      update public.articles set ai_status = 'pending', updated_at = now() where id = picked.id;
    end if;
  end loop;
  return ids;
end $$;

create function public.hub_ai_overview(owner uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'processed_today',(select count(*) from public.article_summaries s join public.articles a on a.id = s.article_id
      where a.user_id = owner and s.provider is not null and s.generated_at >= date_trunc('day',now(),'UTC')),
    'last_processed_at',(select max(s.generated_at) from public.article_summaries s join public.articles a on a.id = s.article_id
      where a.user_id = owner and s.provider is not null),
    'failed_articles',(select count(*) from public.articles where user_id = owner and ai_status = 'failed'),
    'pending_jobs',(select count(*) from public.processing_jobs where user_id = owner and status in ('queued','processing','retrying','waiting_for_quota')),
    'waiting_jobs',(select count(*) from public.processing_jobs where user_id = owner and status = 'waiting_for_quota'),
    'next_quota_at',(select min(next_retry_at) from public.processing_jobs where user_id = owner and status = 'waiting_for_quota')
  )
$$;

create or replace function public.hub_enqueue(owner uuid, entry_id uuid, force boolean)
returns jsonb language sql set search_path = '' as $$
  select public.hub_enqueue(owner,entry_id,force,'auto')
$$;

revoke execute on function public.hub_bulk_jobs(uuid,text,integer), public.hub_ai_overview(uuid) from public,anon,authenticated;
grant execute on function public.hub_bulk_jobs(uuid,text,integer), public.hub_ai_overview(uuid) to service_role;
