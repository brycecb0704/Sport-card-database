-- Run after 020, 022, 023 and 027. All periods use UTC.
-- Competition scores count card and copy XP only. Bonus XP never feeds a contest.
create table if not exists public.collector_game_launch (
  singleton boolean primary key default true check(singleton),
  launched_at timestamptz not null default now()
);
insert into public.collector_game_launch(singleton) values(true) on conflict do nothing;
create table if not exists public.collector_bonus_awards (
  user_id uuid not null references public.profiles(id) on delete cascade,
  award_key text not null,
  kind text not null check(kind in ('daily','achievement')),
  xp integer not null check(xp>0),
  earned_at timestamptz not null default now(),
  primary key(user_id,award_key)
);
create index if not exists collector_bonus_awards_period_idx on public.collector_bonus_awards(earned_at,user_id);
create table if not exists public.collector_contest_periods (
  kind text not null check(kind in ('day','week','month')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  settled_at timestamptz,
  primary key(kind,starts_at)
);
create table if not exists public.collector_contest_awards (
  kind text not null,
  starts_at timestamptz not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  score bigint not null check(score>0),
  xp integer not null,
  stars integer not null,
  earned_at timestamptz not null,
  primary key(kind,starts_at,user_id),
  foreign key(kind,starts_at) references public.collector_contest_periods(kind,starts_at)
);
alter table public.collector_game_launch enable row level security;
alter table public.collector_bonus_awards enable row level security;
alter table public.collector_contest_periods enable row level security;
alter table public.collector_contest_awards enable row level security;
revoke all on public.collector_game_launch,public.collector_bonus_awards,
  public.collector_contest_periods,public.collector_contest_awards from public,anon,authenticated;

create or replace function public.collector_daily_catalog()
returns table(ord integer,code text,label text,metric text,target integer,xp integer)
language sql immutable set search_path=public as $$
 select * from (values
 (0,'first','First Pull','cards',1,10),(1,'three','Triple Play','cards',3,20),
 (2,'five','Five Card Sprint','cards',5,30),(3,'ten','Ten Card Sprint','cards',10,50),
 (4,'rare','Rare Find','rare',1,25),(5,'rare_two','Rare Pair','rare',2,45),
 (6,'rookie','Rookie Hunt','rookie',1,20),(7,'rookie_two','Rookie Pair','rookie',2,35),
 (8,'insert','Insert Hunt','insert',1,20),(9,'parallel','Parallel Hunt','parallel',1,20),
 (10,'numbered','Numbered Find','numbered',1,25),(11,'memo','Memorabilia Find','memo',1,30),
 (12,'auto','Autograph Find','auto',1,30),(13,'sports','Sport Switch','sports',2,25),
 (14,'sets','Set Explorer','sets',3,25),(15,'players','Player Mix','players',3,25),
 (16,'brands','Brand Mix','brands',2,20),(17,'years','Across the Years','years',3,25),
 (18,'copies','Extra Copies','extras',2,20),(19,'xp','XP Sprint','base_xp',50,25)
 ) t(ord,code,label,metric,target,xp);
$$;
create or replace function public.collector_daily_plan(p_day date)
returns table(code text,label text,metric text,target integer,xp integer)
language sql immutable set search_path=public as $$
 select c.code,c.label,c.metric,c.target,c.xp
 from generate_series(0,2) s(slot) join public.collector_daily_catalog() c
 on c.ord=mod(mod((p_day-date '2026-01-01')*7+s.slot*5,20)+20,20)
 order by s.slot;
$$;
create or replace function public.collector_achievement_catalog()
returns table(code text,label text,metric text,target integer,xp integer)
language sql immutable set search_path=public as $$
 select * from (values
 ('five','Five Card Starter','cards',5,30),('25','Collector 25','cards',25,100),
 ('75','Collector 75','cards',75,200),('150','Collector 150','cards',150,400),
 ('300','Collector 300','cards',300,800),('750','Collector 750','cards',750,1500),
 ('sports','Multi-Sport Collector','sports',3,75),('sets','Set Explorer','sets',10,100),
 ('players','Roster Builder','players',25,100),('years','Across Decades','years',10,150),
 ('rookie','Rookie Specialist','rookie',10,120),('auto','Signature Hunter','auto',5,150),
 ('numbered','Numbered Vault','numbered',10,150),('memo','Memorabilia Collector','memo',5,120),
 ('rare','Rare Reserve','rare',5,150),('extras','Duplicate Desk','extras',20,100)
 ) t(code,label,metric,target,xp);
$$;

-- Read the existing server-owned reward events. A re-add cannot create a new event.
create or replace function public.collector_event_metrics(p_user uuid,p_since timestamptz default null,p_until timestamptz default null)
returns jsonb language sql stable security definer set search_path=public as $$
 with cards as (
   select r.xp,c.* from public.collector_card_rewards r join public.cards c on c.id=r.card_id
   where r.user_id=p_user and (p_since is null or r.earned_at>=p_since)
     and (p_until is null or r.earned_at<p_until)
 ), extra as (
   select coalesce(sum(e.copies),0) n from public.collector_copy_rewards e
   join public.collector_card_rewards r using(user_id,card_id)
   where e.user_id=p_user and (p_since is null or e.earned_at>=p_since)
     and (p_until is null or e.earned_at<p_until)
 )
 select jsonb_build_object(
   'cards',count(*),'base_xp',coalesce(sum(xp),0),'rare',count(*) filter(where xp>=40),
   'rookie',count(*) filter(where rookie),'auto',count(*) filter(where autographed),
   'numbered',count(*) filter(where numbered),'memo',count(*) filter(where patch or relic),
   'insert',count(*) filter(where insert_card),
   'parallel',count(*) filter(where coalesce(trim(lower(parallel)),'') not in ('','base','base card','regular','standard','unknown','uncertain','unconfirmed')),
   'sports',count(distinct sport_id),'sets',count(distinct card_set_id),
   'players',count(distinct (sport_id,lower(trim(name)))),
   'brands',count(distinct nullif(lower(trim(card_brand)),'')),
   'years',count(distinct year_made),
   'extras',(select n from extra))
 from cards;
$$;

-- Award once, on the server. Called on reward events and when progress is opened.
create or replace function public.collector_grant_bonuses(p_user uuid)
returns void language plpgsql security definer set search_path=public as $$
declare d date:=(now() at time zone 'UTC')::date; start_at timestamptz; m jsonb; life jsonb;
begin
 if p_user is null then return; end if;
 select greatest(d::timestamp at time zone 'UTC',launched_at) into start_at from public.collector_game_launch where singleton;
 m:=public.collector_event_metrics(p_user,start_at,now()+interval '1 second');
 life:=public.collector_event_metrics(p_user);
 insert into public.collector_bonus_awards(user_id,award_key,kind,xp)
 select p_user,'daily:'||d::text||':'||c.code,'daily',c.xp
 from public.collector_daily_plan(d) c where coalesce((m->>c.metric)::bigint,0)>=c.target
 on conflict do nothing;
 insert into public.collector_bonus_awards(user_id,award_key,kind,xp)
 select p_user,'achievement:'||c.code,'achievement',c.xp
 from public.collector_achievement_catalog() c where coalesce((life->>c.metric)::bigint,0)>=c.target
 on conflict do nothing;
end $$;
create or replace function public.collector_bonus_on_event()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 perform public.collector_grant_bonuses(new.user_id);
 return new;
end $$;
drop trigger if exists collector_bonus_base_event on public.collector_card_rewards;
create trigger collector_bonus_base_event after insert on public.collector_card_rewards
for each row execute function public.collector_bonus_on_event();
drop trigger if exists collector_bonus_copy_event on public.collector_copy_rewards;
create trigger collector_bonus_copy_event after insert on public.collector_copy_rewards
for each row execute function public.collector_bonus_on_event();

-- Contests use raw card and copy XP, excluding all bonuses. The first partial
-- period begins at launch. Ties for first share the prize.
create or replace function public.collector_contest_scores(p_start timestamptz,p_end timestamptz)
returns table(user_id uuid,score bigint)
language sql stable security definer set search_path=public as $$
 with bounds as (select greatest(p_start,launched_at) lo,p_end hi from public.collector_game_launch where singleton),
 events as (
  select r.user_id,r.xp::bigint points from public.collector_card_rewards r,bounds b
   where r.earned_at>=b.lo and r.earned_at<b.hi
  union all
  select e.user_id,e.copies::bigint*r.xp from public.collector_copy_rewards e
   join public.collector_card_rewards r using(user_id,card_id),bounds b
   where e.earned_at>=b.lo and e.earned_at<b.hi
 )
 select user_id,sum(points)::bigint from events group by user_id having sum(points)>0;
$$;
create or replace function public.collector_settle_contests()
returns void language plpgsql security definer set search_path=public as $$
declare k text; step interval; launch timestamptz; rec record; prize integer; star integer;
begin
 perform pg_advisory_xact_lock(184202628);
 select launched_at into launch from public.collector_game_launch where singleton;
 foreach k in array array['day','week','month'] loop
  step:=case k when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end;
  insert into public.collector_contest_periods(kind,starts_at,ends_at)
  select k,s at time zone 'UTC',(s+step) at time zone 'UTC'
  from generate_series(date_trunc(k,launch at time zone 'UTC'),
    date_trunc(k,now() at time zone 'UTC')-step,step) s
  on conflict do nothing;
 end loop;
 for rec in select * from public.collector_contest_periods where settled_at is null and ends_at<=now() order by starts_at,kind for update loop
  prize:=case rec.kind when 'day' then 50 when 'week' then 150 else 400 end;
  star:=case rec.kind when 'day' then 1 when 'week' then 3 else 5 end;
  insert into public.collector_contest_awards(kind,starts_at,user_id,score,xp,stars,earned_at)
  select rec.kind,rec.starts_at,s.user_id,s.score,prize,star,rec.ends_at
  from public.collector_contest_scores(rec.starts_at,rec.ends_at) s
  where s.score=(select max(t.score) from public.collector_contest_scores(rec.starts_at,rec.ends_at) t)
  on conflict do nothing;
  update public.collector_contest_periods set settled_at=now() where kind=rec.kind and starts_at=rec.starts_at;
 end loop;
end $$;

-- Preserve the existing game calculations for the extended views. The guards
-- allow this migration to be rerun in the SQL editor.
do $$ begin
 if to_regprocedure('public.collector_game_state_base()') is null then
  alter function public.collector_game_state() rename to collector_game_state_base;
 end if;
 if to_regprocedure('public.collector_public_progress_base(uuid)') is null then
  alter function public.collector_public_progress(uuid) rename to collector_public_progress_base;
 end if;
 if to_regprocedure('public.collector_game_leaderboard_base(text,text,text,text)') is null then
  alter function public.collector_game_leaderboard(text,text,text,text) rename to collector_game_leaderboard_base;
 end if;
end $$;

create or replace function public.collector_game_state()
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date;
 base jsonb; m jsonb; life jsonb; bonus bigint; contest bigint; stars bigint;
 launch timestamptz; daily jsonb; achievements jsonb; recent_awards jsonb;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501'; end if;
 perform public.collector_settle_contests();
 perform public.collector_grant_bonuses(u);
 select launched_at into launch from public.collector_game_launch where singleton;
 m:=public.collector_event_metrics(u,greatest(d::timestamp at time zone 'UTC',launch),now()+interval '1 second');
 life:=public.collector_event_metrics(u);
 base:=public.collector_game_state_base();
 select coalesce(sum(xp),0) into bonus from public.collector_bonus_awards where user_id=u;
 select coalesce(sum(xp),0),coalesce(sum(a.stars),0) into contest,stars
 from public.collector_contest_awards a where user_id=u;
 select coalesce(jsonb_agg(jsonb_build_object('code',c.code,'label',c.label,'metric',c.metric,
   'target',c.target,'xp',c.xp,'progress',coalesce((m->>c.metric)::bigint,0),
   'completed',exists(select 1 from public.collector_bonus_awards b where b.user_id=u and b.award_key='daily:'||d::text||':'||c.code))
   order by c.ordinality),'[]'::jsonb) into daily
 from public.collector_daily_plan(d) with ordinality c;
 select coalesce(jsonb_agg(jsonb_build_object('code',c.code,'label',c.label,'metric',c.metric,
   'target',c.target,'xp',c.xp,'progress',coalesce((life->>c.metric)::bigint,0),
   'completed',exists(select 1 from public.collector_bonus_awards b where b.user_id=u and b.award_key='achievement:'||c.code))
   order by c.target,c.code),'[]'::jsonb) into achievements from public.collector_achievement_catalog() c;
 select coalesce(jsonb_agg(to_jsonb(a) order by a.earned_at desc),'[]'::jsonb) into recent_awards
 from (select ca.kind,ca.starts_at,ca.score,ca.xp,ca.stars,ca.earned_at from public.collector_contest_awards ca
  where ca.user_id=u order by ca.earned_at desc,ca.kind limit 12) a;
 return base||jsonb_build_object('xp',coalesce((base->>'xp')::bigint,0)+bonus+contest,
  'challenge_achievement_xp',bonus,'contest_xp',contest,'stars',stars,
  'daily_challenges',daily,'daily_reset_at',(d+1)::timestamp at time zone 'UTC',
  'achievements',achievements,'contest_awards',recent_awards);
end $$;

create or replace function public.collector_public_progress(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare base jsonb; bonus bigint; contest bigint; stars bigint;
begin
 base:=public.collector_public_progress_base(p_user_id);
 perform public.collector_settle_contests();
 select coalesce(sum(xp),0) into bonus from public.collector_bonus_awards where user_id=p_user_id;
 select coalesce(sum(xp),0),coalesce(sum(a.stars),0) into contest,stars
 from public.collector_contest_awards a where user_id=p_user_id;
 return base||jsonb_build_object('xp',coalesce((base->>'xp')::bigint,0)+bonus+contest,'stars',stars);
end $$;

create or replace function public.collector_contest_board(p_kind text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); lo timestamptz; hi timestamptz; step interval; rows jsonb;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_kind not in ('day','week','month') then raise exception 'Invalid contest period'; end if;
 perform public.collector_settle_contests();
 step:=case p_kind when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end;
 lo:=date_trunc(p_kind,now() at time zone 'UTC') at time zone 'UTC';
 hi:=((lo at time zone 'UTC')+step) at time zone 'UTC';
 with ranked as (
  select s.*,dense_rank() over(order by score desc) r from public.collector_contest_scores(lo,hi) s
 ) select coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,
   'label',coalesce(nullif(p.display_name,''),p.username,'Collector'),'score',r.score,
   'rank',r.r,'is_me',r.user_id=u) order by r.r,p.username),'[]'::jsonb)
 into rows from ranked r join public.profiles p on p.id=r.user_id where r.r<=10 or r.user_id=u;
 return jsonb_build_object('kind',p_kind,'starts_at',lo,'ends_at',hi,'rows',rows,
  'xp',case p_kind when 'day' then 50 when 'week' then 150 else 400 end,
  'stars',case p_kind when 'day' then 1 when 'week' then 3 else 5 end);
end $$;

-- Include the new awards in competitive XP rankings for every collector.
create or replace function public.collector_game_leaderboard(
 p_mode text default 'xp',p_subject text default '',p_period text default 'all',p_query text default ''
) returns jsonb language plpgsql security definer set search_path=public as $$
declare cutoff timestamptz; result jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_mode<>'xp' then return public.collector_game_leaderboard_base(p_mode,p_subject,p_period,p_query); end if;
 if p_period not in ('all','week','month') then raise exception 'Invalid period'; end if;
 perform public.collector_settle_contests();
 cutoff:=case p_period when 'week' then date_trunc('week',now() at time zone 'UTC') at time zone 'UTC'
  when 'month' then date_trunc('month',now() at time zone 'UTC') at time zone 'UTC' else '-infinity'::timestamptz end;
 with base as (
  select user_id,coalesce(sum(xp) filter(where earned_at>=cutoff),0)
   +public.collector_milestone_xp(count(*))-public.collector_milestone_xp(count(*) filter(where earned_at<cutoff)) score
  from public.collector_card_rewards group by user_id
 ), events as (
  select e.user_id,e.copies::bigint*r.xp score from public.collector_copy_rewards e
   join public.collector_card_rewards r using(user_id,card_id) where e.earned_at>=cutoff
  union all select user_id,xp::bigint from public.collector_weekly_rewards(null) where earned_at>=cutoff
  union all select user_id,xp::bigint from public.collector_bonus_awards where earned_at>=cutoff
  union all select user_id,xp::bigint from public.collector_contest_awards where earned_at>=cutoff
 ), extra as (select user_id,sum(score) score from events group by user_id),
 scores as (
  select p.id,p.username,coalesce(nullif(p.display_name,''),p.username,'Collector') label,
   (coalesce(b.score,0)+coalesce(e.score,0))::bigint score
  from public.profiles p left join base b on b.user_id=p.id left join extra e on e.user_id=p.id
 ), ranked as (
  select *,dense_rank() over(order by score desc) r,row_number() over(order by score desc,label,id) n from scores
 ) select coalesce(jsonb_agg(jsonb_build_object('key',id,'label',label,'score',score,'rank',r,
    'is_me',id=auth.uid(),'detail','Competitive XP') order by n),'[]'::jsonb)
 into result from ranked where n<=100 or id=auth.uid();
 return result;
end $$;

-- Give existing collectors any newly introduced lifetime achievements once.
do $$ declare r record; begin
 for r in select distinct user_id from public.collector_card_rewards loop
  perform public.collector_grant_bonuses(r.user_id);
 end loop;
end $$;

revoke all on function public.collector_daily_catalog(),public.collector_daily_plan(date),
 public.collector_achievement_catalog(),public.collector_event_metrics(uuid,timestamptz,timestamptz),
 public.collector_grant_bonuses(uuid),public.collector_bonus_on_event(),
 public.collector_contest_scores(timestamptz,timestamptz),public.collector_settle_contests(),
 public.collector_game_state_base(),public.collector_public_progress_base(uuid),
 public.collector_game_leaderboard_base(text,text,text,text) from public,anon,authenticated;
revoke all on function public.collector_game_state(),public.collector_public_progress(uuid),
 public.collector_game_leaderboard(text,text,text,text),public.collector_contest_board(text) from public,anon;
grant execute on function public.collector_game_state(),public.collector_public_progress(uuid),
 public.collector_game_leaderboard(text,text,text,text),public.collector_contest_board(text) to authenticated;
