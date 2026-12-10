\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.session_id',true),''))$$;
create table public.profiles(id uuid primary key,role text default 'user');
create table public.cards(id uuid primary key, name text);
alter table public.cards enable row level security;
grant select,update on public.cards to authenticated;
create policy card_read on public.cards for select to authenticated using(true);
insert into public.profiles values('00000000-0000-0000-0000-000000000001','user'),('00000000-0000-0000-0000-000000000002','admin');
insert into public.cards values('20000000-0000-0000-0000-000000000001','Original');
\ir ../supabase/migrations/012_collector_admin_mode.sql
insert into public.collector_admin_owner(user_id) values('00000000-0000-0000-0000-000000000001');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.session_id','10000000-0000-0000-0000-000000000001',true);
set local role authenticated;
do $$ declare n integer; begin
 if public.is_catalog_admin() or not (public.collector_admin_mode()->>'eligible')::boolean then raise exception 'Owner must start in Collector Mode';end if;
 update public.cards set name='Denied';get diagnostics n=row_count;
 if n<>0 then raise exception 'Collector Mode changed catalog';end if;
 perform public.set_collector_admin_mode(true);
 if not public.is_catalog_admin() then raise exception 'Enable failed';end if;
 update public.cards set name='Reviewed';get diagnostics n=row_count;
 if n<>1 then raise exception 'Admin Mode could not edit catalog';end if;
 if has_table_privilege('authenticated','public.collector_admin_owner','INSERT') or has_table_privilege('authenticated','public.collector_admin_sessions','UPDATE') then raise exception 'Client can edit admin entitlement/session';end if;
end $$;
select set_config('request.jwt.claim.session_id','10000000-0000-0000-0000-000000000002',true);
do $$ begin
 if public.is_catalog_admin() then raise exception 'Other session inherited admin privileges';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 if public.is_catalog_admin() or (public.collector_admin_mode()->>'eligible')::boolean then raise exception 'Legacy role grants admin';end if;
 begin
  perform public.set_collector_admin_mode(true);raise exception 'Other user enabled admin';
 exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.session_id','10000000-0000-0000-0000-000000000001',true);
do $$ begin
 if not public.is_catalog_admin() then raise exception 'Original session lost mode';end if;
 perform public.set_collector_admin_mode(false);
 if public.is_catalog_admin() then raise exception 'Disable failed';end if;
 perform public.set_collector_admin_mode(true);
end $$;
reset role;
update public.collector_admin_sessions set expires_at=now()-interval '1 second';
set local role authenticated;
do $$ begin
 if public.is_catalog_admin() then raise exception 'Expired session is still admin';end if;
end $$;
reset role;
do $$ begin
 if (select role from public.profiles where id='00000000-0000-0000-0000-000000000001')<>'user' then raise exception 'Collector role changed';end if;
end $$;
rollback;
\echo Admin mode isolation tests passed.
