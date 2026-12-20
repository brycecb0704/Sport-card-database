-- Aggregate active community inventory, excluding the current user.
-- Apply after 015. No image storage changes are required.
create or replace function public.community_catalog_coverage()
returns table(card_id uuid,quantity bigint)
language sql stable security definer set search_path=public as $$
 select o.card_id,sum(o.quantity)::bigint
 from public.card_ownership o
 where auth.uid() is not null and o.user_id<>auth.uid()
   and o.quantity>0 and o.possession in ('Collection','For Sale')
 group by o.card_id;
$$;
revoke all on function public.community_catalog_coverage() from public,anon;
grant execute on function public.community_catalog_coverage() to authenticated;
