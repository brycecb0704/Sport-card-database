\ir ../supabase/migrations/032_activity_leaderboard.sql
do $$
declare a uuid:='00000000-0000-0000-0000-000000000091';
 b uuid:='00000000-0000-0000-0000-000000000092';
 d date:=(now() at time zone 'UTC')::date; result jsonb; score bigint;
begin
 insert into public.profiles(id,username) values(a,'TimeBoardA'),(b,'TimeBoardB');
 insert into public.collector_activity_days(user_id,day,seconds) values
 (a,d,3600),(a,d-40,7200),(b,d,1800);
 perform set_config('request.jwt.claim.sub',a::text,true);
 result:=public.collector_activity_time_board('day');
 select (r->>'score')::bigint into score from jsonb_array_elements(result->'rows') r where r->>'user_id'=a::text;
 if score is distinct from 3600 or result->>'ends_at' is null then raise exception 'Daily time board incorrect: %',result;end if;
 result:=public.collector_activity_time_board('lifetime');
 select (r->>'score')::bigint into score from jsonb_array_elements(result->'rows') r where r->>'user_id'=a::text;
 if score is distinct from 10800 or result->>'ends_at' is not null then raise exception 'Lifetime time board incorrect';end if;
 if public.collector_activity_time_board('week')->>'ends_at' is null or public.collector_activity_time_board('month')->>'ends_at' is null then raise exception 'Reset missing';end if;
 begin
  perform public.collector_activity_time_board('invalid');
  raise exception 'Invalid period accepted';
 exception when invalid_parameter_value then null;end;
end $$;
