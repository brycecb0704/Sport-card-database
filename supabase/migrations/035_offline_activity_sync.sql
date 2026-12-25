-- Idempotent replay for visible active time collected while the device was offline.
-- Run after 030_collector_activity.sql. Only authenticated users can credit their own activity.
create table if not exists public.collector_activity_offline_receipts (
 user_id uuid not null references public.profiles(id) on delete cascade,
 request_id uuid not null,
 day date not null,
 seconds integer not null check(seconds between 1 and 86400),
 created_at timestamptz not null default now(),
 primary key(user_id,request_id)
);
alter table public.collector_activity_offline_receipts enable row level security;
revoke all on public.collector_activity_offline_receipts from public,anon,authenticated;

create or replace function public.collector_activity_sync_offline(
 p_day date,p_seconds integer,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
 u uuid:=auth.uid();
 today_utc date:=(clock_timestamp() at time zone 'UTC')::date;
 already public.collector_activity_offline_receipts%rowtype;
 total integer:=0; old_level integer:=0; new_level integer:=0; awarded integer:=0;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_request_id is null or p_day is null or p_seconds is null or p_seconds not between 1 and 86400 then
  raise exception 'Invalid offline activity batch' using errcode='22023';
 end if;
 if p_day>today_utc or p_day<today_utc-30 then
  raise exception 'Offline activity day is outside the sync window' using errcode='22023';
 end if;
 insert into public.collector_activity_offline_receipts(user_id,request_id,day,seconds)
 values(u,p_request_id,p_day,p_seconds) on conflict(user_id,request_id) do nothing;
 if not found then
  select * into already from public.collector_activity_offline_receipts
   where user_id=u and request_id=p_request_id;
  if already.day<>p_day or already.seconds<>p_seconds then
   raise exception 'Offline activity request ID was reused' using errcode='22023';
  end if;
  select coalesce(seconds,0) into total from public.collector_activity_days where user_id=u and day=p_day;
  return jsonb_build_object('synced',true,'replayed',true,'seconds',total,'xp',0);
 end if;
 insert into public.collector_activity_days(user_id,day,seconds,xp)
 values(u,p_day,0,0) on conflict(user_id,day) do nothing;
 select seconds into total from public.collector_activity_days
  where user_id=u and day=p_day for update;
 old_level:=least(6,total/600);
 total:=total+p_seconds;
 new_level:=least(6,total/600);
 if new_level>old_level then
  insert into public.collector_bonus_awards(user_id,award_key,kind,xp)
  select u,'activity:'||p_day::text||':'||n::text,'activity',5
  from generate_series(old_level+1,new_level) n on conflict do nothing;
  get diagnostics awarded=row_count;
  awarded:=awarded*5;
 end if;
 update public.collector_activity_days
  set seconds=total,xp=least(30,xp+awarded)
  where user_id=u and day=p_day;
 return jsonb_build_object('synced',true,'replayed',false,'seconds',total,'xp',awarded);
end $$;
revoke all on function public.collector_activity_sync_offline(date,integer,uuid) from public,anon;
grant execute on function public.collector_activity_sync_offline(date,integer,uuid) to authenticated;
