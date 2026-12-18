-- Test the shared price RPC with isolated Admin Mode identities.
create table public.card_prices(
 id uuid primary key default gen_random_uuid(),card_id uuid references public.cards(id),
 source text not null,estimated_value numeric(12,2),price_note text,fetched_at timestamptz default now(),
 unique(card_id,source)
);
\ir ../supabase/migrations/021_admin_shared_price.sql
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.session_id','10000000-0000-0000-0000-000000000001',true);
set local role authenticated;
do $$ declare result jsonb;begin
 perform public.set_collector_admin_mode(true);
 result:=public.admin_set_card_price('20000000-0000-0000-0000-000000000001',42.50);
 if result->>'source'<>'admin_manual' or (result->>'estimated_value')::numeric<>42.50 then raise exception 'Manual price not saved';end if;
 result:=public.admin_set_card_price('20000000-0000-0000-0000-000000000001',55);
 if (result->>'estimated_value')::numeric<>55 then raise exception 'Manual price not updated';end if;
 begin
  perform public.admin_set_card_price('20000000-0000-0000-0000-000000000001',-1);
  raise exception 'Invalid price accepted';
 exception when invalid_parameter_value then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin
  perform public.admin_set_card_price('20000000-0000-0000-0000-000000000001',1);
  raise exception 'Collector changed shared price';
 exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$ begin
 perform public.set_collector_admin_mode(false);
 begin
  perform public.admin_set_card_price('20000000-0000-0000-0000-000000000001',1);
  raise exception 'Inactive admin changed shared price';
 exception when insufficient_privilege then null;end;
 perform public.set_collector_admin_mode(true);
 if public.admin_set_card_price('20000000-0000-0000-0000-000000000001',null) is not null then raise exception 'Clear failed';end if;
end $$;
reset role;
do $$ begin
 if exists(select 1 from public.card_prices where source='admin_manual') then raise exception 'Manual override not cleared';end if;
end $$;
