
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
revoke execute on function public.is_current_user_admin() from public, anon;
revoke execute on function public.handle_first_user_admin() from public, anon, authenticated;
grant execute on function public.has_role(uuid, public.app_role) to authenticated;
grant execute on function public.is_current_user_admin() to authenticated;
