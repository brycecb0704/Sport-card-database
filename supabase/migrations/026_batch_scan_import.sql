-- Idempotent, authenticated batch imports. Each approved photo has a unique request ID.
create table if not exists public.collector_scan_receipts (
 user_id uuid not null references public.profiles(id) on delete cascade,
 request_id uuid not null,
 card_id uuid not null references public.cards(id) on delete cascade,
 copies integer not null check(copies between 1 and 100),
 resulting_quantity integer,
 created_at timestamptz not null default now(),
 primary key(user_id,request_id)
);
alter table public.collector_scan_receipts enable row level security;
revoke all on public.collector_scan_receipts from public,anon,authenticated;
create or replace function public.add_scanned_card_copy(p_card_id uuid,p_request_id uuid,p_quantity integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); receipt public.collector_scan_receipts%rowtype; n integer;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_request_id is null or p_card_id is null or p_quantity is null or p_quantity not between 1 and 100 then
  raise exception 'Invalid scan request';
 end if;
 insert into public.collector_scan_receipts(user_id,request_id,card_id,copies)
 values(u,p_request_id,p_card_id,p_quantity) on conflict(user_id,request_id) do nothing;
 if not found then
  select * into receipt from public.collector_scan_receipts where user_id=u and request_id=p_request_id;
  if receipt.card_id<>p_card_id or receipt.copies<>p_quantity then raise exception 'Scan request already used for a different card or quantity';end if;
  return jsonb_build_object('saved',true,'quantity',receipt.resulting_quantity,'replayed',true);
 end if;
 insert into public.card_ownership(user_id,card_id,quantity,possession)
 values(u,p_card_id,p_quantity,'Collection')
 on conflict(user_id,card_id) do update
 set quantity=coalesce(card_ownership.quantity,0)+excluded.quantity
 where card_ownership.possession='Collection'
 returning quantity into n;
 if n is null then raise exception 'Existing card has a different status. Review it in My Collection before importing.';end if;
 update public.collector_scan_receipts set resulting_quantity=n where user_id=u and request_id=p_request_id;
 return jsonb_build_object('saved',true,'quantity',n,'replayed',false);
end $$;
revoke all on function public.add_scanned_card_copy(uuid,uuid,integer) from public,anon;
grant execute on function public.add_scanned_card_copy(uuid,uuid,integer) to authenticated;
