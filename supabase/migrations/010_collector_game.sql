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
