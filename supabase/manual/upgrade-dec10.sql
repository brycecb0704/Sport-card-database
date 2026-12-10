-- December 10 collector upgrade. Manual SQL Editor installation.
-- Make a backup first, then run as project database owner in a single query.
-- This is a one-time bundle for the existing database without support_requests.
-- It does not register migration history or grant an administrator entitlement.
-- Migration 007's policy removals are included in 010 below.
begin;
do $$
begin
 if to_regclass('public.support_requests') is not null or to_regclass('public.collector_card_rewards') is not null or to_regclass('public.collector_admin_owner') is not null then
  raise exception 'Upgrade already partially or fully applied. Stop and review existing schema before rerunning.';
 end if;
end $$;

-- 008_admin_review_requests.sql
-- Admin review queue and verified-card moderation.
-- Apply in Supabase SQL editor after reviewing existing migration state.
create table if not exists public.support_requests (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 card_id uuid references public.cards(id) on delete set null,
 category text not null check (category in ('bug','card_correction','price_review','new_card_review','feature_request','other')),
 subject text not null check (char_length(subject) between 3 and 160),
 details text not null check (char_length(details) between 3 and 4000),
 status text not null default 'open' check (status in ('open','in_review','resolved','rejected')),
 admin_note text not null default '',
 reviewed_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists support_requests_status_created_idx on public.support_requests(status,created_at desc);
create index if not exists support_requests_user_created_idx on public.support_requests(user_id,created_at desc);
create index if not exists support_requests_card_idx on public.support_requests(card_id);
create or replace function public.is_catalog_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') $$;
revoke all on function public.is_catalog_admin() from public;
grant execute on function public.is_catalog_admin() to authenticated;
alter table public.support_requests enable row level security;
drop policy if exists support_requests_read on public.support_requests;
create policy support_requests_read on public.support_requests for select to authenticated
using (user_id = auth.uid() or public.is_catalog_admin());
drop policy if exists support_requests_insert on public.support_requests;
create policy support_requests_insert on public.support_requests for insert to authenticated
with check (user_id = auth.uid() and status = 'open' and reviewed_by is null and admin_note = '');
drop policy if exists support_requests_admin_update on public.support_requests;
create policy support_requests_admin_update on public.support_requests for update to authenticated
using (public.is_catalog_admin()) with check (public.is_catalog_admin());
-- Restrict client grants so users cannot alter request status or admin notes.
revoke all on public.support_requests from anon, authenticated;
grant select on public.support_requests to authenticated;
grant insert (user_id,card_id,category,subject,details) on public.support_requests to authenticated;
grant update (status,admin_note,reviewed_by,updated_at) on public.support_requests to authenticated;

-- The card already has a verified column; only administrators may set it.
-- SECURITY DEFINER RPC restricts mutable catalog fields to an explicit allowlist.
create or replace function public.admin_review_card(
 p_card_id uuid,
 p_verified boolean default null,
 p_name text default null,
 p_card_number text default null,
 p_parallel text default null,
 p_card_brand text default null,
 p_card_series text default null
) returns void language plpgsql security definer set search_path = public
as $$
begin
 if not public.is_catalog_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
 if not exists (select 1 from public.cards where id = p_card_id) then raise exception 'Card not found'; end if;
 if p_name is not null and (length(trim(p_name)) < 2 or length(p_name) > 120) then raise exception 'Invalid card name'; end if;
 if p_card_number is not null and length(p_card_number) > 36 then raise exception 'Invalid card number'; end if;
 if p_parallel is not null and length(p_parallel) > 80 then raise exception 'Invalid parallel'; end if;
 if p_card_brand is not null and length(p_card_brand) > 80 then raise exception 'Invalid brand'; end if;
 if p_card_series is not null and length(p_card_series) > 120 then raise exception 'Invalid series'; end if;
 update public.cards set
  verified = coalesce(p_verified,verified),
  name = coalesce(nullif(trim(p_name),''),name),
  card_number = coalesce(p_card_number,card_number),
  parallel = coalesce(p_parallel,parallel),
  card_brand = coalesce(p_card_brand,card_brand),
  card_series = coalesce(p_card_series,card_series)
 where id = p_card_id;
end $$;
revoke all on function public.admin_review_card(uuid,boolean,text,text,text,text,text) from public;
grant execute on function public.admin_review_card(uuid,boolean,text,text,text,text,text) to authenticated;

-- New shared catalog cards remain usable immediately, but enter admin review.
create or replace function public.queue_new_catalog_card_review()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
 if new.created_by is not null and coalesce(new.verified,false) = false then
  insert into public.support_requests(user_id,card_id,category,subject,details)
  values(new.created_by,new.id,'new_card_review','Review newly added card',
    'New catalog card: ' || coalesce(new.name,'Unknown') || ' #' || coalesce(new.card_number,'') ||
    '. Review identity, set, variant, image and price.');
 end if;
 return new;
end $$;
drop trigger if exists trg_queue_new_catalog_card_review on public.cards;
create trigger trg_queue_new_catalog_card_review after insert on public.cards
for each row execute function public.queue_new_catalog_card_review();


-- 009_missing_set_review.sql
-- Queue one checklist-import request per AI-discovered set.
alter table public.support_requests add column if not exists card_set_id uuid references public.card_sets(id) on delete set null;
alter table public.support_requests drop constraint if exists support_requests_category_check;
alter table public.support_requests add constraint support_requests_category_check check (category in ('bug','card_correction','price_review','new_card_review','missing_set_review','feature_request','other'));
create unique index if not exists support_requests_missing_set_unique on public.support_requests(card_set_id) where category='missing_set_review';
create or replace function public.queue_missing_set_review()
returns trigger language plpgsql security definer set search_path=public as $$
declare s public.card_sets%rowtype;
begin
 if new.created_by is null or new.card_set_id is null or new.source is distinct from 'AI identified (unverified)' then return new; end if;
 select * into s from public.card_sets where id=new.card_set_id;
 if s.source is distinct from 'AI identified (unverified)' or coalesce(s.verified,false) then return new; end if;
 insert into public.support_requests(user_id,card_id,card_set_id,category,subject,details)
 values(new.created_by,new.id,s.id,'missing_set_review','Import missing set checklist',
 concat('Set: ',s.name,' | Year: ',s.year,' | Brand: ',s.brand,' | Series: ',s.series,' | Sport ID: ',s.sport_id,'. Import full checklist and available inserts/parallels; reconcile existing cards.'))
 on conflict (card_set_id) where category='missing_set_review' do nothing;
 return new;
end $$;
drop trigger if exists trg_queue_missing_set_review on public.cards;
create trigger trg_queue_missing_set_review after insert on public.cards for each row execute function public.queue_missing_set_review();


-- 010_collector_game.sql
-- Collector competition v1. Run after reviewing 007-009 and existing catalog trust.
-- Legacy client-written profile XP remains untouched; competitive XP comes only from this ledger.
-- Prevent a collector from granting themselves admin privileges or modifying legacy scores.
revoke update on public.profiles from public, anon, authenticated;
revoke update (role,xp,level) on public.profiles from public, anon, authenticated;
grant update (username,display_name,bio,avatar_path) on public.profiles to authenticated;

-- The previous browser insert policy would allow counterfeit verified cards.
drop policy if exists "Authenticated users can create catalog cards" on public.cards;
drop policy if exists "Authenticated users can update catalog cards" on public.cards;
-- Existing production policies also allowed creators to mutate or delete
-- lightweight references. These rows are now shared catalog identities.
drop policy if exists "Users can add lightweight catalog references" on public.cards;
drop policy if exists "Users can update their lightweight card references" on public.cards;
drop policy if exists "Users can delete their lightweight card references" on public.cards;
drop policy if exists "Authenticated users can create catalog sets" on public.card_sets;
drop policy if exists "Authenticated users can update catalog sets" on public.card_sets;
-- Only server-owned Edge Functions / explicit admin RPCs create shared rows.
revoke insert, delete on public.cards from public, anon, authenticated;
revoke insert, update, delete on public.card_sets from public, anon, authenticated;


-- The bridge may set this only after an exact server-side lookup against the
-- fixed master sheet. It is separate from an administrator's verified emblem.
alter table public.cards add column if not exists game_catalog_trusted boolean not null default false;
alter table public.cards add column if not exists game_catalog_blocked boolean not null default false;

create or replace function public.collector_card_eligible(c public.cards)
returns boolean language sql immutable set search_path=public as $$
  select (c.verified or c.game_catalog_trusted) and not c.game_catalog_blocked;
$$;

create table if not exists public.collector_card_rewards (
  user_id uuid not null references public.profiles(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete cascade,
  xp integer not null check (xp between 10 and 120),
  earned_at timestamptz not null default now(),
  primary key (user_id,card_id)
);
alter table public.collector_card_rewards enable row level security;
revoke all on public.collector_card_rewards from public, anon, authenticated;
create index if not exists collector_card_rewards_period_idx on public.collector_card_rewards(earned_at,user_id);
create index if not exists collector_card_rewards_card_idx on public.collector_card_rewards(card_id);

-- Use approved or server-confirmed master-catalog facts only. Highest rarity tier wins; no stacking inflated flags.
create or replace function public.collector_card_xp(c public.cards)
returns integer language sql immutable set search_path=public as $$
  select case when not public.collector_card_eligible(c) then 0 else greatest(
    10,
    case when c.rookie or c.insert_card then 15 else 0 end,
    case when coalesce(trim(lower(c.parallel)),'') not in ('','base','base card','regular','standard','unknown','uncertain','unconfirmed') then 20 else 0 end,
    case when c.patch or c.relic then 30 else 0 end,
    case when c.short_print or c.variation then 35 else 0 end,
    case when c.autographed then 40 else 0 end,
    case when c.print_run=1 then 120
         when c.print_run between 2 and 10 then 90
         when c.print_run between 11 and 25 then 70
         when c.print_run between 26 and 99 then 50
         when c.print_run between 100 and 199 then 35
         when c.print_run between 200 and 999 then 25
         when c.print_run>999 or c.numbered then 20 else 0 end
  ) end;
$$;

create or replace function public.collector_milestone_xp(n bigint)
returns bigint language sql immutable set search_path=public as $$
  select (case when n>=1 then 25 else 0 end
        + case when n>=10 then 50 else 0 end
        + case when n>=50 then 150 else 0 end
        + case when n>=100 then 300 else 0 end
        + case when n>=250 then 750 else 0 end
        + case when n>=500 then 1500 else 0 end
        + case when n>=1000 then 3000 else 0 end)::bigint;
$$;

-- A weekly mission is a deterministic milestone in first-time reward events,
-- not a client claim. Its award belongs to the UTC time the requirement was met.
create or replace function public.collector_weekly_rewards(p_user_id uuid default null)
returns table(user_id uuid,award_key text,xp integer,earned_at timestamptz)
language sql stable set search_path=public as $$
  with ordered as (
    select l.user_id,l.xp,l.earned_at,
      date_trunc('week',l.earned_at at time zone 'UTC') as week_start,
      row_number() over(partition by l.user_id,date_trunc('week',l.earned_at at time zone 'UTC')
        order by l.earned_at,l.card_id) as n
    from public.collector_card_rewards l
    where p_user_id is null or l.user_id=p_user_id
  ), weekly as (
    select o.user_id,o.week_start,
      min(o.earned_at) filter(where o.n=3) as three_at,
      min(o.earned_at) filter(where o.n=10) as ten_at,
      min(o.earned_at) filter(where o.xp>=40) as rare_at
    from ordered o group by o.user_id,o.week_start
  )
  select w.user_id,v.award_key,v.xp,v.completed_at
  from weekly w cross join lateral (values
    ('three_cards'::text,20,w.three_at),('ten_cards'::text,40,w.ten_at),('rare_find'::text,15,w.rare_at)
  ) v(award_key,xp,completed_at)
  where v.completed_at is not null;
$$;
revoke all on function public.collector_weekly_rewards(uuid) from public, anon, authenticated;

-- Once per unique card per collector. Removing, selling, re-adding, increasing quantity,
-- changing grade, opening a profile, or refreshing its price cannot re-award XP.
create or replace function public.collector_reward_ownership()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.quantity>0 and new.possession in ('Collection','For Sale') then
    insert into public.collector_card_rewards(user_id,card_id,xp)
    select new.user_id,c.id,public.collector_card_xp(c)
    from public.cards c where c.id=new.card_id and public.collector_card_eligible(c)
    on conflict(user_id,card_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.collector_reward_ownership() from public, anon, authenticated;
drop trigger if exists collector_reward_ownership_trigger on public.card_ownership;
create trigger collector_reward_ownership_trigger after insert or update of quantity,possession,card_id,user_id
on public.card_ownership for each row execute function public.collector_reward_ownership();

-- Review can release pending rewards or correct inflated catalog rarity.
-- Ownership must be active at the time an unverified card is approved.
create or replace function public.collector_reward_review()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if not public.collector_card_eligible(new) then
    delete from public.collector_card_rewards where card_id=new.id;
  else
    update public.collector_card_rewards set xp=public.collector_card_xp(new) where card_id=new.id;
    insert into public.collector_card_rewards(user_id,card_id,xp)
    select o.user_id,new.id,public.collector_card_xp(new)
    from public.card_ownership o
    where o.card_id=new.id and o.quantity>0 and o.possession in ('Collection','For Sale')
    on conflict(user_id,card_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.collector_reward_review() from public, anon, authenticated;
drop trigger if exists collector_reward_review_trigger on public.cards;
create trigger collector_reward_review_trigger after update of verified,game_catalog_trusted,game_catalog_blocked,parallel,rookie,insert_card,patch,relic,short_print,variation,autographed,print_run,numbered
on public.cards for each row execute function public.collector_reward_review();

-- Backfill currently owned eligible cards once. This does not trust historical client-written XP.
insert into public.collector_card_rewards(user_id,card_id,xp,earned_at)
select o.user_id,c.id,public.collector_card_xp(c),least(o.created_at,now())
from public.card_ownership o join public.cards c on c.id=o.card_id
where public.collector_card_eligible(c) and o.quantity>0 and o.possession in ('Collection','For Sale')
on conflict(user_id,card_id) do nothing;

create or replace function public.collector_game_state()
returns jsonb language sql stable security definer set search_path=public as $$
  with earned as (
    select count(*) as n,coalesce(sum(xp),0) as base_xp,count(*) filter(where xp>=40) as rare_count,
      count(*) filter(where earned_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC') as weekly_count,
      count(*) filter(where xp>=40 and earned_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC') as weekly_rare_count
    from public.collector_card_rewards where user_id=auth.uid()
  ), active as (
    select count(*) as n,count(*) filter(where not public.collector_card_eligible(c) and not c.game_catalog_blocked) as pending,
      count(*) filter(where c.game_catalog_blocked) as blocked
    from public.card_ownership o join public.cards c on c.id=o.card_id
    where o.user_id=auth.uid() and o.quantity>0 and o.possession in ('Collection','For Sale')
  ), weekly as (
    select coalesce(sum(w.xp),0) as bonus,
      coalesce(sum(w.xp) filter(where w.earned_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC'),0) as current_bonus
    from public.collector_weekly_rewards(auth.uid()) w
  )
  select jsonb_build_object('xp',earned.base_xp+public.collector_milestone_xp(earned.n)+weekly.bonus,
    'weekly_bonus',weekly.bonus,'weekly_current_bonus',weekly.current_bonus,
    'weekly_count',earned.weekly_count,'weekly_rare_count',earned.weekly_rare_count,
    'week_ends_at',(date_trunc('week',now() at time zone 'UTC')+interval '7 days') at time zone 'UTC',
    'earned_count',earned.n,'milestone_xp',public.collector_milestone_xp(earned.n),
    'rare_count',earned.rare_count,'active_count',active.n,'pending_count',active.pending,'blocked_count',active.blocked,
    'recent',coalesce((select jsonb_agg(to_jsonb(r) order by r.earned_at desc) from (
      select c.name,c.year_made,c.card_number,c.parallel,l.xp,l.earned_at
      from public.collector_card_rewards l join public.cards c on c.id=l.card_id
      where l.user_id=auth.uid() order by l.earned_at desc,l.card_id limit 8
    ) r),'[]'::jsonb))
  from earned cross join active cross join weekly where auth.uid() is not null;
$$;
revoke all on function public.collector_game_state() from public, anon;
grant execute on function public.collector_game_state() to authenticated;

-- Only public ranking fields leave the database. No purchase prices, notes, or private details.
-- XP windows are UTC; current collection boards exclude sold/traded/zero-quantity rows.
-- Popularity counts distinct collectors, not quantities.
create or replace function public.collector_game_leaderboard(
  p_mode text default 'xp', p_subject text default '', p_period text default 'all', p_query text default ''
) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
  cutoff timestamptz;
  output jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
  if p_mode not in ('xp','collection','copies','cards','players','card_collectors','player_collectors') then
    raise exception 'Invalid leaderboard';
  end if;
  if p_period not in ('all','week','month') then raise exception 'Invalid period'; end if;
  if length(coalesce(p_query,''))>100 then raise exception 'Search too long'; end if;
  cutoff := case p_period
    when 'week' then date_trunc('week',now() at time zone 'UTC') at time zone 'UTC'
    when 'month' then date_trunc('month',now() at time zone 'UTC') at time zone 'UTC'
    else '-infinity'::timestamptz end;

  with active as (
    select o.user_id,o.card_id,o.quantity,c.name,c.year_made,c.card_number,c.card_series,c.parallel,c.verified,c.game_catalog_trusted,
      coalesce(nullif(trim(p.name),''),c.name) as player_name,
      coalesce(c.sport_id::text,'unknown')||':'||lower(trim(coalesce(nullif(trim(p.name),''),c.name))) as player_key,
      coalesce(s.name,'Unknown sport') as sport
    from public.card_ownership o join public.cards c on c.id=o.card_id
    left join public.players p on p.id=c.player_id
    left join public.sports s on s.id=c.sport_id
    where o.quantity>0 and o.possession in ('Collection','For Sale') and public.collector_card_eligible(c)
  ), xp_scores as (
    select user_id,
      coalesce(sum(xp) filter(where earned_at>=cutoff),0)+public.collector_milestone_xp(count(*))-
        public.collector_milestone_xp(count(*) filter(where earned_at<cutoff)) as score,
      count(*) filter(where earned_at>=cutoff) as n
    from public.collector_card_rewards where p_mode='xp' group by user_id
  ), weekly_scores as (
    select w.user_id,coalesce(sum(w.xp) filter(where w.earned_at>=cutoff),0) as score
    from public.collector_weekly_rewards(null) w where p_mode='xp' group by w.user_id
  ), user_scores as (
    select x.user_id,x.score+coalesce(w.score,0) as score,x.n||' rewarded cards' as detail
    from xp_scores x left join weekly_scores w on w.user_id=x.user_id
    where x.score+coalesce(w.score,0)>0
    union all
    select user_id,case when p_mode='collection' then count(*) else sum(quantity) end,
      count(*)||' unique cards' from active where p_mode in ('collection','copies') group by user_id
    union all
    select user_id,sum(quantity),count(*)||' card entries'
      from active where p_mode='card_collectors' and card_id::text=p_subject group by user_id
    union all
    select user_id,count(*),sum(quantity)||' copies'
      from active where p_mode='player_collectors' and player_key=p_subject group by user_id
  ), results as (
    select u.user_id::text as key,coalesce(nullif(pr.display_name,''),pr.username,'Collector') as label,
      u.detail,u.score,u.user_id=auth.uid() as is_me
    from user_scores u join public.profiles pr on pr.id=u.user_id
    union all
    select a.card_id::text,a.name,concat_ws(' · ',a.year_made,a.card_series,
        case when a.card_number is not null then '#'||a.card_number end,nullif(a.parallel,''),
        case when a.verified then 'Verified' when a.game_catalog_trusted then 'Master catalog' else 'Unverified catalog entry' end),
      count(distinct a.user_id),false
      from active a where p_mode='cards'
      group by a.card_id,a.name,a.year_made,a.card_series,a.card_number,a.parallel,a.verified,a.game_catalog_trusted
    union all
    select a.player_key,min(a.player_name),min(a.sport)||' · '||count(distinct a.card_id)||' collected variants',
      count(distinct a.user_id),false
      from active a where p_mode='players'
      group by a.player_key
  ), ranked as (
    select *,dense_rank() over(order by score desc) as rank,
      row_number() over(order by score desc,label,key) as row_no from results
  ), matching as (
    select *,row_number() over(order by row_no) as match_no
    from ranked
    where p_mode not in ('cards','players') or trim(coalesce(p_query,''))=''
      or position(lower(trim(p_query)) in lower(label||' '||detail))>0
  )
  select coalesce(jsonb_agg(jsonb_build_object('key',key,'label',label,'detail',detail,'score',score,
      'is_me',is_me,'rank',rank) order by row_no),'[]'::jsonb)
  into output from matching where match_no<=100 or is_me;
  return output;
end $$;
revoke all on function public.collector_game_leaderboard(text,text,text,text) from public, anon;
grant execute on function public.collector_game_leaderboard(text,text,text,text) to authenticated;

-- Existing master-catalog entries are not new submissions. Failed lookups
-- and genuinely new AI cards still enter the moderation queue.
create or replace function public.queue_new_catalog_card_review()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.created_by is not null and not public.collector_card_eligible(new) then
  insert into public.support_requests(user_id,card_id,category,subject,details)
  values(new.created_by,new.id,'new_card_review','Review newly added card',
    'New catalog card: '||coalesce(new.name,'Unknown')||' #'||coalesce(new.card_number,'')||
    '. Review identity, set, variant, rarity, image and price.');
 end if;
 return new;
end $$;

-- Explicit review of rarity facts before unlocking competitive XP.
-- Blocking a card revokes rewards and stops the automatic master-sheet sync
-- from re-enabling a rejected record until an administrator approves it.
create or replace function public.admin_review_card_rarity(
 p_card_id uuid,p_approve boolean,p_parallel text,p_print_run integer,p_numbered boolean,
 p_rookie boolean,p_insert_card boolean,p_patch boolean,p_relic boolean,
 p_autographed boolean,p_short_print boolean,p_variation boolean
) returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_catalog_admin() then raise exception 'Admin access required' using errcode='42501';end if;
 if p_approve is null or p_numbered is null or p_rookie is null or p_insert_card is null or
    p_patch is null or p_relic is null or p_autographed is null or p_short_print is null or p_variation is null then
   raise exception 'Review requires explicit rarity facts';
 end if;
 if p_print_run is not null and p_print_run<1 then raise exception 'Invalid print run';end if;
 if length(coalesce(p_parallel,''))>80 then raise exception 'Invalid parallel';end if;
 if p_approve and lower(coalesce(p_parallel,''))~'(^|[^a-z])(unknown|uncertain|unconfirmed|ambiguous)([^a-z]|$)' then
   raise exception 'Resolve the parallel before approving';
 end if;
 update public.cards set verified=p_approve,game_catalog_blocked=not p_approve,
   game_catalog_trusted=case when p_approve then game_catalog_trusted else false end,
   parallel=nullif(trim(p_parallel),''),print_run=p_print_run,numbered=p_numbered or p_print_run is not null,
   rookie=p_rookie,insert_card=p_insert_card,patch=p_patch,relic=p_relic,
   autographed=p_autographed,short_print=p_short_print,variation=p_variation
 where id=p_card_id;
 if not found then raise exception 'Card not found';end if;
end $$;
revoke all on function public.admin_review_card_rarity(uuid,boolean,text,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean) from public,anon;
grant execute on function public.admin_review_card_rarity(uuid,boolean,text,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean) to authenticated;


-- 011_admin_set_checklist.sql
-- Import a reviewed checklist into an existing missing-set request.
-- Apply after 009/010. The administrator supplies the licensed/authorized source.
-- No ownership rows are created, and existing verified records are not overwritten.
create or replace function public.checklist_norm(v text)
returns text language sql immutable set search_path=public as $$
 select lower(regexp_replace(trim(coalesce(v,'')),'[[:space:]]+',' ','g'));
$$;
create or replace function public.checklist_parallel(v text)
returns text language sql immutable set search_path=public as $$
 select case when public.checklist_norm(v) in ('base','base card','regular','standard') then '' else public.checklist_norm(v) end;
$$;
create or replace function public.admin_import_set_checklist(p_set_id uuid,p_source_url text,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 s public.card_sets%rowtype;
 row_data jsonb;
 existing public.cards%rowtype;
 candidate public.cards%rowtype;
 card_name text;
 number_text text;
 parallel_text text;
 variant_text text;
 run integer;
 serial_key text;
 identity text;
 flag text;
 inserted integer:=0;
 confirmed integer:=0;
 unchanged integer:=0;
 row_number integer:=0;
 seen text[]:=array[]::text[];
begin
 if not public.is_catalog_admin() then raise exception 'Admin access required' using errcode='42501';end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'Checklist must be a JSON array';end if;
 if jsonb_array_length(p_rows)<1 or jsonb_array_length(p_rows)>100 then raise exception 'Import 1–100 rows per batch';end if;
 if p_source_url is null or p_source_url !~* '^https://[^[:space:]]+$' or length(p_source_url)>1000 then raise exception 'Provide the HTTPS checklist source URL';end if;
 select * into s from public.card_sets where id=p_set_id for update;
 if not found then raise exception 'Set not found';end if;
 if s.source is distinct from 'AI identified (unverified)' then raise exception 'This importer is for missing AI-discovered sets only';end if;
 if s.sport_id is null or s.year is null or nullif(trim(s.brand),'') is null or nullif(trim(s.name),'') is null then
  raise exception 'Set identity needs sport, year, brand and name before importing';
 end if;
 if not exists(select 1 from public.support_requests r where r.card_set_id=s.id and r.category='missing_set_review' and r.status in ('open','in_review')) then
  raise exception 'An open missing-set review request is required';
 end if;
 if exists(select 1 from public.card_sets x where x.id<>s.id and x.sport_id=s.sport_id and x.year=s.year
  and public.checklist_norm(x.name)=public.checklist_norm(s.name)
  and public.checklist_norm(x.brand)=public.checklist_norm(s.brand)
  and public.checklist_norm(coalesce(nullif(x.series,''),x.name))=public.checklist_norm(coalesce(nullif(s.series,''),s.name))) then
  raise exception 'Another database set has the same identity. Reconcile sets before importing';
 end if;
 for row_data in select value from jsonb_array_elements(p_rows) loop
  row_number:=row_number+1;
  if jsonb_typeof(row_data)<>'object' then raise exception 'Row % is not an object',row_number;end if;
  if not (row_data ? 'parallel') or jsonb_typeof(row_data->'parallel') not in ('string','null') then raise exception 'Row % requires explicit parallel (blank for base)',row_number;end if;
  card_name:=trim(coalesce(row_data->>'name',''));
  number_text:=trim(regexp_replace(trim(coalesce(row_data->>'card_number','')),'^#[[:space:]]*',''));
  parallel_text:=trim(coalesce(row_data->>'parallel',''));
  if public.checklist_parallel(parallel_text)='' then parallel_text:='';end if;
  variant_text:=trim(coalesce(row_data->>'variant_type',''));
  if length(card_name)<2 or length(card_name)>120 or length(number_text)<1 or length(number_text)>36
    or length(parallel_text)>80 or length(variant_text)>80 then raise exception 'Row % has invalid name, card number, parallel or variant',row_number;end if;
  if public.checklist_norm(parallel_text||' '||variant_text)~'(^|[^a-z])(unknown|uncertain|unconfirmed|ambiguous)([^a-z]|$)' then raise exception 'Row % has unresolved variant identity',row_number;end if;
  run:=null;
  if nullif(row_data->>'print_run','') is not null then
   if (row_data->>'print_run')!~'^[1-9][0-9]{0,9}$' then raise exception 'Row % has invalid print run',row_number;end if;
   if (row_data->>'print_run')::numeric>2147483647 then raise exception 'Row % has invalid print run',row_number;end if;
   run:=(row_data->>'print_run')::integer;
  end if;
  foreach flag in array array['rookie','numbered','autographed','relic','patch','insert_card','short_print','variation'] loop
   if row_data ? flag and jsonb_typeof(row_data->flag)<>'boolean' then raise exception 'Row %: % must be true or false',row_number,flag;end if;
  end loop;
  -- Identity includes the card number, parallel, explicit variant and print run.
  serial_key:=jsonb_build_array(s.id,public.checklist_norm(card_name),public.checklist_norm(number_text),
    public.checklist_parallel(parallel_text),public.checklist_norm(variant_text),run)::text;
  if serial_key=any(seen) then raise exception 'Duplicate checklist row %',row_number;end if;
  seen:=array_append(seen,serial_key);
  identity:='checklist:'||md5(serial_key);
  existing:=null;
  -- Reject ambiguous existing rows rather than creating another copy or guessing.
  for candidate in select * from public.cards c where c.card_set_id=s.id
    and public.checklist_norm(regexp_replace(trim(coalesce(c.card_number,'')),'^#[[:space:]]*',''))=public.checklist_norm(number_text)
    and public.checklist_parallel(c.parallel)=public.checklist_parallel(parallel_text)
  loop
   if candidate.print_run is distinct from run and candidate.print_run is not null and run is not null then continue;end if;
   if public.checklist_norm(candidate.variant_type)<>public.checklist_norm(variant_text)
     and public.checklist_norm(candidate.variant_type)<>'' and public.checklist_norm(variant_text)<>'' then continue;end if;
   if public.checklist_norm(candidate.name)<>public.checklist_norm(card_name)
    or candidate.print_run is distinct from run
    or public.checklist_norm(candidate.variant_type)<>public.checklist_norm(variant_text)
    or existing.id is not null then
    raise exception 'Row % conflicts with an existing card; review card # % before importing',row_number,number_text;
   end if;
   existing:=candidate;
  end loop;
  if existing.id is not null then
   if existing.game_catalog_blocked then raise exception 'Row % matches a card excluded from competition',row_number;end if;
   if existing.verified or existing.game_catalog_trusted then unchanged:=unchanged+1;continue;end if;
   update public.cards set verified=true,source_url=p_source_url,
    rookie=coalesce((row_data->>'rookie')::boolean,false),
    numbered=coalesce((row_data->>'numbered')::boolean,false) or run is not null,
    autographed=coalesce((row_data->>'autographed')::boolean,false),
    relic=coalesce((row_data->>'relic')::boolean,false),patch=coalesce((row_data->>'patch')::boolean,false),
    insert_card=coalesce((row_data->>'insert_card')::boolean,false),
    short_print=coalesce((row_data->>'short_print')::boolean,false),variation=coalesce((row_data->>'variation')::boolean,false)
   where id=existing.id;
   confirmed:=confirmed+1;
  else
   insert into public.cards(card_id,name,card_number,card_set_id,sport_id,year_made,card_brand,card_series,
     parallel,variant_type,print_run,numbered,rookie,autographed,relic,patch,insert_card,short_print,variation,
     identity_key,source,source_url,verified,created_by)
   values('checklist-'||md5(serial_key),card_name,number_text,s.id,s.sport_id,s.year,s.brand,coalesce(nullif(s.series,''),s.name),
     nullif(parallel_text,''),nullif(variant_text,''),run,coalesce((row_data->>'numbered')::boolean,false) or run is not null,
     coalesce((row_data->>'rookie')::boolean,false),coalesce((row_data->>'autographed')::boolean,false),
     coalesce((row_data->>'relic')::boolean,false),coalesce((row_data->>'patch')::boolean,false),
     coalesce((row_data->>'insert_card')::boolean,false),coalesce((row_data->>'short_print')::boolean,false),
     coalesce((row_data->>'variation')::boolean,false),identity,'Admin checklist import',p_source_url,true,auth.uid());
   inserted:=inserted+1;
  end if;
 end loop;
 return jsonb_build_object('inserted',inserted,'confirmed',confirmed,'unchanged',unchanged,'processed',row_number);
end $$;
revoke all on function public.admin_import_set_checklist(uuid,text,jsonb) from public,anon;
grant execute on function public.admin_import_set_checklist(uuid,text,jsonb) to authenticated;


-- 012_collector_admin_mode.sql
-- Administrator entitlement is separate from the collector's public profile.
-- The project owner provisions exactly one entitlement through the SQL editor.
create table if not exists public.collector_admin_owner (
 singleton boolean primary key default true check(singleton),
 user_id uuid not null unique references public.profiles(id) on delete cascade
);
create table if not exists public.collector_admin_sessions (
 session_id uuid primary key,
 user_id uuid not null references public.collector_admin_owner(user_id) on delete cascade,
 expires_at timestamptz not null
);
alter table public.collector_admin_owner enable row level security;
alter table public.collector_admin_sessions enable row level security;
revoke all on public.collector_admin_owner,public.collector_admin_sessions from public,anon,authenticated;

create or replace function public.is_catalog_admin()
returns boolean language sql stable security definer set search_path=public as $$
 select exists(
   select 1 from public.collector_admin_owner o join public.collector_admin_sessions s on s.user_id=o.user_id
   where o.user_id=auth.uid() and s.session_id::text=auth.jwt()->>'session_id' and s.expires_at>now()
 );
$$;
revoke all on function public.is_catalog_admin() from public,anon;
grant execute on function public.is_catalog_admin() to authenticated;

create or replace function public.collector_admin_mode()
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('eligible',exists(select 1 from public.collector_admin_owner where user_id=auth.uid()),
  'active',public.is_catalog_admin(),
  'expires_at',(select s.expires_at from public.collector_admin_sessions s
   where s.user_id=auth.uid() and s.session_id::text=auth.jwt()->>'session_id' and s.expires_at>now()));
$$;

create or replace function public.set_collector_admin_mode(p_enabled boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare sid uuid;
begin
 if p_enabled is null or auth.uid() is null or not exists(select 1 from public.collector_admin_owner where user_id=auth.uid()) then
  raise exception 'Administrator entitlement required' using errcode='42501';
 end if;
 sid:=nullif(auth.jwt()->>'session_id','')::uuid;
 if sid is null then raise exception 'Authenticated session required' using errcode='42501';end if;
 delete from public.collector_admin_sessions where expires_at<=now();
 if p_enabled then
  insert into public.collector_admin_sessions(session_id,user_id,expires_at)
  values(sid,auth.uid(),now()+interval '30 minutes')
  on conflict(session_id) do update set expires_at=excluded.expires_at where collector_admin_sessions.user_id=auth.uid();
 else
  delete from public.collector_admin_sessions where session_id=sid and user_id=auth.uid();
 end if;
 return public.collector_admin_mode();
end $$;
revoke all on function public.collector_admin_mode(),public.set_collector_admin_mode(boolean) from public,anon;
grant execute on function public.collector_admin_mode(),public.set_collector_admin_mode(boolean) to authenticated;

-- No public profile role confers admin access anymore.
drop policy if exists "Administrators can update catalog cards" on public.cards;
create policy "Administrators can update catalog cards" on public.cards
for update to authenticated using(public.is_catalog_admin()) with check(public.is_catalog_admin());
-- All moderation RPCs and review policies use is_catalog_admin().
-- Keep role, XP and level protected, and the entitlement tables private.

commit;
