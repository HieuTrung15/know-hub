
create function public.hub_slug(value text) returns text language sql stable set search_path = '' as $$
  select trim(both '-' from regexp_replace(lower(extensions.unaccent(trim(value))), '[^[:alnum:]]+', '-', 'g'))
$$;

create function public.hub_init(owner uuid, email_address text) returns void language plpgsql set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (owner, email_address)
  on conflict (id) do nothing;
  if found then
    insert into public.categories (user_id, name, slug)
    select owner, name, public.hub_slug(name) from unnest(array['AI & Công nghệ','Lập trình',
      'Kỹ thuật phần mềm','Kinh doanh','Năng suất','Tài chính','Giáo dục','Phát triển bản thân',
      'Sức khỏe & Lối sống','Khác']) name;
    insert into public.user_settings (user_id) values (owner);
  else
    update public.profiles set email = email_address, updated_at = now()
      where id = owner and email <> email_address;
  end if;
end $$;

create function public.hub_meter(owner uuid, bucket text, allowance integer, daily boolean default false)
returns boolean language plpgsql set search_path = '' as $$
begin
  insert into public.usage_buckets (user_id, kind, period_start, total)
    values (owner, bucket, date_trunc(case when daily then 'day' else 'minute' end, now(), 'UTC'), 1)
    on conflict (user_id, kind, period_start) do update set total = public.usage_buckets.total + 1
    where public.usage_buckets.total < allowance;
  return found;
end $$;

create function public.hub_document(entry public.articles, include_content boolean default false)
returns jsonb language sql stable set search_path = '' as $$
  select (to_jsonb(entry) - array['search_vector','user_title_edited','user_category_edited','user_tags_edited','user_reading_edited']) ||
    jsonb_build_object(
      'category', (select to_jsonb(c) from public.categories c where c.id = entry.category_id),
      'tags', coalesce((select jsonb_agg(to_jsonb(t) order by t.normalized_name) from public.article_tags atg
        join public.tags t on t.id = atg.tag_id where atg.article_id = entry.id), '[]'),
      'summary', (select to_jsonb(s) from public.article_summaries s where s.article_id = entry.id),
      'job', (select to_jsonb(j) - 'lease_id' - 'lease_until' from public.processing_jobs j
        where j.article_id = entry.id order by j.created_at desc, j.id desc limit 1)
    ) || case when include_content then jsonb_build_object(
      'contents', coalesce((select jsonb_agg(to_jsonb(c) order by c.extracted_at desc)
        from public.article_contents c where c.article_id = entry.id), '[]')) else '{}'::jsonb end
$$;

create function public.hub_refresh_search(entry_id uuid) returns void language sql set search_path = '' as $$
  update public.articles a set search_vector = to_tsvector('simple', extensions.unaccent(concat_ws(' ',
    a.title, a.author, a.user_notes,
    (select name from public.categories where id = a.category_id),
    (select concat_ws(' ', short_summary, array_to_string(key_points, ' ')) from public.article_summaries where article_id = a.id),
    (select string_agg(t.name, ' ') from public.article_tags atg join public.tags t on t.id = atg.tag_id where atg.article_id = a.id)
  ))) where a.id = entry_id
$$;

create function public.hub_replace_tags(owner uuid, entry_id uuid, names jsonb)
returns void language plpgsql set search_path = '' as $$
declare item text; normalized text; tag_uuid uuid;
begin
  delete from public.article_tags where article_id = entry_id and user_id = owner;
  for item in select jsonb_array_elements_text(names) loop
    item := left(regexp_replace(trim(item), '^[#[:space:]]+', ''), 60);
    normalized := lower(regexp_replace(item, '[[:space:]]+', '', 'g'));
    if normalized <> '' then
      insert into public.tags (user_id, name, normalized_name) values (owner, item, normalized)
      on conflict (user_id, normalized_name) do nothing;
      select id into tag_uuid from public.tags where user_id = owner and normalized_name = normalized;
      insert into public.article_tags (article_id, tag_id, user_id) values (entry_id, tag_uuid, owner)
        on conflict do nothing;
    end if;
  end loop;
end $$;

create function public.hub_save(owner uuid, entries jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare item jsonb; entry public.articles; job_uuid uuid; result jsonb := '[]';
begin
  for item in select value from jsonb_array_elements(entries) order by value->>'canonical_url', value->>'original_url' loop
    insert into public.articles (user_id, original_url, canonical_url, platform, platform_content_id, title)
    values (owner, item->>'original_url', item->>'canonical_url', item->>'platform', item->>'platform_content_id', item->>'title')
      on conflict do nothing returning * into entry;
    if found then
      insert into public.processing_jobs (article_id, user_id) values (entry.id, owner) returning id into job_uuid;
      perform public.hub_refresh_search(entry.id);
      result := result || jsonb_build_array(jsonb_build_object('id',entry.id,'url',item->>'original_url','job_id',job_uuid,'duplicate',false));
    else
      select * into strict entry from public.articles a where a.user_id = owner and
        (a.canonical_url = item->>'canonical_url' or (a.platform = item->>'platform' and a.platform_content_id = item->>'platform_content_id'))
        order by (a.canonical_url = item->>'canonical_url') desc limit 1;
      result := result || jsonb_build_array(jsonb_build_object('id',entry.id,'url',item->>'original_url','job_id',null,'duplicate',true));
    end if;
  end loop;
  return result;
end $$;

create function public.hub_list(owner uuid, filters jsonb) returns jsonb language sql stable set search_path = '' as $$
  with matched as (
    select a as entry, a.*
    from public.articles a
    where a.user_id = owner
      and (filters->>'q' is null or a.search_vector @@ plainto_tsquery('simple',extensions.unaccent(filters->>'q')))
      and (filters->>'platform' is null or a.platform = filters->>'platform')
      and (filters->>'category' is null or a.category_id = (filters->>'category')::uuid)
      and (filters->>'tag' is null or exists (select 1 from public.article_tags t where t.article_id = a.id and t.tag_id = (filters->>'tag')::uuid))
      and (filters->>'reading_status' is null or a.reading_status = filters->>'reading_status')
      and (filters->>'ai_status' is null or a.ai_status = filters->>'ai_status')
      and (filters->>'extraction_status' is null or a.extraction_status = filters->>'extraction_status')
      and (filters->>'exclude_archived' is distinct from 'true' or a.reading_status <> 'archived')
      and (filters->>'from' is null or a.saved_at >= (filters->>'from')::timestamptz)
      and (filters->>'until' is null or a.saved_at < (filters->>'until')::timestamptz)
  ), ranked as (
    select entry, row_number() over (order by
      case when filters->>'sort' = 'title' then lower(extensions.unaccent(title)) end,
      case when filters->>'sort' = 'updated' then updated_at end desc,
      case when filters->>'sort' = 'oldest' then saved_at end,
      saved_at desc, id) as position from matched
  ), page as (
    select * from ranked order by position limit (filters->>'limit')::int offset (filters->>'offset')::int
  )
  select jsonb_build_object('items',coalesce((select jsonb_agg(public.hub_document(entry) order by position) from page),'[]'),
    'total',(select count(*) from matched))
$$;

create function public.hub_edit(owner uuid, entry_id uuid, changes jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare entry public.articles; manual_text text;
begin
  update public.articles a set
    title = coalesce(changes->>'title', a.title),
    user_title_edited = a.user_title_edited or changes ? 'title',
    category_id = case when changes ? 'category_id' then (changes->>'category_id')::uuid else a.category_id end,
    user_category_edited = a.user_category_edited or changes ? 'category_id',
    suggested_category = case when changes ? 'category_id' then null else a.suggested_category end,
    user_tags_edited = a.user_tags_edited or changes ? 'tags',
    user_notes = coalesce(changes->>'user_notes',a.user_notes),
    reading_status = coalesce(changes->>'reading_status',a.reading_status),
    user_reading_edited = a.user_reading_edited or changes ? 'reading_status',
    updated_at = now()
  where a.id = entry_id and a.user_id = owner returning * into entry;
  if not found then return null; end if;
  if changes ? 'tags' then perform public.hub_replace_tags(owner, entry_id, changes->'tags'); end if;
  if changes ? 'short_summary' then
    insert into public.article_summaries (article_id,short_summary,is_user_edited) values (entry_id,changes->>'short_summary',true)
      on conflict (article_id) do update set short_summary = excluded.short_summary, is_user_edited = true;
  end if;
  if changes ? 'manual_content' then
    manual_text := nullif(trim(changes->>'manual_content'),'');
    if manual_text is null then
      delete from public.article_contents where article_id = entry_id and content_origin = 'manual';
    else
      insert into public.article_contents (article_id,extracted_text,content_origin,extraction_method,source_quality)
      values (entry_id, manual_text, 'manual', coalesce(changes->>'manual_kind','text'),
        case when changes->>'manual_kind' = 'transcript' then 'transcript' else 'user_provided' end)
      on conflict (article_id,content_origin) do update set extracted_text = excluded.extracted_text,
        extraction_method = excluded.extraction_method, source_quality = excluded.source_quality, extracted_at = now(), content_hash = null;
    end if;
  end if;
  perform public.hub_refresh_search(entry_id);
  return public.hub_document(entry,true);
end $$;

create function public.hub_category(owner uuid, operation text, category_uuid uuid, data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare category public.categories; target_uuid uuid; entry_id uuid; clean_name text; clean_slug text;
begin
  if operation in ('create','rename') then
    clean_name := trim(data->>'name');
    clean_slug := nullif(public.hub_slug(clean_name),'');
    if clean_slug is null then raise exception 'category_name_invalid' using errcode = '22023'; end if;
  end if;
  if operation = 'create' then
    insert into public.categories (user_id,name,slug) values (owner,clean_name,clean_slug) returning * into category;
    return to_jsonb(category);
  end if;
  if operation = 'merge' then
    target_uuid := (data->>'target_id')::uuid;
    if target_uuid = category_uuid then raise exception 'invalid_category' using errcode = '22023'; end if;
    perform 1 from public.categories where user_id = owner and id in (category_uuid,target_uuid) order by id for update;
    if (select count(*) from public.categories where user_id = owner and id in (category_uuid,target_uuid)) <> 2 then
      return null;
    end if;
  else
    perform 1 from public.categories where user_id = owner and id = category_uuid for update;
    if not found then return null; end if;
  end if;
  if operation = 'rename' then
    update public.categories set name = clean_name, slug = clean_slug where id = category_uuid returning * into category;
    for entry_id in select id from public.articles where user_id = owner and category_id = category_uuid loop
      perform public.hub_refresh_search(entry_id);
    end loop;
    return to_jsonb(category);
  end if;
  if operation = 'merge' then
    for entry_id in update public.articles set category_id = target_uuid, user_category_edited = true,
      suggested_category = null, updated_at = now() where user_id = owner and category_id = category_uuid returning id loop
      perform public.hub_refresh_search(entry_id);
    end loop;
  end if;
  delete from public.categories where id = category_uuid and user_id = owner;
  return jsonb_build_object('id',category_uuid);
end $$;

create function public.hub_export(owner uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'schema_version',1,'exported_at',now(),
    'articles',coalesce((select jsonb_agg(public.hub_document(a,true) order by a.saved_at) from public.articles a where a.user_id = owner),'[]'),
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by c.name) from public.categories c where c.user_id = owner),'[]'),
    'tags',coalesce((select jsonb_agg(to_jsonb(t) order by t.name) from public.tags t where t.user_id = owner),'[]'),
    'settings',(select to_jsonb(s) from public.user_settings s where s.user_id = owner))
$$;

do $$
declare routine record;
begin
  for routine in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname = 'public' and p.proname like 'hub\_%' escape '\' loop
    execute format('revoke execute on function %s from public, anon, authenticated',routine.signature);
    execute format('grant execute on function %s to service_role',routine.signature);
  end loop;
end $$;
