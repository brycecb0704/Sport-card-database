-- Run inside test-collector-game.sql's isolated transaction.
\ir ../supabase/migrations/023_community_public_progress.sql
\ir ../supabase/migrations/028_collector_challenges.sql
do $$
declare
 a uuid:='00000000-0000-0000-0000-000000000081';
 b uuid:='00000000-0000-0000-0000-000000000082';
 c uuid:='20000000-0000-0000-0000-000000000001';
 d date:=(now() at time zone 'UTC')::date;
 st jsonb; board jsonb; before_n bigint; old_time timestamptz;
begin
 if (select count(distinct code) from public.collector_daily_plan(d))<>3 then raise exception 'Daily challenges must be distinct';end if;
 if (select array_agg(code) from public.collector_daily_plan(d))=(select array_agg(code) from public.collector_daily_plan(d+1)) then raise exception 'Daily challenges did not rotate';end if;
 insert into public.profiles(id,username,display_name) values(a,'Challenge A','Challenge A'),(b,'Challenge B','Challenge B');
 update public.collector_game_launch set launched_at=now()-interval '75 days';
 old_time:=now()-interval '40 days';
 insert into public.collector_card_rewards(user_id,card_id,xp,earned_at) values(a,c,120,old_time),(b,c,10,old_time);
 perform public.collector_settle_contests();
 if (select count(*) from public.collector_contest_awards where user_id=a) < 3 then raise exception 'Missing period trophies';end if;
 if exists(select 1 from public.collector_contest_awards where user_id=b) then raise exception 'Lower scorer won trophy';end if;
 select count(*) into before_n from public.collector_contest_awards;
 perform public.collector_settle_contests();
 if (select count(*) from public.collector_contest_awards)<>before_n then raise exception 'Trophies duplicated';end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 st:=public.collector_game_state();
 if (st->>'stars')::bigint<9 or jsonb_array_length(st->'daily_challenges')<>3 or jsonb_array_length(st->'achievements')<12 then raise exception 'Missing challenge data: %',st;end if;
 board:=public.collector_contest_board('day');
 if jsonb_typeof(board->'rows')<>'array' then raise exception 'Invalid contest board';end if;
 if (public.collector_public_progress(a)->>'stars')::bigint<>(st->>'stars')::bigint then raise exception 'Public stars mismatch';end if;
 perform public.collector_grant_bonuses(a);
 select count(*) into before_n from public.collector_bonus_awards where user_id=a;
 perform public.collector_grant_bonuses(a);
 if (select count(*) from public.collector_bonus_awards where user_id=a)<>before_n then raise exception 'Bonus duplicated';end if;
 if has_table_privilege('authenticated','public.collector_bonus_awards','INSERT') or
    has_function_privilege('authenticated','public.collector_grant_bonuses(uuid)','EXECUTE') then raise exception 'Client can grant bonuses';end if;
end $$;
