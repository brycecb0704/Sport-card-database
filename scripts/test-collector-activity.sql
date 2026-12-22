\ir ../supabase/migrations/030_collector_activity.sql
do $$
declare u uuid:='00000000-0000-0000-0000-000000000095';
 d date:=(clock_timestamp() at time zone 'UTC')::date; result jsonb;
begin
 insert into public.profiles(id,username,display_name) values(u,'Activity Fixture','Activity Fixture');
 perform set_config('request.jwt.claim.sub',u::text,true);
 result:=public.collector_activity_tick(true);
 if (result->>'xp')::int<>0 then raise exception 'Resume awarded XP';end if;
 insert into public.collector_activity_days(user_id,day,seconds,xp) values(u,d,590,0);
 update public.collector_activity_clock set last_seen_at=clock_timestamp()-interval '30 seconds' where user_id=u;
 result:=public.collector_activity_tick(false);
 if (result->>'xp')::int<>5 then raise exception 'Ten-minute reward missing: %',result;end if;
 if (public.collector_activity_tick(false)->>'xp')::int<>0 then raise exception 'Rapid tick rewarded';end if;
 update public.collector_activity_days set seconds=3590,xp=25 where user_id=u and day=d;
 update public.collector_activity_clock set last_seen_at=clock_timestamp()-interval '30 seconds' where user_id=u;
 if (public.collector_activity_tick(false)->>'xp')::int<>5 then raise exception 'Final daily reward missing';end if;
 update public.collector_activity_clock set last_seen_at=clock_timestamp()-interval '30 seconds' where user_id=u;
 if (public.collector_activity_tick(false)->>'xp')::int<>0 then raise exception 'Daily XP cap exceeded';end if;
 update public.collector_activity_clock set last_seen_at=clock_timestamp()-interval '10 minutes' where user_id=u;
 if (public.collector_activity_tick(false)->>'xp')::int<>0 then raise exception 'Idle gap rewarded';end if;
 result:=public.collector_activity_summary(u);
 if (result->>'today_xp')::int<>30 or (result->>'today_seconds')::int<3600 then raise exception 'Activity summary incorrect';end if;
 if has_table_privilege('authenticated','public.collector_activity_days','UPDATE') then raise exception 'Client can edit time';end if;
end $$;

-- The server stops crediting at the five-minute input deadline.
do $$
declare u uuid:='00000000-0000-0000-0000-000000000094';
 d date:=(clock_timestamp() at time zone 'UTC')::date; before_seconds integer; after_seconds integer;
begin
 insert into public.profiles(id,username,display_name) values(u,'Idle Fixture','Idle Fixture');
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform public.collector_activity_track(true,0);
 update public.collector_activity_clock set last_seen_at=clock_timestamp()-interval '20 seconds',
  last_interaction_at=clock_timestamp()-interval '6 minutes' where user_id=u;
 select coalesce(sum(seconds),0) into before_seconds from public.collector_activity_days where user_id=u;
 perform public.collector_activity_track(false,360);
 select coalesce(sum(seconds),0) into after_seconds from public.collector_activity_days where user_id=u;
 if after_seconds<>before_seconds then raise exception 'Idle time credited after deadline';end if;
 update public.collector_activity_clock set last_seen_at=clock_timestamp()-interval '20 seconds',
  last_interaction_at=clock_timestamp()-interval '310 seconds' where user_id=u;
 perform public.collector_activity_track(false,310);
 select coalesce(sum(seconds),0) into after_seconds from public.collector_activity_days where user_id=u;
 if after_seconds-before_seconds not between 9 and 11 then raise exception 'Idle deadline not clamped: %',after_seconds-before_seconds;end if;
 perform public.collector_activity_track(true,0);
 if not exists(select 1 from public.collector_activity_clock where user_id=u and last_interaction_at>clock_timestamp()-interval '5 seconds') then raise exception 'Resume failed';end if;
end $$;
