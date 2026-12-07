
alter table public.articles
  add column extraction_method text,
  add column extraction_error text,
  drop constraint articles_extraction_status_check,
  add constraint articles_extraction_status_check
    check (extraction_status in ('pending','success_full','success_partial','metadata_only','blocked','unavailable','needs_input','failed'));

alter table public.processing_jobs
  add column mode text not null default 'auto' check (mode in ('auto','extract','summarize')),
  add column error_stage text check (error_stage in ('extraction','ai'));

update public.articles a set extraction_method = c.extraction_method, extraction_error = c.error_message
  from public.article_contents c where c.article_id = a.id and c.content_origin = 'remote';

create function public.hub_enqueue(owner uuid, entry_id uuid, force boolean, job_mode text)
returns jsonb language plpgsql set search_path = '' as $$
declare job public.processing_jobs;
begin
  perform 1 from public.articles where id = entry_id and user_id = owner for update;
  if not found then return null; end if;
  select * into job from public.processing_jobs where article_id = entry_id and status in ('queued','processing','retrying');
  if found then
    if job_mode <> 'auto' and job.status <> 'processing' then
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

create or replace function public.hub_checkpoint(job_uuid uuid, lease uuid, result jsonb) returns boolean
language plpgsql set search_path = '' as $$
declare job public.processing_jobs;
begin
  select * into job from public.processing_jobs
    where id = job_uuid and status = 'processing' and lease_id = lease and lease_until > now() for update;
  if not found then return false; end if;

  if result->>'origin' = 'manual' then
    update public.article_contents set content_hash = result->>'hash'
      where article_id = job.article_id and content_origin = 'manual'
        and extracted_at = (result->>'manual_version')::timestamptz;
    if found then
      update public.articles set source_quality = result->>'quality',
        extraction_method = case when extraction_status = 'pending' then result->>'method' else extraction_method end,
        extraction_error = case when extraction_status = 'pending' then result->>'error' else extraction_error end,
        extraction_status = case when extraction_status = 'pending' then result->>'status' else extraction_status end,
        updated_at = now()
        where id = job.article_id;
    end if;
    return true;
  end if;

  insert into public.article_contents (article_id,extracted_text,content_origin,content_hash,extraction_method,source_quality,error_message)
    values (job.article_id,result->>'text','remote',result->>'hash',result->>'method',result->>'quality',result->>'error')
    on conflict (article_id,content_origin) do update set extracted_text = excluded.extracted_text,
      content_hash = excluded.content_hash, extraction_method = excluded.extraction_method,
      source_quality = excluded.source_quality, error_message = excluded.error_message, extracted_at = now()
    where public.article_contents.extracted_text is null or excluded.extracted_text is not null;

  update public.articles a set extraction_status = result->>'status', extraction_method = result->>'method',
    extraction_error = result->>'error', source_quality = result->>'quality',
    title = case when a.user_title_edited or result->>'status' in ('blocked','unavailable') then a.title else coalesce(result->>'title',a.title) end,
    author = coalesce(result->>'author',a.author), published_at = coalesce((result->>'published_at')::timestamptz,a.published_at),
    thumbnail_url = coalesce(result->>'thumbnail_url',a.thumbnail_url),
    extracted_canonical_url = coalesce(result->>'canonical_url',a.extracted_canonical_url),
    description = coalesce(result->>'description',a.description), content_type = coalesce(result->>'content_type',a.content_type),
    updated_at = now() where a.id = job.article_id;
  perform public.hub_refresh_search(job.article_id);
  return true;
end $$;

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
      input_tokens,output_tokens,content_hash,source_quality)
    values (entry.id,analysis->>'short_summary',array(select jsonb_array_elements_text(analysis->'key_points')),
      analysis->>'main_takeaway',result->>'provider',result->>'model',(result->>'input_tokens')::int,
      (result->>'output_tokens')::int,result->>'hash',result->>'quality')
    on conflict (article_id) do update set short_summary = excluded.short_summary, key_points = excluded.key_points,
      main_takeaway = excluded.main_takeaway, provider = excluded.provider, model = excluded.model,
      input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, generated_at = now(),
      content_hash = excluded.content_hash, source_quality = excluded.source_quality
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
    updated_at = now(), next_retry_at = now() + make_interval(secs => coalesce((result->>'delay')::int,0))
    where id = job_uuid;
  update public.articles set ai_status = final_status, updated_at = now(),
    reading_status = case when final_status = 'completed' and reading_status = 'unread' and not user_reading_edited then 'summarized' else reading_status end
    where id = entry.id;
  perform public.hub_refresh_search(entry.id);
  insert into public.processing_history (job_id,attempt,status,error_message)
    values (job.id,job.attempts,final_status,error_text);
  return true;
end $$;

create function public.hub_capture(owner uuid, entry jsonb, selection text) returns jsonb
language plpgsql set search_path = '' as $$
declare item jsonb; entry_id uuid; queued jsonb;
begin
  select id into entry_id from public.articles
    where user_id = owner and
      (canonical_url = entry->>'canonical_url' or extracted_canonical_url = entry->>'canonical_url'
       or (platform = entry->>'platform' and platform_content_id = entry->>'platform_content_id'))
    order by (canonical_url = entry->>'canonical_url') desc, saved_at, id limit 1;
  if found then
    item := jsonb_build_object('id',entry_id,'url',entry->>'original_url','job_id',null,'duplicate',true);
  else
    item := public.hub_save(owner,jsonb_build_array(entry))->0;
    entry_id := (item->>'id')::uuid;
  end if;

  perform 1 from public.articles where id = entry_id and user_id = owner for update;
  if not found then return null; end if;
  if exists (select 1 from public.article_contents where article_id = entry_id and content_origin = 'manual') then
    return item || jsonb_build_object('captured',false);
  end if;

  perform public.hub_edit(owner,entry_id,
    jsonb_build_object('manual_content',selection,'manual_kind','browser_selection') ||
    case when (item->>'duplicate')::boolean then '{}'::jsonb else jsonb_build_object('title',entry->>'title') end);
  queued := public.hub_enqueue(owner,entry_id,false,'summarize');
  return item || jsonb_build_object('captured',true,'job_id',queued->'job_id');
end $$;

revoke execute on function public.hub_enqueue(uuid,uuid,boolean,text), public.hub_capture(uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.hub_enqueue(uuid,uuid,boolean,text), public.hub_capture(uuid,jsonb,text) to service_role;
