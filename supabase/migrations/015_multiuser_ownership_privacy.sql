-- Keep personal ownership records private while sharing only active community inventory.
-- Apply after 014. No changes to INSERT/UPDATE/DELETE ownership policies.
begin;
create or replace view public.community_card_ownership
with (security_invoker=false, security_barrier=true) as
select user_id,card_id,quantity,possession,grade,grading_company,
 case when possession='For Sale' then for_sale_price else null end as for_sale_price
from public.card_ownership
where quantity>0 and possession in ('Collection','For Sale');
revoke all on public.community_card_ownership from public,anon,authenticated;
grant select on public.community_card_ownership to authenticated;

drop policy if exists "Authenticated users can view community ownership" on public.card_ownership;
drop policy if exists "Users can view their own ownership" on public.card_ownership;
create policy "Users can view their own ownership" on public.card_ownership
for select to authenticated using (auth.uid()=user_id);

-- Create unique usernames without relying on distinct email prefixes.
-- The existing auth.users trigger keeps invoking this function.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
declare
 base_name text;
 display text;
 candidate text;
 attempt integer:=0;
begin
 display:=left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'),''),'Collector'),80);
 base_name:=left(trim(both '-' from regexp_replace(lower(coalesce(nullif(trim(new.raw_user_meta_data->>'username'),''),display)),'[^a-z0-9]+','-','g')),40);
 if base_name='' then base_name:='collector';end if;
 candidate:=base_name;
 loop
   insert into public.profiles(id,username,display_name)
   values(new.id,candidate,display) on conflict do nothing;
   if found or exists(select 1 from public.profiles where id=new.id) then return new;end if;
   attempt:=attempt+1;
   if attempt>5 then raise exception 'Unable to create a unique collector username';end if;
   candidate:=base_name||'-'||replace(new.id::text,'-','')||case when attempt=1 then '' else '-'||attempt::text end;
 end loop;
end $$;
commit;
