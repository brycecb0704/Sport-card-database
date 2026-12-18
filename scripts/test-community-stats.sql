-- Run after the collector game and duplicate XP fixtures.
\ir ../supabase/migrations/023_community_public_progress.sql
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001';
 b uuid:='00000000-0000-0000-0000-000000000002'; s jsonb; expected jsonb;
begin
 perform set_config('request.jwt.claim.sub',a::text,true);
 expected:=public.collector_game_state();
 s:=public.collector_public_progress(a);
 if s->>'xp' is distinct from expected->>'xp' or
    s->>'copy_xp' is distinct from expected->>'copy_xp' or
    s->>'weekly_bonus' is distinct from expected->>'weekly_bonus' or
    s->>'rewarded_unique' is distinct from expected->>'earned_count' then
  raise exception 'Public progress differs from game state: % / %',s,expected;
 end if;
 s:=public.collector_public_progress(b);
 if s ?| array['notes','purchase_price','recent','email','user_id'] then
  raise exception 'Private data exposed in public progress';
 end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 expected:=public.collector_game_state();
 if s->>'xp' is distinct from expected->>'xp' then raise exception 'Other collector XP mismatch';end if;
 perform set_config('request.jwt.claim.sub','',true);
 begin
  perform public.collector_public_progress(a);
  raise exception 'Anonymous access accepted';
 exception when insufficient_privilege then null;
 end;
 if has_function_privilege('anon','public.collector_public_progress(uuid)','EXECUTE') or
    not has_function_privilege('authenticated','public.collector_public_progress(uuid)','EXECUTE') then
  raise exception 'Incorrect public progress grants';
 end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
end $$;
