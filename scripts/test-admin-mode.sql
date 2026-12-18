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

-- Compact media: test policies and binding using a minimal storage schema.
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select,insert,update on storage.objects to authenticated;
alter table public.cards add column front_image_path text,add column game_catalog_blocked boolean not null default false;
create table public.card_ownership(card_id uuid,user_id uuid,quantity integer,possession text);
create table public.sports(id uuid primary key,name text);
create table public.players(id uuid primary key default gen_random_uuid(),name text,sport_id uuid,headshot_path text);
insert into public.card_ownership values('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',1,'Collection');
insert into public.sports values('30000000-0000-0000-0000-000000000001','Baseball');
\ir ../supabase/migrations/017_compact_shared_media.sql
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
do $$
declare path text:='cards/20000000-0000-0000-0000-000000000001/front.webp';
begin
 if not public.shared_media_owner_can_add(path) then raise exception 'Owner cannot submit first front';end if;
 begin
  insert into storage.objects values('shared-card-media','cards/20000000-0000-0000-0000-000000000001/back.webp');
  raise exception 'Back upload allowed';
 exception when insufficient_privilege then null;end;
 begin
  perform public.set_shared_card_front('20000000-0000-0000-0000-000000000001','https://example.invalid/front');
  raise exception 'Collector can set arbitrary image URL';
 exception when raise_exception then
  if sqlerrm='Collector can set arbitrary image URL' then raise;end if;
 end;
 insert into storage.objects values('shared-card-media',path);
 perform public.set_shared_card_front('20000000-0000-0000-0000-000000000001','shared-card-media/'||path);
 if public.shared_media_owner_can_add(path) then raise exception 'Existing front can be overwritten by collector';end if;
 begin
  perform public.set_shared_card_front('20000000-0000-0000-0000-000000000001','shared-card-media/'||path);
  raise exception 'Collector replaced existing front';
 exception when insufficient_privilege then null;end;
 begin
  perform public.admin_resolve_portrait_player('Player A','30000000-0000-0000-0000-000000000001',null);
  raise exception 'Nonadmin can modify player directory';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
do $$
declare player uuid;
begin
 perform public.set_collector_admin_mode(true);
 perform public.set_shared_card_front('20000000-0000-0000-0000-000000000001','https://example.invalid/approved.png');
 player:=public.admin_resolve_portrait_player('Player A','30000000-0000-0000-0000-000000000001',null);
 if player is distinct from public.admin_resolve_portrait_player('Player A','30000000-0000-0000-0000-000000000001',null) then raise exception 'Duplicate player created';end if;
 perform public.admin_set_player_portrait(player,'https://example.invalid/portrait.png');
end $$;
reset role;
do $$ begin
 if (select file_size_limit from storage.buckets where id='shared-card-media')<>40960 then raise exception 'Storage cap missing';end if;
 if (select count(*) from public.players)<>1 then raise exception 'Portrait created duplicate players';end if;
end $$;
\ir test-admin-price.sql
rollback;
\echo Admin mode isolation tests passed.
