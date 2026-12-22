\ir ../supabase/migrations/031_xp_ceremonies.sql
insert into public.profiles(id,username) values('00000000-0000-0000-0000-000000000096','CeremonyTester');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000096',true);
insert into public.collector_activity_days(user_id,day,seconds,xp)
 values('00000000-0000-0000-0000-000000000096',(now() at time zone 'UTC')::date,3600,0);
do $$
declare u uuid:='00000000-0000-0000-0000-000000000096'; s jsonb; k text; n integer;
begin
 if (select count(*) from public.collector_xp_goal_unlocks where user_id=u and period_kind='day')<>4 then raise exception 'Daily time goals missing';end if;
 if (select count(*) from public.collector_xp_goal_unlocks where user_id=u and period_kind='week')<>1 then raise exception 'Weekly time goals missing';end if;
 if (select count(*) from public.collector_xp_goal_unlocks where user_id=u and period_kind='lifetime')<>1 then raise exception 'Lifetime time goal missing';end if;
 if public.collector_grant_xp_goals(u)<>0 then raise exception 'Duplicate goal award';end if;
 s:=public.collector_xp_goal_status();
 if jsonb_array_length(s->'periods')<>4 or jsonb_array_length(s->'pending')<>6 then raise exception 'Goal status incorrect';end if;
 k:=s->'pending'->0->>'goal_key';
 n:=public.collector_ack_xp_goals(array[k]);
 if n<>1 or public.collector_ack_xp_goals(array[k])<>0 then raise exception 'Acknowledgement not idempotent';end if;
 if jsonb_array_length(public.collector_xp_period_summary(u))<>4 then raise exception 'Period summary missing';end if;
 update public.collector_activity_days set seconds=7200 where user_id=u;
 if not exists(select 1 from public.collector_xp_goal_unlocks where user_id=u and code='tm120') then raise exception 'Monthly time goal missing';end if;
end $$;
