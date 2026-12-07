
create function public.hub_detail(owner uuid, entry_id uuid) returns jsonb language sql stable set search_path = '' as $$
  select public.hub_document(a,true) from public.articles a where a.id = entry_id and a.user_id = owner
$$;

revoke execute on function public.hub_detail(uuid,uuid) from public, anon, authenticated;
grant execute on function public.hub_detail(uuid,uuid) to service_role;
