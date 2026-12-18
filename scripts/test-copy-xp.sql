-- Run inside the isolated collector database fixture, after migrations 010 and 014.
\ir ../supabase/migrations/020_duplicate_copy_xp.sql
do $$
declare u uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='20000000-0000-0000-0000-000000000001';
 q integer; rate integer; before_xp bigint; before_board bigint; b jsonb; score bigint;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 select quantity into q from public.card_ownership where user_id=u and card_id=c;
 select xp into rate from public.collector_card_rewards where user_id=u and card_id=c;
 if q is null or rate is null then raise exception 'Copy test fixture missing';end if;
 before_xp:=(public.collector_game_state()->>'xp')::bigint;
 b:=public.collector_game_leaderboard('xp','','week');
 select (value->>'score')::bigint into before_board from jsonb_array_elements(b) where value->>'is_me'='true';
 update public.card_ownership set quantity=q+2 where user_id=u and card_id=c;
 if (public.collector_game_state()->>'xp')::bigint<>before_xp+2*rate then raise exception 'Additional copies did not earn XP';end if;
 b:=public.collector_game_leaderboard('xp','','week');
 select (value->>'score')::bigint into score from jsonb_array_elements(b) where value->>'is_me'='true';
 if score<>before_board+2*rate then raise exception 'Weekly leaderboard copy XP mismatch';end if;
 delete from public.card_ownership where user_id=u and card_id=c;
 insert into public.card_ownership(user_id,card_id,quantity,possession) values(u,c,q+2,'Collection');
 if (public.collector_game_state()->>'xp')::bigint<>before_xp+2*rate then raise exception 'Re-add farmed XP';end if;
 update public.card_ownership set quantity=q+3 where user_id=u and card_id=c;
 if (public.collector_game_state()->>'xp')::bigint<>before_xp+3*rate then raise exception 'New high water mark did not earn XP';end if;
 update public.cards set game_catalog_blocked=true where id=c;
 if exists(select 1 from public.collector_card_rewards where user_id=u and card_id=c) then raise exception 'Blocked base reward retained';end if;
 update public.cards set game_catalog_blocked=false where id=c;
 if (public.collector_game_state()->>'xp')::bigint<>before_xp+3*rate then raise exception 'Reapproval duplicated or lost copy XP';end if;
 if has_table_privilege('authenticated','public.collector_copy_rewards','INSERT') or
    has_function_privilege('authenticated','public.collector_sync_copy_reward(uuid,uuid,integer)','EXECUTE') then
  raise exception 'Client can award copy XP';
 end if;
end $$;
