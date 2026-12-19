\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,username text,display_name text,bio text,avatar_path text,role text default 'user',xp integer default 0,level integer default 1);
create function public.is_catalog_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from public.profiles where id=auth.uid() and role='admin')$$;
create table public.sports(id uuid primary key,name text);
create table public.players(id uuid primary key,name text);
create table public.card_sets(id uuid primary key,name text,year integer,brand text,series text,sport_id uuid,source text);
create table public.cards(
 id uuid primary key default gen_random_uuid(),card_id text unique not null,identity_key text unique not null,name text not null,
 year_made integer,card_number text,card_series text,card_brand text,card_set_id uuid references public.card_sets(id),
 sport_id uuid,player_id uuid,verified boolean not null default false,parallel text,variant_type text,
 rookie boolean not null default false,insert_card boolean not null default false,
 patch boolean not null default false,relic boolean not null default false,short_print boolean not null default false,
 variation boolean not null default false,autographed boolean not null default false,
 print_run integer,numbered boolean not null default false,source text,source_url text,created_by uuid
);
create table public.card_ownership(user_id uuid references public.profiles(id),card_id uuid references public.cards(id),
 quantity integer not null default 1,possession text not null default 'Collection',created_at timestamptz not null default now(),primary key(user_id,card_id));
create table public.support_requests(user_id uuid,card_id uuid,card_set_id uuid,category text,subject text,details text,status text default 'open');
insert into public.profiles(id,username,role) values ('00000000-0000-0000-0000-000000000001','Admin','admin'),('00000000-0000-0000-0000-000000000002','Collector','user');
insert into public.sports values ('10000000-0000-0000-0000-000000000001','Baseball');
insert into public.card_sets values ('30000000-0000-0000-0000-000000000001','New Set',2026,'Topps','New Set','10000000-0000-0000-0000-000000000001','AI identified (unverified)');
insert into public.cards(id,card_id,identity_key,name,card_set_id,sport_id,year_made,card_number,card_brand,card_series,source)
values ('20000000-0000-0000-0000-000000000001','ai-card','ai-identity','Player A','30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',2026,'#1','Topps','New Set','AI identified (unverified)');
insert into public.card_ownership(user_id,card_id,quantity) values ('00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',3);
insert into public.support_requests(user_id,card_id,card_set_id,category) values ('00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','missing_set_review');
\ir ../supabase/migrations/010_collector_game.sql
\ir ../supabase/migrations/011_admin_set_checklist.sql
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin
  perform public.admin_import_set_checklist('30000000-0000-0000-0000-000000000001','https://example.com/checklist','[{"name":"Player A","card_number":"1","parallel":"Base"}]');
  raise exception 'Non-admin imported a checklist';
 exception when insufficient_privilege then null;end;
 if (public.collector_game_state()->>'xp')::int<>0 then raise exception 'Unverified card earned XP';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$
declare result jsonb; rows jsonb:='[{"name":"Player A","card_number":"1","parallel":"Base"},{"name":"Player A","card_number":"1","parallel":"Gold","print_run":99},{"name":"Player B","card_number":"2","parallel":"","rookie":true}]';
begin
 result:=public.admin_import_set_checklist('30000000-0000-0000-0000-000000000001','https://example.com/checklist',rows);
 if (result->>'inserted')::int<>2 or (result->>'confirmed')::int<>1 or (result->>'unchanged')::int<>0 then raise exception 'Incorrect first import: %',result;end if;
 if (select count(*) from public.cards)<>3 or (select count(*) from public.card_ownership)<>1 then raise exception 'Import duplicated ownership or cards';end if;
 if not (select verified from public.cards where card_id='ai-card') then raise exception 'Existing AI card not reconciled';end if;
 if (select quantity from public.card_ownership)<>3 then raise exception 'Ownership changed';end if;
 if (select public.collector_card_xp(c) from public.cards c where parallel='Gold')<>50 then raise exception 'Imported rarity incorrect';end if;
 result:=public.admin_import_set_checklist('30000000-0000-0000-0000-000000000001','https://example.com/checklist',rows);
 if (result->>'unchanged')::int<>3 or (select count(*) from public.cards)<>3 then raise exception 'Retry must be idempotent: %',result;end if;
 if (select count(*) from public.collector_card_rewards)<>1 then raise exception 'Unowned imported cards awarded XP';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 if (public.collector_game_state()->>'xp')::int<>35 then raise exception 'Confirmed owned card reward incorrect';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$ begin
 begin
  perform public.admin_import_set_checklist('30000000-0000-0000-0000-000000000001','https://example.com/checklist',
  '[{"name":"Player C","card_number":"3","parallel":""},{"name":"Wrong Player","card_number":"1","parallel":""}]');
  raise exception 'Expected identity conflict';
 exception when raise_exception then
  if sqlerrm not like '%conflicts with an existing card%' then raise;end if;
 end;
 if (select count(*) from public.cards)<>3 then raise exception 'Failed batch was not atomic';end if;
 begin
  perform public.admin_import_set_checklist('30000000-0000-0000-0000-000000000001','https://example.com/checklist',
  '[{"name":"Player C","card_number":"3","parallel":"Base"},{"name":"Player C","card_number":"#3","parallel":""}]');
  raise exception 'Expected duplicate rejection';
 exception when raise_exception then
  if sqlerrm not like '%Duplicate checklist row%' then raise;end if;
 end;
 begin
  perform public.admin_import_set_checklist('30000000-0000-0000-0000-000000000001','https://example.com/checklist','[{"name":"Player C","card_number":"3","parallel":"Unknown"}]');
  raise exception 'Expected unknown variant rejection';
 exception when raise_exception then
  if sqlerrm not like '%unresolved variant%' then raise;end if;
 end;
 if (select count(*) from public.cards)<>3 then raise exception 'Failed batch inserted cards';end if;
end $$;
insert into public.card_sets values ('30000000-0000-0000-0000-000000000002','new set',2026,'TOPPS','New Set','10000000-0000-0000-0000-000000000001','Google Sheets bridge');
do $$ begin
 begin
  perform public.admin_import_set_checklist('30000000-0000-0000-0000-000000000001','https://example.com/checklist','[{"name":"Player C","card_number":"3","parallel":""}]');
  raise exception 'Expected duplicate-set rejection';
 exception when raise_exception then
  if sqlerrm not like '%same identity%' then raise;end if;
 end;
end $$;
\ir ../supabase/migrations/024_collector_set_totals.sql
\ir ../supabase/migrations/025_live_set_totals.sql
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin
  perform public.refresh_collector_set_totals();
  raise exception 'Collector refreshed totals';
 exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$ declare s uuid:='30000000-0000-0000-0000-000000000001'; n bigint; begin
 perform public.refresh_collector_set_totals();
 select count(*) into n from public.cards where card_set_id=s;
 if (select loaded_count from public.collector_set_totals where set_id=s)<>n then raise exception 'Wrong loaded count';end if;
 perform public.admin_set_published_total(s,500,'https://example.com/checklist');
 perform public.refresh_collector_set_totals();
 if (select official_total from public.collector_set_totals where set_id=s)<>500 then raise exception 'Published total lost';end if;
 if jsonb_array_length(public.get_collector_set_totals())<1 then raise exception 'Missing public summary';end if;
 begin
  perform public.admin_set_published_total(s,1,'https://example.com/checklist');
  raise exception 'Invalid total accepted';
 exception when raise_exception then
  if sqlerrm='Invalid total accepted' then raise;end if;
 end;
end $$;
do $$ declare n bigint; begin
 insert into public.cards(id,card_id,identity_key,name,card_set_id,sport_id)
 values('20000000-0000-0000-0000-000000000099','live-test','live-test','Live test','30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
 select count(*) into n from public.cards where card_set_id='30000000-0000-0000-0000-000000000001';
 if not exists(select 1 from jsonb_array_elements(public.get_collector_set_totals()) r
 where r->>'set_id'='30000000-0000-0000-0000-000000000001' and (r->>'loaded_count')::bigint=n)
 then raise exception 'Live count failed to update';end if;
end $$;
rollback;
\echo Admin checklist import tests passed.
