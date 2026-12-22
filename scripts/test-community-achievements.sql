\ir ../supabase/migrations/029_community_achievements.sql
do $$
declare a uuid:='00000000-0000-0000-0000-000000000091';
 b uuid:='00000000-0000-0000-0000-000000000092';
 c uuid:='20000000-0000-0000-0000-000000000001';
 first_visit jsonb; repeat_visit jsonb; st jsonb; before_xp bigint;
begin
 insert into public.profiles(id,username,display_name,bio) values
  (a,'Community A','Community A','A baseball collector'),(b,'Community B','Community B','A baseball collector');
 insert into public.card_ownership(user_id,card_id,quantity,possession) values
  (a,c,1,'Collection'),(b,c,1,'Collection');
 perform set_config('request.jwt.claim.sub',a::text,true);
 select coalesce(sum(xp),0) into before_xp from public.collector_bonus_awards where user_id=a and award_key like 'community:%';
 if (select count(distinct code) from public.collector_community_achievement_catalog())<>64 then
  raise exception 'Duplicate community achievement codes';end if;
 if (public.collector_community_metrics(a)->>'shared_collectors')::bigint<1 or
    (public.collector_community_metrics(a)->>'community_copies')::bigint<2 then
  raise exception 'Community ownership metrics missing';end if;
 first_visit:=public.collector_record_community_visit(b);
 repeat_visit:=public.collector_record_community_visit(b);
 if (first_visit->>'xp')::bigint<=0 or (repeat_visit->>'xp')::bigint<>0 then raise exception 'Visit reward not idempotent';end if;
 if (public.collector_record_community_visit(a)->>'xp')::bigint<>0 then raise exception 'Self visit rewarded';end if;
 st:=public.collector_game_state();
 if jsonb_array_length(st->'community_achievements')<>64 then raise exception 'Community achievements missing';end if;
 if not exists(select 1 from jsonb_array_elements(st->'community_achievements') x
   where x->>'code'='shared1' and (x->>'completed')::boolean) then raise exception 'Shared card achievement missing';end if;
 if not exists(select 1 from jsonb_array_elements(st->'community_achievements') x
   where x->>'code'='profile' and (x->>'completed')::boolean) then raise exception 'Profile achievement missing';end if;
 if (st->>'community_achievement_xp')::bigint<=before_xp then raise exception 'Community XP not included';end if;
 if has_table_privilege('authenticated','public.collector_community_visits','INSERT') or
  has_function_privilege('authenticated','public.collector_grant_community(uuid)','EXECUTE') then
  raise exception 'Client can write community rewards directly';end if;
end $$;
