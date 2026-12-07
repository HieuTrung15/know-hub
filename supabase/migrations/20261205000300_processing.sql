
create function public.hub_enqueue(owner uuid, entry_id uuid, force boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare job public.processing_jobs;
begin
  perform 1 from public.articles where id = entry_id and user_id = owner for update;
  if not found then return null; end if;
  select * into job from public.processing_jobs where article_id = entry_id and status in ('queued','processing','retrying');
  if found then return jsonb_build_object('job_id',job.id,'existing',true); end if;
  insert into public.processing_jobs (article_id,user_id,force_ai) values (entry_id,owner,force) returning * into job;
  update public.articles set ai_status = 'pending', updated_at = now() where id = entry_id;
  return jsonb_build_object('job_id',job.id,'existing',false);
end $$;

create function public.hub_due(batch_size integer) returns setof uuid
language sql stable set search_path = '' as $$
  select id from public.processing_jobs where (status in ('queued','retrying') and next_retry_at <= now())
    or (status = 'processing' and lease_until <= now())
  order by case when status = 'processing' then lease_until else next_retry_at end, id limit batch_size
$$;

create function public.hub_claim(job_uuid uuid, concurrency integer, max_attempts integer) returns jsonb
language plpgsql set search_path = '' as $$
declare job public.processing_jobs; entry public.articles; timeout_message constant text := 'Quá thời gian xử lý. Bạn có thể thử lại.';
begin
  perform pg_advisory_xact_lock(705019501);
  select * into job from public.processing_jobs where id = job_uuid for update;
  if not found or job.status not in ('queued','processing','retrying') then return null; end if;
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

create function public.hub_checkpoint(job_uuid uuid, lease uuid, result jsonb) returns boolean
language plpgsql set search_path = '' as $$
declare job public.processing_jobs;
begin
  select * into job from public.processing_jobs
    where id = job_uuid and status = 'processing' and lease_id = lease and lease_until > now() for update;
  if not found then return false; end if;
  if result->>'origin' = 'remote' then
    insert into public.article_contents (article_id,extracted_text,content_origin,content_hash,extraction_method,source_quality,error_message)
      values (job.article_id,result->>'text','remote',result->>'hash',result->>'method',result->>'quality',result->>'error')
      on conflict (article_id,content_origin) do update set extracted_text = excluded.extracted_text,
        content_hash = excluded.content_hash, extraction_method = excluded.extraction_method,
        source_quality = excluded.source_quality, error_message = excluded.error_message, extracted_at = now()
      where public.article_contents.extracted_text is null or excluded.extracted_text is not null;
  else
    update public.article_contents set content_hash = result->>'hash'
      where article_id = job.article_id and content_origin = 'manual'
        and extracted_at = (result->>'manual_version')::timestamptz;
  end if;
  update public.articles a set extraction_status = result->>'status', source_quality = result->>'quality',
    title = case when a.user_title_edited then a.title else coalesce(result->>'title',a.title) end,
    author = coalesce(result->>'author',a.author), published_at = coalesce((result->>'published_at')::timestamptz,a.published_at),
    thumbnail_url = coalesce(result->>'thumbnail_url',a.thumbnail_url),
    extracted_canonical_url = coalesce(result->>'canonical_url',a.extracted_canonical_url),
    description = coalesce(result->>'description',a.description), content_type = coalesce(a.content_type,result->>'content_type'),
    updated_at = now() where a.id = job.article_id;
  perform public.hub_refresh_search(job.article_id);
  return true;
end $$;

create function public.hub_finish(job_uuid uuid, lease uuid, result jsonb) returns boolean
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
      next_retry_at = now(), updated_at = now(), last_error = null where id = job_uuid;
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
      content_type = analysis->>'content_type' where id = entry.id;
  end if;

  update public.processing_jobs set status = final_status, lease_id = null, lease_until = null, last_error = error_text,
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

revoke execute on function public.hub_enqueue(uuid,uuid,boolean), public.hub_due(integer), public.hub_claim(uuid,integer,integer),
  public.hub_checkpoint(uuid,uuid,jsonb), public.hub_finish(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.hub_enqueue(uuid,uuid,boolean), public.hub_due(integer), public.hub_claim(uuid,integer,integer),
  public.hub_checkpoint(uuid,uuid,jsonb), public.hub_finish(uuid,uuid,jsonb) to service_role;
