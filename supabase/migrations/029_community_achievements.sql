-- Run after 028_collector_challenges.sql.
create table if not exists public.collector_community_visits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  visited_id uuid not null references public.profiles(id) on delete cascade,
  visited_at timestamptz not null default now(),
  primary key(user_id,visited_id),
  check(user_id<>visited_id)
);
alter table public.collector_community_visits enable row level security;
revoke all on public.collector_community_visits from public,anon,authenticated;
create index if not exists collector_community_ownership_card_idx
  on public.card_ownership(card_id,user_id) where quantity>0 and possession in ('Collection','For Sale');

create or replace function public.collector_community_achievement_catalog()
returns table(code text,label text,description text,metric text,target integer,xp integer)
language sql immutable set search_path=public as $$
 select * from (values
 ('profile','Profile Ready','Add a display name and a bio of at least 10 characters.','profile',1,25),
 ('visit1','First Visit','Visit another collector’s profile.','visits',1,15),
 ('visit2','Collector Explorer','Visit 2 different collectors’ profiles.','visits',2,30),
 ('visit3','Community Regular','Visit 3 different collectors’ profiles.','visits',3,50),
 ('visit4','Community Guide','Visit 4 different collectors’ profiles.','visits',4,75),
 ('shared1','Common Ground','Own a card also owned by another collector.','shared',1,25),
 ('shared5','Shared Favorites','Own 5 different cards also owned by others.','shared',5,50),
 ('shared15','Community Curator','Own 15 different cards also owned by others.','shared',15,100),
 ('shared50','Shared Collection','Own 50 different cards also owned by others.','shared',50,250),
 ('people2','First Community','Participate in a community with 2 active collectors.','collectors',2,25),
 ('people5','Growing Community','Participate in a community with 5 active collectors.','collectors',5,75),
 ('cards50','Community 50','Participate in a community with 50 distinct cards.','community_cards',50,50),
 ('cards250','Community 250','Participate in a community with 250 distinct cards.','community_cards',250,125),
 ('cards1000','Community 1000','Participate in a community with 1,000 distinct cards.','community_cards',1000,300),
 ('shared2','Shared Cards 2','Own 2 distinct cards also owned by another collector.','shared',2,30),
 ('shared3','Shared Cards 3','Own 3 distinct cards also owned by another collector.','shared',3,40),
 ('shared10','Shared Cards 10','Own 10 distinct cards also owned by another collector.','shared',10,75),
 ('shared25','Shared Cards 25','Own 25 distinct cards also owned by another collector.','shared',25,150),
 ('shared75','Shared Cards 75','Own 75 distinct cards also owned by another collector.','shared',75,350),
 ('shared100','Shared Cards 100','Own 100 distinct cards also owned by another collector.','shared',100,500),
 ('shared250','Shared Cards 250','Own 250 distinct cards also owned by another collector.','shared',250,1000),
 ('shared500','Shared Cards 500','Own 500 distinct cards also owned by another collector.','shared',500,2000),
 ('cards10','Community Cards 10','Participate in a community owning 10 distinct cards.','community_cards',10,20),
 ('cards25','Community Cards 25','Participate in a community owning 25 distinct cards.','community_cards',25,35),
 ('cards75','Community Cards 75','Participate in a community owning 75 distinct cards.','community_cards',75,60),
 ('cards100','Community Cards 100','Participate in a community owning 100 distinct cards.','community_cards',100,75),
 ('cards150','Community Cards 150','Participate in a community owning 150 distinct cards.','community_cards',150,90),
 ('cards500','Community Cards 500','Participate in a community owning 500 distinct cards.','community_cards',500,175),
 ('cards750','Community Cards 750','Participate in a community owning 750 distinct cards.','community_cards',750,225),
 ('cards1500','Community Cards 1,500','Participate in a community owning 1,500 distinct cards.','community_cards',1500,400),
 ('cards2500','Community Cards 2,500','Participate in a community owning 2,500 distinct cards.','community_cards',2500,600),
 ('cards5000','Community Cards 5,000','Participate in a community owning 5,000 distinct cards.','community_cards',5000,1000),
 ('cards10000','Community Cards 10,000','Participate in a community owning 10,000 distinct cards.','community_cards',10000,1500),
 ('people3','Community Collectors 3','Participate in a community with 3 active collectors.','collectors',3,40),
 ('people4','Community Collectors 4','Participate in a community with 4 active collectors.','collectors',4,55),
 ('people10','Community Collectors 10','Participate in a community with 10 active collectors.','collectors',10,125),
 ('people15','Community Collectors 15','Participate in a community with 15 active collectors.','collectors',15,175),
 ('people25','Community Collectors 25','Participate in a community with 25 active collectors.','collectors',25,250),
 ('people50','Community Collectors 50','Participate in a community with 50 active collectors.','collectors',50,500),
 ('copies25','Community Copies 25','Participate in a community owning 25 total copies.','community_copies',25,25),
 ('copies100','Community Copies 100','Participate in a community owning 100 total copies.','community_copies',100,50),
 ('copies500','Community Copies 500','Participate in a community owning 500 total copies.','community_copies',500,125),
 ('copies1000','Community Copies 1,000','Participate in a community owning 1,000 total copies.','community_copies',1000,200),
 ('copies2500','Community Copies 2,500','Participate in a community owning 2,500 total copies.','community_copies',2500,400),
 ('copies5000','Community Copies 5,000','Participate in a community owning 5,000 total copies.','community_copies',5000,750),
 ('copies10000','Community Copies 10,000','Participate in a community owning 10,000 total copies.','community_copies',10000,1200),
 ('copies25000','Community Copies 25,000','Participate in a community owning 25,000 total copies.','community_copies',25000,2000),
 ('sets5','Community Sets 5','Participate in a community collecting cards from 5 distinct sets.','community_sets',5,25),
 ('sets10','Community Sets 10','Participate in a community collecting cards from 10 distinct sets.','community_sets',10,40),
 ('sets25','Community Sets 25','Participate in a community collecting cards from 25 distinct sets.','community_sets',25,75),
 ('sets50','Community Sets 50','Participate in a community collecting cards from 50 distinct sets.','community_sets',50,125),
 ('sets100','Community Sets 100','Participate in a community collecting cards from 100 distinct sets.','community_sets',100,225),
 ('sets250','Community Sets 250','Participate in a community collecting cards from 250 distinct sets.','community_sets',250,500),
 ('sets500','Community Sets 500','Participate in a community collecting cards from 500 distinct sets.','community_sets',500,900),
 ('sports2','Community Sports 2','Participate in a community collecting cards from 2 sports.','community_sports',2,25),
 ('sports3','Community Sports 3','Participate in a community collecting cards from 3 sports.','community_sports',3,40),
 ('sports5','Community Sports 5','Participate in a community collecting cards from 5 sports.','community_sports',5,75),
 ('sports8','Community Sports 8','Participate in a community collecting cards from 8 sports.','community_sports',8,150),
 ('partners2','Shared With 2 Collectors','Own cards in common with 2 different collectors.','shared_collectors',2,35),
 ('partners3','Shared With 3 Collectors','Own cards in common with 3 different collectors.','shared_collectors',3,60),
 ('partners4','Shared With 4 Collectors','Own cards in common with 4 different collectors.','shared_collectors',4,90),
 ('partners5','Shared With 5 Collectors','Own cards in common with 5 different collectors.','shared_collectors',5,125),
 ('partners10','Shared With 10 Collectors','Own cards in common with 10 different collectors.','shared_collectors',10,250),
 ('partners25','Shared With 25 Collectors','Own cards in common with 25 different collectors.','shared_collectors',25,600)
 ) t(code,label,description,metric,target,xp);
$$;
create or replace function public.collector_community_metrics(p_user uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 with active as materialized (
   select user_id,card_id,quantity from public.card_ownership
   where quantity>0 and possession in ('Collection','For Sale')
 ), mine as (select card_id from active where user_id=p_user),
 shared as (select count(*) n from mine m where exists(
   select 1 from active a where a.card_id=m.card_id and a.user_id<>p_user))
 select jsonb_build_object(
  'profile',case when exists(select 1 from public.profiles where id=p_user
    and length(trim(coalesce(display_name,'')))>0 and length(trim(coalesce(bio,'')))>=10) then 1 else 0 end,
  'visits',(select count(*) from public.collector_community_visits where user_id=p_user),
  'shared',(select n from shared),'owned',(select count(*) from mine),
  'shared_collectors',(select count(distinct a.user_id) from active a
    where a.user_id<>p_user and exists(select 1 from mine m where m.card_id=a.card_id)),
  'collectors',(select count(distinct user_id) from active),
  'community_cards',(select count(distinct card_id) from active),
  'community_copies',(select coalesce(sum(quantity),0) from active),
  'community_sets',(select count(distinct c.card_set_id) from active a join public.cards c on c.id=a.card_id),
  'community_sports',(select count(distinct c.sport_id) from active a join public.cards c on c.id=a.card_id));
$$;
create or replace function public.collector_grant_community(p_user uuid)
returns bigint language plpgsql security definer set search_path=public as $$
declare m jsonb; awarded bigint;
begin
 if p_user is null or not exists(select 1 from public.profiles where id=p_user) then return 0;end if;
 m:=public.collector_community_metrics(p_user);
 with inserted as (
  insert into public.collector_bonus_awards(user_id,award_key,kind,xp)
  select p_user,'community:'||c.code,'achievement',c.xp
  from public.collector_community_achievement_catalog() c
  where coalesce((m->>c.metric)::bigint,0)>=c.target
    and (c.metric not in ('collectors','community_cards','community_copies','community_sets','community_sports') or (m->>'owned')::bigint>0)
  on conflict do nothing returning xp
 ) select coalesce(sum(xp),0) into awarded from inserted;
 return awarded;
end $$;
create or replace function public.collector_record_community_visit(p_visited uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); earned bigint;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_visited is null or p_visited=u then return jsonb_build_object('xp',0);end if;
 if not exists(select 1 from public.profiles where id=p_visited) then
  raise exception 'Collector not found' using errcode='22023';end if;
 insert into public.collector_community_visits(user_id,visited_id) values(u,p_visited) on conflict do nothing;
 earned:=public.collector_grant_community(u);
 return jsonb_build_object('xp',earned);
end $$;
create or replace function public.collector_community_profile_update()
returns trigger language plpgsql security definer set search_path=public as $$
begin perform public.collector_grant_community(new.id);return new;end $$;
drop trigger if exists collector_community_profile_update on public.profiles;
create trigger collector_community_profile_update after update of display_name,bio on public.profiles
 for each row execute function public.collector_community_profile_update();

do $$ begin
 if to_regprocedure('public.collector_game_state_before_community()') is null then
  alter function public.collector_game_state() rename to collector_game_state_before_community;
 end if;
end $$;
create or replace function public.collector_game_state()
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); m jsonb; base jsonb; achievements jsonb; community_xp bigint;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 perform public.collector_grant_community(u);
 base:=public.collector_game_state_before_community();
 m:=public.collector_community_metrics(u);
 select coalesce(sum(xp),0) into community_xp from public.collector_bonus_awards
  where user_id=u and award_key like 'community:%';
 select coalesce(jsonb_agg(jsonb_build_object('code',c.code,'label',c.label,'description',c.description,'metric',c.metric,
   'target',c.target,'xp',c.xp,'progress',coalesce((m->>c.metric)::bigint,0),
   'completed',exists(select 1 from public.collector_bonus_awards b where b.user_id=u and b.award_key='community:'||c.code))
   order by c.target,c.code),'[]'::jsonb) into achievements
 from public.collector_community_achievement_catalog() c;
 return base||jsonb_build_object('community_achievements',achievements,'community_achievement_xp',community_xp);
end $$;
do $$ declare r record; begin
 for r in select id from public.profiles loop perform public.collector_grant_community(r.id);end loop;
end $$;
revoke all on function public.collector_community_achievement_catalog(),public.collector_community_metrics(uuid),
 public.collector_grant_community(uuid),public.collector_community_profile_update(),
 public.collector_game_state_before_community() from public,anon,authenticated;
revoke all on function public.collector_record_community_visit(uuid),public.collector_game_state() from public,anon;
grant execute on function public.collector_record_community_visit(uuid),public.collector_game_state() to authenticated;
