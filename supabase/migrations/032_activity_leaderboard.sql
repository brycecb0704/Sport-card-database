-- Run after 030 (and 031 if using XP ceremonies). Safe to rerun.
-- Only aggregate tracked time is exposed to signed-in collectors.
create or replace function public.collector_activity_time_board(p_period text default 'day')
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 u uuid:=auth.uid();
 t timestamptz:=clock_timestamp();
 today date:=(t at time zone 'UTC')::date;
 lo date;
 hi timestamptz;
 rows jsonb;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_period is null or p_period not in ('day','week','month','lifetime') then
  raise exception 'Invalid activity period' using errcode='22023';
 end if;
 lo:=case p_period when 'day' then today
  when 'week' then date_trunc('week',today::timestamp)::date
  when 'month' then date_trunc('month',today::timestamp)::date
  else date '1970-01-01' end;
 hi:=case p_period when 'day' then (lo+1)::timestamp at time zone 'UTC'
  when 'week' then (lo+7)::timestamp at time zone 'UTC'
  when 'month' then (lo::timestamp+interval '1 month') at time zone 'UTC'
  else null end;
 with scores as (
  select d.user_id,sum(d.seconds)::bigint score
  from public.collector_activity_days d
  where d.day>=lo and d.day<=today
  group by d.user_id having sum(d.seconds)>0
 ), ranked as (
  select s.*,dense_rank() over(order by score desc) rnk from scores s
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'user_id',r.user_id,'label',coalesce(nullif(p.display_name,''),p.username,'Collector'),
  'score',r.score,'rank',r.rnk,'is_me',r.user_id=u
 ) order by r.rnk,p.username,r.user_id),'[]'::jsonb)
 into rows from ranked r join public.profiles p on p.id=r.user_id
 where r.rnk<=10 or r.user_id=u;
 return jsonb_build_object('period',p_period,'starts_on',lo,'ends_at',hi,'server_now',t,'rows',rows);
end $$;
revoke all on function public.collector_activity_time_board(text) from public,anon;
grant execute on function public.collector_activity_time_board(text) to authenticated;
