-- Community coverage and optional shared back images for batch scans.
-- Apply after 017, 019 and 026.
alter table public.cards add column if not exists back_image_path text;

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

create or replace function public.shared_back_owner_can_add(p_name text)
returns boolean language sql stable security definer set search_path=public as $$
 select auth.uid() is not null and exists(
  select 1 from public.cards c join public.card_ownership o on o.card_id=c.id
  where p_name='cards/'||c.id::text||'/back.webp'
   and o.user_id=auth.uid() and o.quantity>0 and o.possession in ('Collection','For Sale')
   and nullif(btrim(c.back_image_path),'') is null and not c.game_catalog_blocked
 );
$$;
revoke all on function public.shared_back_owner_can_add(text) from public,anon;
grant execute on function public.shared_back_owner_can_add(text) to authenticated;

drop policy if exists "Shared compact backs insert" on storage.objects;
create policy "Shared compact backs insert" on storage.objects for insert to authenticated
with check(bucket_id='shared-card-media' and public.shared_back_owner_can_add(name));

create or replace function public.set_shared_card_back(p_card_id uuid,p_path text)
returns text language plpgsql security definer set search_path=public,storage as $$
declare local_name text:='cards/'||p_card_id::text||'/back.webp';
 existing public.cards;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 select * into existing from public.cards where id=p_card_id for update;
 if not found then raise exception 'Card not found';end if;
 if not public.shared_back_owner_can_add(local_name) then
  raise exception 'Only an owner can attach a missing back image' using errcode='42501';
 end if;
 if p_path is distinct from 'shared-card-media/'||local_name or not exists(
  select 1 from storage.objects where bucket_id='shared-card-media' and name=local_name
 ) then raise exception 'Upload the compressed back image first';end if;
 update public.cards set back_image_path=p_path where id=p_card_id;
 return p_path;
end $$;
revoke all on function public.set_shared_card_back(uuid,text) from public,anon;
grant execute on function public.set_shared_card_back(uuid,text) to authenticated;
