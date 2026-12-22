-- Run after 029. Active-use rewards use server time and reset at midnight UTC.
alter table public.collector_bonus_awards drop constraint if exists collector_bonus_awards_kind_check;
alter table public.collector_bonus_awards add constraint collector_bonus_awards_kind_check
 check(kind in ('daily','achievement','activity'));
create table if not exists public.collector_activity_clock (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 last_seen_at timestamptz not null
);
create table if not exists public.collector_activity_days (
 user_id uuid not null references public.profiles(id) on delete cascade,
 day date not null, seconds integer not null default 0 check(seconds>=0),
 xp integer not null default 0 check(xp between 0 and 30),
 primary key(user_id,day)
);
alter table public.collector_activity_clock enable row level security;
alter table public.collector_activity_days enable row level security;
revoke all on public.collector_activity_clock,public.collector_activity_days from public,anon,authenticated;

create or replace function public.collector_activity_tick(p_resume boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); t timestamptz:=clock_timestamp(); previous timestamptz;
 d date:=(t at time zone 'UTC')::date; elapsed integer; total integer; old_level integer;
 new_level integer; awarded integer:=0;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 insert into public.collector_activity_clock(user_id,last_seen_at) values(u,t) on conflict do nothing;
 if found then return jsonb_build_object('xp',0);end if;
 select last_seen_at into previous from public.collector_activity_clock where user_id=u for update;
 if p_resume then
  update public.collector_activity_clock set last_seen_at=t where user_id=u;
  return jsonb_build_object('xp',0);
 end if;
 elapsed:=floor(extract(epoch from (t-previous)))::integer;
 -- Ignore rapid calls and gaps caused by sleep, background tabs or disconnection.
 if elapsed<10 then return jsonb_build_object('xp',0);end if;
 update public.collector_activity_clock set last_seen_at=t where user_id=u;
 if elapsed>65 then return jsonb_build_object('xp',0);end if;
 elapsed:=least(elapsed,35);
 insert into public.collector_activity_days(user_id,day) values(u,d) on conflict do nothing;
 select seconds into total from public.collector_activity_days where user_id=u and day=d for update;
 old_level:=least(6,total/600);
 total:=total+elapsed;
 new_level:=least(6,total/600);
 if new_level>old_level then
  insert into public.collector_bonus_awards(user_id,award_key,kind,xp)
  select u,'activity:'||d::text||':'||n::text,'activity',5
  from generate_series(old_level+1,new_level) n on conflict do nothing;
  get diagnostics awarded=row_count;
  awarded:=awarded*5;
 end if;
 update public.collector_activity_days set seconds=total,xp=least(30,xp+awarded) where user_id=u and day=d;
 return jsonb_build_object('xp',awarded,'today_seconds',total);
end $$;

-- Only aggregate time is returned. Heartbeat timestamps stay private.
create or replace function public.collector_activity_summary(p_user_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare d date:=(now() at time zone 'UTC')::date; result jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_user_id is not null and not exists(select 1 from public.profiles where id=p_user_id) then
  raise exception 'Collector not found' using errcode='22023';end if;
 select jsonb_build_object(
  'today_seconds',coalesce(sum(seconds) filter(where day=d),0),
  'week_seconds',coalesce(sum(seconds) filter(where day>=date_trunc('week',d::timestamp)::date),0),
  'month_seconds',coalesce(sum(seconds) filter(where day>=date_trunc('month',d::timestamp)::date),0),
  'total_seconds',coalesce(sum(seconds),0),
  'today_xp',coalesce(sum(xp) filter(where day=d),0),'total_xp',coalesce(sum(xp),0),
  'active_collectors_today',count(distinct user_id) filter(where day=d and seconds>0))
 into result from public.collector_activity_days where p_user_id is null or user_id=p_user_id;
 return result;
end $$;
revoke all on function public.collector_activity_tick(boolean),public.collector_activity_summary(uuid) from public,anon;
grant execute on function public.collector_activity_tick(boolean),public.collector_activity_summary(uuid) to authenticated;
