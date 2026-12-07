
drop function public.hub_due(integer);

create function public.hub_due(batch_size integer, owner_filter uuid default null) returns setof uuid
language sql stable set search_path = '' as $$
  select id from public.processing_jobs
  where (owner_filter is null or user_id = owner_filter)
    and ((status in ('queued','retrying') and next_retry_at <= now())
      or (status = 'processing' and lease_until <= now()))
  order by case when status = 'processing' then lease_until else next_retry_at end, id limit batch_size
$$;

revoke execute on function public.hub_due(integer,uuid) from public, anon, authenticated;
grant execute on function public.hub_due(integer,uuid) to service_role;
