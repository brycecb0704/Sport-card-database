-- Run after 030. Goal progress uses card and copy XP, excluding all bonuses.
create table if not exists public.collector_xp_goal_unlocks (
 user_id uuid not null references public.profiles(id) on delete cascade,
 goal_key text not null, period_kind text not null, starts_on date not null,
 code text not null, xp integer not null check(xp>0),
 earned_at timestamptz not null default now(), acknowledged_at timestamptz,
 primary key(user_id,goal_key)
);
alter table public.collector_xp_goal_unlocks enable row level security;
revoke all on public.collector_xp_goal_unlocks from public,anon,authenticated;

create or replace function public.collector_xp_goal_catalog()
returns table(period_kind text,code text,title text,target bigint,xp integer,ceremony text)
language sql immutable set search_path=public as $$
 select v.period_kind,v.code,v.title,v.target::bigint,v.xp,v.ceremony from (values
 ('day','d20','Daily Spark',20,5,'Daily Spark Medal'),
 ('day','d50','Daily Pace',50,10,'Daily Pace Medal'),
 ('day','d100','Daily Momentum',100,20,'Daily Momentum Medal'),
 ('day','d250','Daily Standout',250,40,'Daily Standout Medal'),
 ('day','d500','Daily Elite',500,75,'Daily Elite Medal'),
 ('week','w100','Weekly Starter',100,10,'Weekly Starter Medal'),
 ('week','w250','Weekly Builder',250,20,'Weekly Builder Medal'),
 ('week','w500','Weekly Contender',500,40,'Weekly Contender Medal'),
 ('week','w1000','Weekly Champion',1000,75,'Weekly Champion Medal'),
 ('week','w2500','Weekly Legend',2500,150,'Weekly Legend Medal'),
 ('month','m300','Monthly Starter',300,20,'Monthly Starter Medal'),
 ('month','m750','Monthly Builder',750,40,'Monthly Builder Medal'),
 ('month','m1500','Monthly Contender',1500,75,'Monthly Contender Medal'),
 ('month','m3000','Monthly Champion',3000,150,'Monthly Champion Medal'),
 ('month','m7500','Monthly Legend',7500,300,'Monthly Legend Medal'),
 ('lifetime','l100','Collector Initiate',100,15,'Initiate Ribbon'),
 ('lifetime','l500','Collector Apprentice',500,30,'Apprentice Ribbon'),
 ('lifetime','l1000','Collector Veteran',1000,50,'Veteran Medal'),
 ('lifetime','l2500','Collector Specialist',2500,100,'Specialist Medal'),
 ('lifetime','l5000','Collector All-Star',5000,200,'All-Star Medal'),
 ('lifetime','l10000','Collector Laureate',10000,400,'Laureate Medal'),
 ('lifetime','l25000','Collector Hall of Fame',25000,750,'Hall of Fame Award'),
 ('lifetime','l50000','Collector Legend',50000,1500,'Legend Award'),
 ('lifetime','l100000','Collector Icon',100000,3000,'Icon Award'),
 ('day','td5','First Inning',300,5,'First Inning Ribbon'),
 ('day','td15','Daily Practice',900,10,'Practice Medal'),
 ('day','td30','Half Hour Hustle',1800,20,'Hustle Medal'),
 ('day','td60','Full Session',3600,40,'Full Session Medal'),
 ('week','tw30','Weekly Warmup',1800,10,'Warmup Ribbon'),
 ('week','tw90','Weekly Regular',5400,20,'Regular Medal'),
 ('week','tw180','Weekly Grind',10800,40,'Grind Medal'),
 ('week','tw360','Weekly Iron Collector',21600,75,'Iron Collector Medal'),
 ('month','tm120','Monthly Rookie',7200,20,'Rookie Ribbon'),
 ('month','tm360','Monthly Regular',21600,40,'Regular Medal'),
 ('month','tm720','Monthly Veteran',43200,75,'Veteran Medal'),
 ('month','tm1440','Monthly Iron Collector',86400,150,'Iron Collector Medal'),
 ('lifetime','tl60','First Hour',3600,15,'First Hour Ribbon'),
 ('lifetime','tl300','Five Hours',18000,30,'Practice Ribbon'),
 ('lifetime','tl1200','Twenty Hours',72000,50,'Dedicated Collector Medal'),
 ('lifetime','tl3000','Fifty Hours',180000,100,'Veteran Collector Medal'),
 ('lifetime','tl6000','Hundred Hours',360000,200,'Lifetime Dedication Award')
 ) v(period_kind,code,title,target,xp,ceremony);
$$;
create or replace function public.collector_xp_periods()
returns table(period_kind text,starts_on date,ends_on date,ord integer)
language sql stable set search_path=public as $$
 with d as (select (now() at time zone 'UTC')::date today)
 select 'day',today,today+1,1 from d union all
 select 'week',date_trunc('week',today::timestamp)::date,date_trunc('week',today::timestamp)::date+7,2 from d union all
 select 'month',date_trunc('month',today::timestamp)::date,(date_trunc('month',today::timestamp)+interval '1 month')::date,3 from d union all
 select 'lifetime',date '1970-01-01',null::date,4;
$$;
create or replace function public.collector_xp_qualifying(p_user uuid,p_start date)
returns bigint language sql stable security definer set search_path=public as $$
 with cutoff as (select p_start::timestamp at time zone 'UTC' t)
 select coalesce(sum(points),0)::bigint from (
  select r.xp::bigint points from public.collector_card_rewards r,cutoff c
   where r.user_id=p_user and r.earned_at>=c.t
  union all
  select e.copies::bigint*r.xp from public.collector_copy_rewards e
   join public.collector_card_rewards r using(user_id,card_id),cutoff c
   where e.user_id=p_user and e.earned_at>=c.t
 ) x;
$$;
create or replace function public.collector_xp_period_total(p_user uuid,p_start date)
returns bigint language sql stable security definer set search_path=public as $$
 with cutoff as (select p_start::timestamp at time zone 'UTC' t),
 ordered as (
  select r.xp,r.earned_at,row_number() over(order by r.earned_at,r.card_id) n
  from public.collector_card_rewards r where r.user_id=p_user
 ), events as (
  select xp::bigint points,earned_at from ordered union all
  select public.collector_milestone_xp(n)-public.collector_milestone_xp(n-1),earned_at from ordered union all
  select e.copies::bigint*r.xp,e.earned_at from public.collector_copy_rewards e
   join public.collector_card_rewards r using(user_id,card_id) where e.user_id=p_user union all
  select w.xp::bigint,w.earned_at from public.collector_weekly_rewards(p_user) w union all
  select b.xp::bigint,b.earned_at from public.collector_bonus_awards b where b.user_id=p_user union all
  select a.xp::bigint,a.earned_at from public.collector_contest_awards a where a.user_id=p_user
 )
 select coalesce(sum(e.points),0)::bigint from events e,cutoff c where e.earned_at>=c.t;
$$;

create or replace function public.collector_xp_active_seconds(p_user uuid,p_start date)
returns bigint language sql stable security definer set search_path=public as $$
 select coalesce(sum(seconds),0)::bigint from public.collector_activity_days
 where user_id=p_user and day>=p_start;
$$;

create or replace function public.collector_grant_xp_goals(p_user uuid)
returns bigint language plpgsql security definer set search_path=public as $$
declare p record; g record; score bigint; active_seconds bigint; k text; awarded bigint:=0;
begin
 if p_user is null then return 0;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,310031));
 for p in select * from public.collector_xp_periods() order by ord loop
  score:=public.collector_xp_qualifying(p_user,p.starts_on);
  active_seconds:=public.collector_xp_active_seconds(p_user,p.starts_on);
  for g in select * from public.collector_xp_goal_catalog() c
    where c.period_kind=p.period_kind and c.target<=case when c.code like 't%' then active_seconds else score end order by c.target loop
   k:=p.period_kind||':'||p.starts_on::text||':'||g.code;
   insert into public.collector_xp_goal_unlocks(user_id,goal_key,period_kind,starts_on,code,xp)
    values(p_user,k,p.period_kind,p.starts_on,g.code,g.xp) on conflict do nothing;
   if found then
    insert into public.collector_bonus_awards(user_id,award_key,kind,xp)
     values(p_user,'xpgoal:'||k,'achievement',g.xp) on conflict do nothing;
    awarded:=awarded+g.xp;
   end if;
  end loop;
 end loop;
 return awarded;
end $$;
create or replace function public.collector_xp_goal_on_reward()
returns trigger language plpgsql security definer set search_path=public as $$
begin perform public.collector_grant_xp_goals(new.user_id);return new;end $$;
drop trigger if exists collector_xp_goal_card on public.collector_card_rewards;
create trigger collector_xp_goal_card after insert or update of xp on public.collector_card_rewards
 for each row execute function public.collector_xp_goal_on_reward();
drop trigger if exists collector_xp_goal_copy on public.collector_copy_rewards;
create trigger collector_xp_goal_copy after insert on public.collector_copy_rewards
 for each row execute function public.collector_xp_goal_on_reward();

-- Check activity goals only when a tracked-time threshold is crossed.
create or replace function public.collector_xp_goal_on_activity()
returns trigger language plpgsql security definer set search_path=public as $$
declare delta bigint; p record; seconds_now bigint;
begin
 if tg_op='INSERT' then delta:=new.seconds;else delta:=new.seconds-old.seconds;end if;
 if delta<=0 then return new;end if;
 for p in select * from public.collector_xp_periods() loop
  if new.day<p.starts_on or (p.ends_on is not null and new.day>=p.ends_on) then continue;end if;
  seconds_now:=public.collector_xp_active_seconds(new.user_id,p.starts_on);
  if exists(select 1 from public.collector_xp_goal_catalog() g where g.period_kind=p.period_kind
    and g.code like 't%' and g.target<=seconds_now and g.target>seconds_now-delta) then
   perform public.collector_grant_xp_goals(new.user_id);exit;
  end if;
 end loop;
 return new;
end $$;
drop trigger if exists collector_xp_goal_activity on public.collector_activity_days;
create trigger collector_xp_goal_activity after insert or update of seconds on public.collector_activity_days
 for each row execute function public.collector_xp_goal_on_activity();

create or replace function public.collector_xp_period_summary(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_user_id is null or not exists(select 1 from public.profiles where id=p_user_id) then
  raise exception 'Collector not found' using errcode='22023';end if;
 select jsonb_agg(jsonb_build_object('period',p.period_kind,'starts_on',p.starts_on,
   'ends_on',p.ends_on,'total_xp',public.collector_xp_period_total(p_user_id,p.starts_on))
   order by p.ord) into result from public.collector_xp_periods() p;
 return result;
end $$;
create or replace function public.collector_xp_goal_status()
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); newly bigint; periods jsonb; pending jsonb;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 -- Settle earned contests before reporting total XP.
 perform public.collector_settle_contests();
 newly:=public.collector_grant_xp_goals(u);
 select jsonb_agg(jsonb_build_object('period',p.period_kind,'starts_on',p.starts_on,'ends_on',p.ends_on,
  'total_xp',public.collector_xp_period_total(u,p.starts_on),
  'qualifying_xp',public.collector_xp_qualifying(u,p.starts_on),
  'active_seconds',public.collector_xp_active_seconds(u,p.starts_on),
  'goals',(select jsonb_agg(jsonb_build_object('code',g.code,'title',g.title,'target',g.target,
    'xp',g.xp,'ceremony',g.ceremony,'metric',case when g.code like 't%' then 'seconds' else 'card_xp' end,'key',p.period_kind||':'||p.starts_on::text||':'||g.code,
    'unlocked',exists(select 1 from public.collector_xp_goal_unlocks a where a.user_id=u
      and a.goal_key=p.period_kind||':'||p.starts_on::text||':'||g.code))
    order by g.target) from public.collector_xp_goal_catalog() g where g.period_kind=p.period_kind))
  order by p.ord) into periods from public.collector_xp_periods() p;
 select coalesce(jsonb_agg(to_jsonb(a) order by a.earned_at,a.goal_key),'[]'::jsonb) into pending
 from (select x.goal_key,x.period_kind,x.xp,x.earned_at,g.title,g.ceremony
   from public.collector_xp_goal_unlocks x join public.collector_xp_goal_catalog() g on g.code=x.code
   where x.user_id=u and x.acknowledged_at is null order by x.earned_at,x.goal_key limit 30) a;
 return jsonb_build_object('periods',periods,'pending',pending,'awarded_now',newly);
end $$;
create or replace function public.collector_ack_xp_goals(p_keys text[])
returns integer language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); n integer;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 update public.collector_xp_goal_unlocks set acknowledged_at=now()
  where user_id=u and goal_key=any(coalesce(p_keys,array[]::text[])) and acknowledged_at is null;
 get diagnostics n=row_count;return n;
end $$;
-- Backfill lifetime and current-period goals. Historical periods are not replayed.
do $$ declare r record;begin
 for r in select user_id from public.collector_card_rewards union select user_id from public.collector_activity_days loop
  perform public.collector_grant_xp_goals(r.user_id);
 end loop;
end $$;
revoke all on function public.collector_xp_goal_catalog(),public.collector_xp_periods(),
 public.collector_xp_qualifying(uuid,date),public.collector_xp_period_total(uuid,date),
 public.collector_xp_active_seconds(uuid,date),
 public.collector_grant_xp_goals(uuid),public.collector_xp_goal_on_reward(),public.collector_xp_goal_on_activity() from public,anon,authenticated;
revoke all on function public.collector_xp_period_summary(uuid),public.collector_xp_goal_status(),
 public.collector_ack_xp_goals(text[]) from public,anon;
grant execute on function public.collector_xp_period_summary(uuid),public.collector_xp_goal_status(),
 public.collector_ack_xp_goals(text[]) to authenticated;
