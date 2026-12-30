-- Isolated PostgreSQL fixture matching the production fields used by the migration.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key, username text, display_name text, bio text, avatar_path text, role text default 'user', xp integer default 0, level integer default 1);
create function public.is_catalog_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from public.profiles where id=auth.uid() and role='admin')$$;
create table public.sports(id uuid primary key,name text);
create table public.players(id uuid primary key,name text);
create table public.cards(
 id uuid primary key,name text not null,year_made integer,card_number text,card_series text,
 sport_id uuid,player_id uuid,verified boolean not null default false,parallel text,
 rookie boolean not null default false,insert_card boolean not null default false,
 patch boolean not null default false,relic boolean not null default false,short_print boolean not null default false,
 variation boolean not null default false,autographed boolean not null default false,
 print_run integer,numbered boolean not null default false
);
create table public.card_sets(id uuid primary key);
alter table public.cards enable row level security;
alter table public.card_sets enable row level security;
grant insert,update,delete on public.cards,public.card_sets to authenticated;
create policy "Users can add lightweight catalog references" on public.cards for insert to authenticated with check (true);
create policy "Users can update their lightweight card references" on public.cards for update to authenticated using (true);
create policy "Users can delete their lightweight card references" on public.cards for delete to authenticated using (true);
create policy "Authenticated users can create catalog sets" on public.card_sets for insert to authenticated with check (true);
create policy "Authenticated users can update catalog sets" on public.card_sets for update to authenticated using (true);
create table public.card_ownership(user_id uuid references public.profiles(id),card_id uuid references public.cards(id),
 quantity integer not null default 1,possession text not null default 'Collection',created_at timestamptz not null default now(),primary key(user_id,card_id));
grant update,select on public.profiles to authenticated;
insert into public.profiles(id,username,xp,level) values
('00000000-0000-0000-0000-000000000001','Alpha',999999,999),
('00000000-0000-0000-0000-000000000002','Beta',0,1);
insert into public.sports values ('10000000-0000-0000-0000-000000000001','Baseball');
insert into public.cards(id,name,year_made,card_number,card_series,sport_id,verified,print_run) values
('20000000-0000-0000-0000-000000000001','Player A',2026,'1','Series 1','10000000-0000-0000-0000-000000000001',true,null),
('20000000-0000-0000-0000-000000000002','Player A',2026,'1','Series 1','10000000-0000-0000-0000-000000000001',true,25),
('20000000-0000-0000-0000-000000000003','Player B',2026,'2','Series 1','10000000-0000-0000-0000-000000000001',false,1),
('20000000-0000-0000-0000-000000000004','Player B',2026,'3','Series 1','10000000-0000-0000-0000-000000000001',true,1);
insert into public.card_ownership values
('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',2,'Collection'),
('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003',1,'Collection'),
('00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',1,'For Sale'),
('00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000004',9,'Sold');

\ir ../supabase/migrations/010_collector_game.sql

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$
declare st jsonb; b jsonb;
begin
 st:=public.collector_game_state();
 if (st->>'xp')::integer<>35 or (st->>'pending_count')::integer<>1 then raise exception 'Backfill or pending reward mismatch: %',st;end if;
 if (select count(*) from public.collector_card_rewards)<>2 then raise exception 'Backfill must exclude sold and unverified';end if;
 if exists(select 1 from pg_policies where schemaname='public' and policyname in ('Users can add lightweight catalog references','Users can update their lightweight card references','Users can delete their lightweight card references','Authenticated users can create catalog sets','Authenticated users can update catalog sets')) then raise exception 'Legacy catalog write policy survived';end if;
 if has_table_privilege('authenticated','public.cards','INSERT') or has_table_privilege('authenticated','public.cards','DELETE') or has_table_privilege('authenticated','public.card_sets','UPDATE') then raise exception 'Legacy catalog write privilege survived';end if;
 if has_table_privilege('authenticated','public.collector_card_rewards','INSERT') or has_table_privilege('authenticated','public.collector_card_rewards','UPDATE') then raise exception 'Client can write reward ledger';end if;
 if has_column_privilege('authenticated','public.profiles','xp','UPDATE') or has_column_privilege('authenticated','public.profiles','role','UPDATE') or has_column_privilege('authenticated','public.profiles','level','UPDATE') then raise exception 'Client can edit XP/role/level';end if;
 if not has_column_privilege('authenticated','public.profiles','display_name','UPDATE') then raise exception 'Profile edit broken';end if;
 if has_function_privilege('anon','public.collector_game_leaderboard(text,text,text,text)','EXECUTE') then raise exception 'Anonymous ranking access';end if;
 b:=public.collector_game_leaderboard('cards','','all');
 if b->0->>'key'<>'20000000-0000-0000-0000-000000000001' or (b->0->>'score')::int<>2 then raise exception 'Popularity must count distinct active collectors: %',b;end if;
end $$;
update public.card_ownership set quantity=100 where user_id='00000000-0000-0000-0000-000000000001' and card_id='20000000-0000-0000-0000-000000000001';
delete from public.card_ownership where user_id='00000000-0000-0000-0000-000000000001' and card_id='20000000-0000-0000-0000-000000000001';
insert into public.card_ownership values ('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',1,'Collection');
insert into public.card_ownership values ('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002',1,'Collection');
do $$
declare st jsonb; b jsonb;
begin
 st:=public.collector_game_state();
 if (st->>'xp')::int<>120 or (st->>'earned_count')::int<>2 then raise exception 'Repeat add/rarity mismatch: %',st;end if;
 b:=public.collector_game_leaderboard('player_collectors','10000000-0000-0000-0000-000000000001:player a','all');
 if b->0->>'label'<>'Alpha' or (b->0->>'score')::int<>2 then raise exception 'Player rank mismatch: %',b;end if;
 b:=public.collector_game_leaderboard('card_collectors','20000000-0000-0000-0000-000000000001','all');
 if (b->0->>'rank')::int<>1 or (b->1->>'rank')::int<>1 then raise exception 'Tied rankings mismatch: %',b;end if;
end $$;
update public.cards set verified=true where id='20000000-0000-0000-0000-000000000003';
do $$
declare st jsonb; b jsonb;
begin
 st:=public.collector_game_state();
 if (st->>'xp')::int<>260 or (st->>'pending_count')::int<>0 then raise exception 'Review reward mismatch: %',st;end if;
 b:=public.collector_game_leaderboard('xp','','week');
 if (b->0->>'score')::int<>260 or b->0->>'label'<>'Alpha' then raise exception 'Weekly reward mismatch: %',b;end if;
 b:=public.collector_game_leaderboard('players','','all');
 if b->0->>'label'<>'Player A' or (b->0->>'score')::int<>2 then raise exception 'Popular player mismatch: %',b;end if;
 b:=public.collector_game_leaderboard('players','','all','Player B');
 if jsonb_array_length(b)<>1 or b->0->>'label'<>'Player B' or (b->0->>'rank')::int<>2 then raise exception 'Search must retain global rank: %',b;end if;
 if (st->>'weekly_current_bonus')::int<>35 then raise exception 'Weekly mission bonus mismatch: %',st;end if;
end $$;
update public.cards set print_run=99 where id='20000000-0000-0000-0000-000000000003';
do $$ begin
 if (public.collector_game_state()->>'xp')::int<>190 then raise exception 'Catalog correction must revise rarity reward';end if;
end $$;
update public.cards set verified=false where id='20000000-0000-0000-0000-000000000003';
do $$ begin
 if (public.collector_game_state()->>'xp')::int<>120 then raise exception 'Revoked verification must remove reward';end if;
end $$;
-- Master catalog confirmation also qualifies, but exclusion overrides it.
update public.cards set game_catalog_trusted=true where id='20000000-0000-0000-0000-000000000003';
do $$ begin
 if (public.collector_game_state()->>'xp')::int<>190 then raise exception 'Trusted catalog reward mismatch';end if;
end $$;
update public.cards set game_catalog_blocked=true where id='20000000-0000-0000-0000-000000000003';
do $$ begin
 if (public.collector_game_state()->>'xp')::int<>120 or (public.collector_game_state()->>'blocked_count')::int<>1 then raise exception 'Exclusion must revoke rewards';end if;
 if jsonb_array_length(public.collector_game_leaderboard('players','','all','Player B'))<>0 then raise exception 'Excluded card still affects rankings';end if;
 begin
   perform public.admin_review_card_rarity('20000000-0000-0000-0000-000000000003',true,'Gold',99,true,false,false,false,false,false,false,false);
   raise exception 'Non-admin rarity approval succeeded';
 exception when insufficient_privilege then null;end;
end $$;
update public.profiles set role='admin' where id='00000000-0000-0000-0000-000000000001';
select public.admin_review_card_rarity('20000000-0000-0000-0000-000000000003',true,'Gold',99,true,false,false,false,false,false,false,false);
do $$ begin
 if (public.collector_game_state()->>'xp')::int<>190 then raise exception 'Admin reapproval failed';end if;
end $$;
select public.admin_review_card_rarity('20000000-0000-0000-0000-000000000003',false,'Gold',99,true,false,false,false,false,false,false,false);
update public.profiles set role='user' where id='00000000-0000-0000-0000-000000000001';
update public.collector_card_rewards set earned_at=now()-interval '400 days'
where user_id='00000000-0000-0000-0000-000000000001' and card_id='20000000-0000-0000-0000-000000000001';
do $$
declare b jsonb;
begin
 b:=public.collector_game_leaderboard('xp','','week');
 if (b->0->>'score')::int<>85 then raise exception 'Period scoring or duplicate milestone mismatch: %',b;end if;
end $$;
set local role authenticated;
do $$ begin
 if (public.collector_game_state()->>'xp')::int<>120 then raise exception 'Authenticated game state unavailable';end if;
 begin
   update public.profiles set xp=1000000 where id='00000000-0000-0000-0000-000000000001';
   raise exception 'Unauthorized update succeeded';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Migration 013: complete unreviewed cards earn basic credit immediately.
alter table public.cards add column card_brand text, add column card_set_id uuid,
 add column variant_type text, add column created_by uuid;
create table public.support_requests(user_id uuid,card_id uuid,category text,subject text,details text);
insert into public.card_sets values ('30000000-0000-0000-0000-000000000001');
update public.cards set card_brand='Topps',card_set_id='30000000-0000-0000-0000-000000000001';
insert into public.cards(id,name,year_made,card_number,card_series,card_brand,sport_id,card_set_id,print_run) values
('20000000-0000-0000-0000-000000000005','Player C',2026,'5','Series 1','Topps','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',1);
insert into public.card_ownership values
('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000005',1,'Collection');
\ir ../supabase/migrations/013_nonblocking_catalog_review.sql
do $$ begin
 if not exists(select 1 from public.collector_card_rewards where card_id='20000000-0000-0000-0000-000000000005' and xp=10) then raise exception 'Backfill missing basic reward';end if;
end $$;
insert into public.cards(id,name,year_made,card_number,card_series,card_brand,sport_id,card_set_id,parallel,print_run,created_by) values
('20000000-0000-0000-0000-000000000006','Player D',2026,'6','Series 1','Topps','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','Gold',1,'00000000-0000-0000-0000-000000000001'),
('20000000-0000-0000-0000-000000000007','Player E',2026,'7','Series 1','Topps','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','Unknown',null,'00000000-0000-0000-0000-000000000001');
insert into public.card_ownership values
('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000006',1,'Collection'),
('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000007',1,'Collection');
do $$ begin
 if (select count(*) from public.support_requests where category='new_card_review')<>2 then raise exception 'New cards must be queued regardless of eligibility';end if;
 if not exists(select 1 from public.collector_card_rewards where card_id='20000000-0000-0000-0000-000000000006' and xp=10) then raise exception 'New card basic reward missing';end if;
 if exists(select 1 from public.collector_card_rewards where card_id='20000000-0000-0000-0000-000000000007') then raise exception 'Unresolved identity earned XP';end if;
 if not exists(select 1 from public.card_ownership where card_id='20000000-0000-0000-0000-000000000007') then raise exception 'Review blocked ownership';end if;
end $$;
update public.cards set verified=true where id='20000000-0000-0000-0000-000000000006';
do $$ begin
 if not exists(select 1 from public.collector_card_rewards where card_id='20000000-0000-0000-0000-000000000006' and xp=120) then raise exception 'Rarity review failed to upgrade XP';end if;
end $$;
update public.cards set game_catalog_blocked=true where id='20000000-0000-0000-0000-000000000006';
do $$ begin
 if exists(select 1 from public.collector_card_rewards where card_id='20000000-0000-0000-0000-000000000006') then raise exception 'Admin exclusion failed';end if;
 if not exists(select 1 from public.card_ownership where card_id='20000000-0000-0000-0000-000000000006') then raise exception 'Admin exclusion deleted ownership';end if;
end $$;

-- 014: all owned cards count regardless of XP eligibility, including duplicates.
insert into public.profiles(id,username) values
('00000000-0000-0000-0000-000000000003','Gamma'),
('00000000-0000-0000-0000-000000000004','Delta'),
('00000000-0000-0000-0000-000000000005','Epsilon');
insert into public.card_ownership(user_id,card_id,quantity,possession) values
('00000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000007',4,'Collection'),
('00000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001',2,'For Sale'),
('00000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001',0,'Collection');
update public.card_ownership set quantity=3 where user_id='00000000-0000-0000-0000-000000000001' and card_id='20000000-0000-0000-0000-000000000001';
\ir ../supabase/migrations/014_collection_leaderboard_counts.sql
do $$
declare b jsonb; x jsonb; n bigint; copies bigint;
begin
 b:=public.collector_game_leaderboard('collection','','all');
 if jsonb_array_length(b)<>5 then raise exception 'All five accounts must appear: %',b;end if;
 select count(*),sum(quantity) into n,copies from public.card_ownership where user_id=auth.uid() and quantity>0 and possession in ('Collection','For Sale');
 select value into x from jsonb_array_elements(b) where value->>'is_me'='true';
 if (x->>'score')::bigint<>n or n<>6 then raise exception 'Unique total mismatch: %',b;end if;
 b:=public.collector_game_leaderboard('copies','','all');
 select value into x from jsonb_array_elements(b) where value->>'is_me'='true';
 if (x->>'score')::bigint<>copies or copies<>8 then raise exception 'Copies total mismatch: %',b;end if;
 if not exists(select 1 from jsonb_array_elements(b) where value->>'label'='Gamma' and (value->>'score')::int=4) then raise exception 'Pending card copies missing';end if;
 if not exists(select 1 from jsonb_array_elements(b) where value->>'label'='Epsilon' and (value->>'score')::int=0) then raise exception 'Zero-card collector missing';end if;
 if jsonb_array_length(public.collector_game_leaderboard('xp','','all'))<>5 then raise exception 'XP should list all profiles';end if;
end $$;
-- 015: private ownership rows remain visible only to their respective owner.
alter table public.card_ownership add column grade text,add column grading_company text,add column for_sale_price numeric,add column notes text;
alter table public.card_ownership enable row level security;
grant usage on schema auth to authenticated;
grant select,update on public.card_ownership to authenticated;
create policy "Authenticated users can view community ownership" on public.card_ownership for select to authenticated using(true);
create policy "Users can update their own cards" on public.card_ownership for update to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
update public.card_ownership set notes='private test note' where user_id='00000000-0000-0000-0000-000000000002';
alter table public.profiles add unique(username);
create table auth.users(id uuid primary key,raw_user_meta_data jsonb,email text);
\ir ../supabase/migrations/015_multiuser_ownership_privacy.sql
set local role authenticated;
do $$ begin
 if exists(select 1 from public.card_ownership where user_id<>auth.uid()) then raise exception 'Private ownership leak';end if;
 if not exists(select 1 from public.community_card_ownership where user_id='00000000-0000-0000-0000-000000000002') then raise exception 'Community inventory disappeared';end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='community_card_ownership' and column_name='notes') then raise exception 'Private notes exposed in community view';end if;
 update public.card_ownership set quantity=99 where user_id='00000000-0000-0000-0000-000000000002';
 if found then raise exception 'Cross-account write allowed';end if;
end $$;
reset role;
create trigger test_new_user after insert on auth.users for each row execute function public.handle_new_user();
insert into auth.users values
('00000000-0000-0000-0000-000000000006','{"display_name":"Same Name"}','a@example.test'),
('00000000-0000-0000-0000-000000000007','{"display_name":"Same Name"}','a@other.test');
do $$ begin
 if (select count(distinct username) from public.profiles where id in ('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007'))<>2 then raise exception 'Signup name collision';end if;
end $$;
\ir test-copy-xp.sql
\ir test-rarity-xp.sql
\ir test-community-stats.sql
\ir test-batch-scan-import.sql
\ir test-collector-challenges.sql
\ir test-community-achievements.sql
\ir test-collector-activity.sql
\ir test-xp-ceremonies.sql
\ir test-activity-leaderboard.sql
\ir ../supabase/migrations/038_xp_leaderboard.sql
do $$
declare
 u uuid:='00000000-0000-0000-0000-000000000001';
 other_id uuid:='38000000-0000-0000-0000-000000000001';
 home bigint; board jsonb; actual bigint; period_name text;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 insert into public.profiles(id,username) values(other_id,'BonusOnly');
 insert into public.collector_bonus_awards(user_id,award_key,kind,xp,earned_at) values
 (u,'test:prior','achievement',9400,now()-interval '45 days'),
 (other_id,'test:current','achievement',75,now());
 home:=(public.collector_game_state()->>'xp')::bigint;
 board:=public.collector_game_leaderboard('xp','','all');
 select (r->>'score')::bigint into actual from jsonb_array_elements(board) r where r->>'is_me'='true';
 if actual is distinct from home or home<9400 then raise exception 'Home % vs board %',home,actual;end if;
 foreach period_name in array array['all','week','month'] loop
  board:=public.collector_game_leaderboard('xp','',period_name);
  if not exists(select 1 from jsonb_array_elements(board) r where r->>'key'=other_id::text and (r->>'score')::bigint=75)
   then raise exception 'Missing bonus-only collector in %',period_name;end if;
  if period_name<>'all' and exists(select 1 from jsonb_array_elements(board) r where r->>'key'=u::text and (r->>'score')::bigint>=home)
   then raise exception 'Previous bonus leaked into %',period_name;end if;
 end loop;
end $$;
-- A single bulk addition must cross every applicable threshold.
insert into public.profiles(id,username) values('39000000-0000-0000-0000-000000000001','CopyCollector');
insert into public.card_ownership(user_id,card_id,quantity,possession)
 values('39000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',588,'Collection');
\ir ../supabase/migrations/039_full_copy_rewards.sql
do $$
declare
 u uuid:='39000000-0000-0000-0000-000000000001';
 st jsonb; pub jsonb; m jsonb; b jsonb; rate integer;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 select xp into strict rate from public.collector_card_rewards where user_id=u;
 st:=public.collector_game_state();
 pub:=public.collector_public_progress(u);
 m:=public.collector_event_metrics(u);
 if (st->>'earned_count')::int is distinct from 588 or (st->>'weekly_count')::int<>588 or
    (st->>'milestone_xp')::int<>2775 or (st->>'weekly_bonus')::int<60 or
    (pub->>'rewarded_unique')::int<>1 or (pub->>'rewarded_extra_copies')::int<>587 or
    pub->>'xp' is distinct from st->>'xp' or (m->>'cards')::int<>588 or
    (m->>'base_xp')::int<>588*rate or (m->>'players')::int<>1 then
    raise exception 'Quantity mismatch %, %, %',st,pub,m;end if;
 if not exists(select 1 from public.collector_bonus_awards where user_id=u and award_key='achievement:300')
 then raise exception 'Achievement missing';end if;
 select value into strict b from jsonb_array_elements(public.collector_game_leaderboard('xp','','all'))
 where value->>'is_me'='true';
 if b->>'detail' is distinct from '588 rewarded copies' or b->>'score' is distinct from st->>'xp'
 then raise exception 'Ranking mismatch %',b;end if;
 update public.card_ownership set quantity=1 where user_id=u;
 update public.card_ownership set quantity=588 where user_id=u;
 if public.collector_game_state()->>'xp' is distinct from st->>'xp' then raise exception 'Re-add paid twice';end if;
 update public.card_ownership set quantity=589 where user_id=u;
 if public.collector_game_state()->>'earned_count' is distinct from '589' then raise exception 'New duplicate missing';end if;
 if has_function_privilege('authenticated','public.collector_reward_events(uuid)','EXECUTE') then raise exception 'Raw history exposed';end if;
end $$;
rollback;
\echo Collector database tests passed.
