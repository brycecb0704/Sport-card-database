-- Optional compact image storage. No changes to sign-in, pricing or ownership writes.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('shared-card-media','shared-card-media',true,40960,array['image/webp'])
on conflict(id) do update set file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.shared_media_owner_can_add(p_name text)
returns boolean language sql stable security definer set search_path=public,storage as $$
 select auth.uid() is not null and exists(
   select 1 from public.cards c join public.card_ownership o on o.card_id=c.id
   where p_name='cards/'||c.id::text||'/front.webp' and o.user_id=auth.uid()
     and o.quantity>0 and o.possession in ('Collection','For Sale')
     and nullif(btrim(c.front_image_path),'') is null and not c.game_catalog_blocked
 );
$$;
revoke all on function public.shared_media_owner_can_add(text) from public,anon;
grant execute on function public.shared_media_owner_can_add(text) to authenticated;

drop policy if exists "Shared compact images read" on storage.objects;
create policy "Shared compact images read" on storage.objects for select
using(bucket_id='shared-card-media');
drop policy if exists "Shared compact images insert" on storage.objects;
create policy "Shared compact images insert" on storage.objects for insert to authenticated
with check(bucket_id='shared-card-media' and
 ((public.is_catalog_admin() and name ~ '^(cards/[0-9a-f-]{36}/front|players/[0-9a-f-]{36}/portrait)\.webp$')
  or public.shared_media_owner_can_add(name)));
drop policy if exists "Shared compact images admin update" on storage.objects;
create policy "Shared compact images admin update" on storage.objects for update to authenticated
using(bucket_id='shared-card-media' and public.is_catalog_admin())
with check(bucket_id='shared-card-media' and public.is_catalog_admin()
 and name ~ '^(cards/[0-9a-f-]{36}/front|players/[0-9a-f-]{36}/portrait)\.webp$');

-- An owner may attach a first front scan only. Admin can replace it or set an approved URL.
create or replace function public.set_shared_card_front(p_card_id uuid,p_path text)
returns text language plpgsql security definer set search_path=public,storage as $$
declare local_name text:='cards/'||p_card_id::text||'/front.webp';
 canonical text:='shared-card-media/'||local_name;
 existing public.cards; allowed_admin boolean:=public.is_catalog_admin();
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select * into existing from public.cards where id=p_card_id for update;
 if not found then raise exception 'Card not found';end if;
 if not allowed_admin and not public.shared_media_owner_can_add(local_name) then raise exception 'An existing front image cannot be replaced by a collector' using errcode='42501';end if;
 if p_path=canonical then
   if not exists(select 1 from storage.objects where bucket_id='shared-card-media' and name=local_name) then raise exception 'Upload the compressed image first';end if;
 elsif not allowed_admin or p_path is null or length(p_path)>1200 or p_path !~ '^https://[^[:space:]]+$' then
   raise exception 'Use a compressed front upload or an authorized HTTPS image URL';
 end if;
 update public.cards set front_image_path=p_path where id=p_card_id;
 return p_path;
end $$;
revoke all on function public.set_shared_card_front(uuid,text) from public,anon;
grant execute on function public.set_shared_card_front(uuid,text) to authenticated;

-- Resolve a single player, or create a minimal player row only on explicit admin request.
create or replace function public.admin_resolve_portrait_player(p_name text,p_sport_id uuid,p_player_id uuid default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare matches uuid[]; selected uuid; n text:=trim(p_name);
begin
 if not public.is_catalog_admin() then raise exception 'Enable Admin Mode' using errcode='42501';end if;
 if n is null or length(n) not between 2 and 120 or not exists(select 1 from public.sports where id=p_sport_id) then raise exception 'Player name and sport required';end if;
 perform pg_advisory_xact_lock(hashtextextended(lower(n)||':'||p_sport_id::text,0));
 if p_player_id is not null then
   select id into selected from public.players where id=p_player_id and sport_id=p_sport_id and lower(trim(name))=lower(n);
   if selected is null then raise exception 'Player identity mismatch';end if;
   return selected;
 end if;
 select array_agg(id) into matches from public.players where sport_id=p_sport_id and lower(trim(name))=lower(n);
 if coalesce(cardinality(matches),0)>1 then raise exception 'Ambiguous player name; select an exact player';end if;
 if cardinality(matches)=1 then return matches[1];end if;
 insert into public.players(name,sport_id) values(n,p_sport_id) returning id into selected;
 return selected;
end $$;
revoke all on function public.admin_resolve_portrait_player(text,uuid,uuid) from public,anon;
grant execute on function public.admin_resolve_portrait_player(text,uuid,uuid) to authenticated;

create or replace function public.admin_set_player_portrait(p_player_id uuid,p_path text)
returns text language plpgsql security definer set search_path=public,storage as $$
declare local_name text:='players/'||p_player_id::text||'/portrait.webp';
begin
 if not public.is_catalog_admin() then raise exception 'Enable Admin Mode' using errcode='42501';end if;
 if p_path='shared-card-media/'||local_name then
   if not exists(select 1 from storage.objects where bucket_id='shared-card-media' and name=local_name) then raise exception 'Upload the portrait first';end if;
 elsif p_path is null or length(p_path)>1200 or p_path !~ '^https://[^[:space:]]+$' then raise exception 'Use an approved HTTPS image URL';end if;
 update public.players set headshot_path=p_path where id=p_player_id;
 if not found then raise exception 'Player not found';end if;
 return p_path;
end $$;
revoke all on function public.admin_set_player_portrait(uuid,text) from public,anon;
grant execute on function public.admin_set_player_portrait(uuid,text) to authenticated;
commit;
