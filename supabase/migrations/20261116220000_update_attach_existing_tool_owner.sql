drop function if exists public.attach_existing_tool_owner(text);

create function public.attach_existing_tool_owner(p_domain text)
returns setof public.tool
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  found_tool public.tool%rowtype;
begin
  if current_user_id is null then
    raise exception using
      errcode = '42501',
      message = 'authentication_required';
  end if;

  select t.*
    into found_tool
    from public.tool as t
   where t.url_root_tool = p_domain
   limit 1;

  if not found then
    return;
  end if;

  insert into public.owner (user_id, tool_id)
  values (current_user_id, found_tool.id)
  on conflict (user_id, tool_id) do nothing;

  return next found_tool;
  return;
end;
$$;

revoke all on function public.attach_existing_tool_owner(text) from public;
grant execute on function public.attach_existing_tool_owner(text) to authenticated;
