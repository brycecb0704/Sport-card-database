-- Admin-only operations. Apply after 012; no changes to ordinary collection writes.
begin;
create table if not exists public.admin_workspace_events(
 id uuid primary key default gen_random_uuid(),actor uuid references public.profiles(id) on delete set null,
 action text not null,summary text not null,created_at timestamptz not null default now()
);
alter table public.admin_workspace_events enable row level security;
revoke all on public.admin_workspace_events from public,anon,authenticated;
grant select on public.admin_workspace_events to authenticated;
drop policy if exists admin_workspace_events_read on public.admin_workspace_events;
create policy admin_workspace_events_read on public.admin_workspace_events for select to authenticated using(public.is_catalog_admin());

create or replace function public.admin_workspace_audit() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if public.is_catalog_admin() then
   if tg_table_name='support_requests' then
     insert into public.admin_workspace_events(actor,action,summary) values(auth.uid(),'Review updated',left(new.subject||' — '||new.status,240));
   else
     insert into public.admin_workspace_events(actor,action,summary) values(auth.uid(),'Catalog updated',left(new.name||' #'||coalesce(new.card_number,''),240));
   end if;
 end if;
 return new;
end $$;
drop trigger if exists admin_workspace_review_audit on public.support_requests;
create trigger admin_workspace_review_audit after update of status,admin_note on public.support_requests
for each row execute function public.admin_workspace_audit();
drop trigger if exists admin_workspace_card_audit on public.cards;
create trigger admin_workspace_card_audit after update of verified,name,card_number,parallel,card_set_id,game_catalog_blocked on public.cards
for each row execute function public.admin_workspace_audit();

create or replace function public.admin_update_collector_name(p_user_id uuid,p_display_name text)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_catalog_admin() then raise exception 'Enable Admin Mode' using errcode='42501';end if;
 if p_display_name is null or length(trim(p_display_name)) not between 2 and 60 then raise exception 'Display name must be 2–60 characters';end if;
 update public.profiles set display_name=trim(p_display_name) where id=p_user_id;
 if not found then raise exception 'Collector not found';end if;
 insert into public.admin_workspace_events(actor,action,summary) values(auth.uid(),'Collector profile updated','Display name corrected for collector '||p_user_id::text);
end $$;
revoke all on function public.admin_update_collector_name(uuid,text) from public,anon;
grant execute on function public.admin_update_collector_name(uuid,text) to authenticated;

-- Merge only independently verified canonical records and redundant AI rows.
-- Conflicts are rejected, not overwritten; all ownership and historical dates survive.
create or replace function public.admin_merge_exact_duplicate(p_keep uuid,p_duplicate uuid,p_sheet_checked boolean)
returns void language plpgsql security definer set search_path=public as $$
declare a public.cards; b public.cards;
begin
 if not public.is_catalog_admin() then raise exception 'Enable Admin Mode' using errcode='42501';end if;
 if p_keep is null or p_duplicate is null or p_keep=p_duplicate or p_sheet_checked is distinct from true then raise exception 'Select two different cards and check the spreadsheet first';end if;
 perform id from public.cards where id in(p_keep,p_duplicate) order by id for update;
 select * into a from public.cards where id=p_keep;
 select * into b from public.cards where id=p_duplicate;
 if a.id is null or b.id is null then raise exception 'Card not found';end if;
 if not (a.verified or a.game_catalog_trusted) or a.game_catalog_blocked or b.verified or b.game_catalog_trusted or b.source is distinct from 'AI identified (unverified)' then raise exception 'Keep a confirmed card; only redundant unverified AI records can be merged';end if;
 if a.card_set_id is null or a.card_number is null or trim(a.card_number)='' or
    row(lower(trim(a.name)),a.card_set_id,a.sport_id,a.year_made,lower(trim(a.card_number)),lower(trim(a.card_brand)),lower(trim(coalesce(a.parallel,''))),lower(trim(coalesce(a.variant_type,''))),a.print_run,a.numbered,a.rookie,a.patch,a.relic,a.autographed,a.insert_card,a.short_print,a.variation)
    is distinct from
    row(lower(trim(b.name)),b.card_set_id,b.sport_id,b.year_made,lower(trim(b.card_number)),lower(trim(b.card_brand)),lower(trim(coalesce(b.parallel,''))),lower(trim(coalesce(b.variant_type,''))),b.print_run,b.numbered,b.rookie,b.patch,b.relic,b.autographed,b.insert_card,b.short_print,b.variation)
 then raise exception 'Exact card identity and rarity must match';end if;
 if b.barcode is not null or b.front_image_path is not null or b.back_image_path is not null or b.description is not null or b.note is not null or b.source_url is not null or b.serial_numbering is not null or
    (b.player_id is not null and b.player_id is distinct from a.player_id) or (b.team_id is not null and b.team_id is distinct from a.team_id) or (b.league_id is not null and b.league_id is distinct from a.league_id) or (b.position is not null and b.position is distinct from a.position) or (b.weight_division is not null and b.weight_division is distinct from a.weight_division)
 then raise exception 'Duplicate contains additional catalog information; manual reconciliation required';end if;
 -- Lock the affected records before checking for conflicts.
 perform card_id from public.card_ownership where card_id in(p_keep,p_duplicate) for update;
 perform card_id from public.card_prices where card_id in(p_keep,p_duplicate) for update;
 perform card_id from public.collector_card_rewards where card_id in(p_keep,p_duplicate) for update;
 if exists(select 1 from public.card_ownership x join public.card_ownership y using(user_id) where x.card_id=p_keep and y.card_id=p_duplicate) then raise exception 'Same collector owns both records. Reconcile quantity and ownership details manually';end if;
 if exists(select 1 from public.card_prices x join public.card_prices y using(source) where x.card_id=p_keep and y.card_id=p_duplicate) then raise exception 'Both records have prices from the same source. Reconcile them manually';end if;
 if exists(select 1 from public.collector_card_rewards x join public.collector_card_rewards y using(user_id) where x.card_id=p_keep and y.card_id=p_duplicate) then raise exception 'Reward histories overlap; manual reconciliation required';end if;
 update public.collector_card_rewards set card_id=p_keep,xp=public.collector_card_xp(a) where card_id=p_duplicate;
 update public.card_ownership set card_id=p_keep where card_id=p_duplicate;
 update public.card_prices set card_id=p_keep where card_id=p_duplicate;
 update public.support_requests set card_id=p_keep where card_id=p_duplicate;
 update public.activity_log set card_id=p_keep where card_id=p_duplicate;
 delete from public.cards where id=p_duplicate;
 insert into public.admin_workspace_events(actor,action,summary) values(auth.uid(),'Duplicate merged',left(b.card_id||' → '||a.card_id,240));
end $$;
revoke all on function public.admin_merge_exact_duplicate(uuid,uuid,boolean) from public,anon;
grant execute on function public.admin_merge_exact_duplicate(uuid,uuid,boolean) to authenticated;

-- Sync heartbeat can only be written by the service role using the protected export endpoint.
create table if not exists public.catalog_sync_health(
 singleton boolean primary key default true check(singleton),last_run_at timestamptz not null,
 status text not null check(status in ('complete','partial','failed')),rows_added integer not null check(rows_added>=0)
);
alter table public.catalog_sync_health enable row level security;
revoke all on public.catalog_sync_health from public,anon,authenticated;
grant select on public.catalog_sync_health to authenticated;
grant select,insert,update on public.catalog_sync_health to service_role;
drop policy if exists catalog_sync_health_admin_read on public.catalog_sync_health;
create policy catalog_sync_health_admin_read on public.catalog_sync_health for select to authenticated using(public.is_catalog_admin());
commit;
