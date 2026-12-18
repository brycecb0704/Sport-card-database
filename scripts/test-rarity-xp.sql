\ir ../supabase/migrations/022_catalog_rarity_xp.sql
do $$
declare c public.cards;
begin
 c:=jsonb_populate_record(null::public.cards,jsonb_build_object(
  'name','Test Player','year_made',2024,'card_number','ASGC-39','card_brand','Topps',
  'card_series','Chrome','sport_id','10000000-0000-0000-0000-000000000001',
  'card_set_id','30000000-0000-0000-0000-000000000001','verified',false,
  'game_catalog_trusted',false,'game_catalog_blocked',false,'numbered',true,
  'insert_card',true,'print_run',50));
 if public.collector_card_xp(c)<>50 then raise exception 'Numbered insert /50 should earn 50 XP';end if;
 c.print_run:=500;
 if public.collector_card_xp(c)<>25 then raise exception 'Numbered /500 should earn 25 XP';end if;
 c.game_catalog_blocked:=true;
 if public.collector_card_xp(c)<>0 then raise exception 'Blocked card earned XP';end if;
end $$;
