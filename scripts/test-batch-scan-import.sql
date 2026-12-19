\ir ../supabase/migrations/026_batch_scan_import.sql
do $$
declare
 u uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='20000000-0000-0000-0000-000000000001';
 req uuid:='40000000-0000-0000-0000-000000000001';
 before_count integer; after_count integer; result jsonb;
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 insert into public.card_ownership(user_id,card_id,quantity,possession) values(u,c,1,'Collection')
 on conflict(user_id,card_id) do update set possession='Collection';
 select quantity into before_count from public.card_ownership where user_id=u and card_id=c;
 result:=public.add_scanned_card_copy(c,req,2);
 select quantity into after_count from public.card_ownership where user_id=u and card_id=c;
 if not (result->>'saved')::boolean or after_count<>before_count+2 then raise exception 'Scan did not increment copies';end if;
 result:=public.add_scanned_card_copy(c,req,2);
 if not (result->>'replayed')::boolean or (select quantity from public.card_ownership where user_id=u and card_id=c)<>after_count then
  raise exception 'Scan retry duplicated copies';end if;
 begin
  perform public.add_scanned_card_copy(c,req,3);
  raise exception 'Expected request conflict';
 exception when raise_exception then if sqlerrm<>'Scan request already used for a different card or quantity' then raise;end if;end;
 perform set_config('request.jwt.claim.sub','',true);
 begin
  perform public.add_scanned_card_copy(c,req,1);
  raise exception 'Anonymous scan accepted';
 exception when insufficient_privilege then null;end;
 if has_function_privilege('anon','public.add_scanned_card_copy(uuid,uuid,integer)','EXECUTE') then raise exception 'Anonymous execute granted';end if;
end $$;
