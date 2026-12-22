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
