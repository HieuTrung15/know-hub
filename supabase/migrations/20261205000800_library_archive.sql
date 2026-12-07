
create function public.hub_archive_export(owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'format','knowledge-hub-library','version',2,'exported_at',now(),'profile',to_jsonb(p),
    'tables',jsonb_build_object(
      'categories',coalesce((select jsonb_agg(c order by c.id) from public.categories c where user_id = owner),'[]'),
      'tags',coalesce((select jsonb_agg(t order by t.id) from public.tags t where user_id = owner),'[]'),
      'articles',coalesce((select jsonb_agg(a order by a.id) from public.articles a where user_id = owner),'[]'),
      'article_contents',coalesce((select jsonb_agg(c order by c.id) from public.article_contents c join public.articles a on a.id = c.article_id where a.user_id = owner),'[]'),
      'article_summaries',coalesce((select jsonb_agg(s order by s.id) from public.article_summaries s join public.articles a on a.id = s.article_id where a.user_id = owner),'[]'),
      'article_tags',coalesce((select jsonb_agg(t order by t.article_id,t.tag_id) from public.article_tags t where user_id = owner),'[]'),
      'processing_jobs',coalesce((select jsonb_agg(j order by j.id) from public.processing_jobs j where user_id = owner),'[]'),
      'processing_history',coalesce((select jsonb_agg(h order by h.id) from public.processing_history h join public.processing_jobs j on j.id = h.job_id where j.user_id = owner),'[]'),
      'user_settings',coalesce((select jsonb_agg(s) from public.user_settings s where user_id = owner),'[]'),
      'usage_buckets',coalesce((select jsonb_agg(b order by b.kind,b.period_start) from public.usage_buckets b where user_id = owner),'[]'),
      'ai_runs',coalesce((select jsonb_agg(r order by r.id) from public.ai_runs r where user_id = owner),'[]')
    )
  ) from public.profiles p where p.id = owner
$$;

create function public.hub_archive_import(owner uuid, owner_email text, archive jsonb, dry_run boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actual_email text; source_uuid uuid; table_name text; incoming jsonb; mapped jsonb; row_key text;
  added bigint; mismatched bigint; report jsonb := '{}'::jsonb; archived_profile jsonb;
begin
  if archive->>'format' is distinct from 'knowledge-hub-library' or archive->>'version' is distinct from '2'
     or jsonb_typeof(archive->'tables') is distinct from 'object' or dry_run is null then
    raise exception using errcode = '22023', message = 'invalid_archive';
  end if;

  select lower(email) into actual_email from auth.users where id = owner;
  if actual_email is null or actual_email is distinct from lower(trim(owner_email)) then
    raise exception using errcode = '22023', message = 'target_auth_user_mismatch';
  end if;
  source_uuid := (archive->'profile'->>'id')::uuid;
  if source_uuid is null then raise exception using errcode = '22023', message = 'source_owner_missing'; end if;
  archived_profile := (archive->'profile') || jsonb_build_object('id',owner,'email',actual_email);

  -- Serialize two imports of the same owner. The exact-row comparisons also guard against concurrent writes.
  perform pg_advisory_xact_lock(hashtextextended(owner::text,921685));
  begin
    insert into public.profiles select * from jsonb_populate_record(null::public.profiles,archived_profile)
      on conflict (id) do nothing;
    get diagnostics added = row_count;
    if not exists (select 1 from public.profiles p where p.id = owner and to_jsonb(p) = archived_profile) then
      -- PostgreSQL can emit different timestamp strings for the same instant.
      if not exists (select 1 from public.profiles p join jsonb_populate_record(null::public.profiles,archived_profile) s on p.id = s.id
          where to_jsonb(p) = to_jsonb(s)) then
        raise exception using errcode = '23505', message = 'archive_conflict:profiles';
      end if;
    end if;
    report := report || jsonb_build_object('profiles',jsonb_build_object('source',1,'inserted',added,'matched',1-added));

    foreach table_name in array array['categories','tags','articles','article_contents','article_summaries',
      'article_tags','processing_jobs','processing_history','user_settings','usage_buckets','ai_runs'] loop
      incoming := archive->'tables'->table_name;
      if jsonb_typeof(incoming) is distinct from 'array' then
        raise exception using errcode = '22023', message = 'missing_archive_table:' || table_name;
      end if;
      if table_name in ('categories','tags','articles','article_tags','processing_jobs','user_settings','usage_buckets','ai_runs') then
        if exists (select 1 from jsonb_array_elements(incoming) item where (item->>'user_id')::uuid is distinct from source_uuid) then
          raise exception using errcode = '22023', message = 'archive_owner_mismatch:' || table_name;
        end if;
      end if;
      select coalesce(jsonb_agg(
        item ||
        case when item ? 'user_id' then jsonb_build_object('user_id',owner) else '{}'::jsonb end ||
        case
          when table_name = 'processing_jobs' and item->>'status' = 'processing'
            then jsonb_build_object('status','queued','lease_id',null,'lease_until',null,'attempts',greatest((item->>'attempts')::int - 1,0))
          when table_name = 'articles' and item->>'ai_status' = 'processing' then jsonb_build_object('ai_status','pending')
          else '{}'::jsonb
        end
      ),'[]') into mapped from jsonb_array_elements(incoming) item;

      row_key := case table_name
        when 'article_tags' then 't.article_id = s.article_id and t.tag_id = s.tag_id'
        when 'user_settings' then 't.user_id = s.user_id'
        when 'usage_buckets' then 't.user_id = s.user_id and t.kind = s.kind and t.period_start = s.period_start'
        else 't.id = s.id'
      end;
      execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I,$1) on conflict do nothing',table_name,table_name)
        using mapped;
      get diagnostics added = row_count;
      execute format('select count(*) from jsonb_populate_recordset(null::public.%I,$1) s
        where not exists (select 1 from public.%I t where %s and to_jsonb(t) = to_jsonb(s))',table_name,table_name,row_key)
        into mismatched using mapped;
      if mismatched > 0 then
        raise exception using errcode = '23505', message = 'archive_conflict:' || table_name || ':' || mismatched;
      end if;
      report := report || jsonb_build_object(table_name,
        jsonb_build_object('source',jsonb_array_length(incoming),'inserted',added,'matched',jsonb_array_length(incoming)-added));
    end loop;

    if dry_run then raise exception using errcode = 'ZH001', message = 'rollback_dry_run'; end if;
  exception when sqlstate 'ZH001' then
    -- All inserts within this block were undone. Variables retain the estimated changes.
    return jsonb_build_object('dry_run',true,'tables',report);
  end;
  return jsonb_build_object('dry_run',false,'tables',report);
end $$;

revoke execute on function public.hub_archive_export(uuid), public.hub_archive_import(uuid,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.hub_archive_export(uuid), public.hub_archive_import(uuid,text,jsonb,boolean) to service_role;
