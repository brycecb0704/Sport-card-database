-- Administrator entitlement is separate from the collector's public profile.
-- The project owner provisions exactly one entitlement through the SQL editor.
create table if not exists public.collector_admin_owner (
 singleton boolean primary key default true check(singleton),
 user_id uuid not null unique references public.profiles(id) on delete cascade
);
create table if not exists public.collector_admin_sessions (
 session_id uuid primary key,
 user_id uuid not null references public.collector_admin_owner(user_id) on delete cascade,
 expires_at timestamptz not null
);
alter table public.collector_admin_owner enable row level security;
alter table public.collector_admin_sessions enable row level security;
revoke all on public.collector_admin_owner,public.collector_admin_sessions from public,anon,authenticated;

create or replace function public.is_catalog_admin()
returns boolean language sql stable security definer set search_path=public as $$
 select exists(
   select 1 from public.collector_admin_owner o join public.collector_admin_sessions s on s.user_id=o.user_id
   where o.user_id=auth.uid() and s.session_id::text=auth.jwt()->>'session_id' and s.expires_at>now()
 );
$$;
revoke all on function public.is_catalog_admin() from public,anon;
grant execute on function public.is_catalog_admin() to authenticated;

create or replace function public.collector_admin_mode()
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('eligible',exists(select 1 from public.collector_admin_owner where user_id=auth.uid()),
  'active',public.is_catalog_admin(),
  'expires_at',(select s.expires_at from public.collector_admin_sessions s
   where s.user_id=auth.uid() and s.session_id::text=auth.jwt()->>'session_id' and s.expires_at>now()));
$$;

create or replace function public.set_collector_admin_mode(p_enabled boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare sid uuid;
begin
 if p_enabled is null or auth.uid() is null or not exists(select 1 from public.collector_admin_owner where user_id=auth.uid()) then
  raise exception 'Administrator entitlement required' using errcode='42501';
 end if;
 sid:=nullif(auth.jwt()->>'session_id','')::uuid;
 if sid is null then raise exception 'Authenticated session required' using errcode='42501';end if;
 delete from public.collector_admin_sessions where expires_at<=now();
 if p_enabled then
  insert into public.collector_admin_sessions(session_id,user_id,expires_at)
  values(sid,auth.uid(),now()+interval '30 minutes')
  on conflict(session_id) do update set expires_at=excluded.expires_at where collector_admin_sessions.user_id=auth.uid();
 else
  delete from public.collector_admin_sessions where session_id=sid and user_id=auth.uid();
 end if;
 return public.collector_admin_mode();
end $$;
revoke all on function public.collector_admin_mode(),public.set_collector_admin_mode(boolean) from public,anon;
grant execute on function public.collector_admin_mode(),public.set_collector_admin_mode(boolean) to authenticated;

-- No public profile role confers admin access anymore.
drop policy if exists "Administrators can update catalog cards" on public.cards;
create policy "Administrators can update catalog cards" on public.cards
for update to authenticated using(public.is_catalog_admin()) with check(public.is_catalog_admin());
-- All moderation RPCs and review policies use is_catalog_admin().
-- Keep role, XP and level protected, and the entitlement tables private.
