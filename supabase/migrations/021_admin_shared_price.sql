-- Shared manual values are independent of automated pricing sources.
-- Only an entitled administrator with an active Admin Mode session may change them.
create or replace function public.admin_set_card_price(p_card_id uuid,p_price numeric)
returns jsonb language plpgsql security definer set search_path=public as $$
declare saved public.card_prices;
begin
 if not public.is_catalog_admin() then
  raise exception 'Enable Admin Mode to change shared prices' using errcode='42501';
 end if;
 if not exists(select 1 from public.cards where id=p_card_id) then
  raise exception 'Catalog card not found' using errcode='22023';
 end if;
 if p_price is null then
  delete from public.card_prices where card_id=p_card_id and source='admin_manual';
  return null;
 end if;
 if p_price::text in ('NaN','Infinity','-Infinity') or p_price<=0 or p_price>9999999999.99 or p_price<>round(p_price,2) then
  raise exception 'Enter a positive price with at most two decimal places' using errcode='22023';
 end if;
 insert into public.card_prices(card_id,source,estimated_value,price_note,fetched_at)
 values(p_card_id,'admin_manual',p_price,'Manually set by an administrator',now())
 on conflict(card_id,source) do update set estimated_value=excluded.estimated_value,
 price_note=excluded.price_note,fetched_at=excluded.fetched_at
 returning * into saved;
 return to_jsonb(saved);
end $$;
revoke all on function public.admin_set_card_price(uuid,numeric) from public,anon;
grant execute on function public.admin_set_card_price(uuid,numeric) to authenticated;
