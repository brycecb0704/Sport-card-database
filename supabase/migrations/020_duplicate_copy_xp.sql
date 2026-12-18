-- Additional copies earn the same rarity XP as the first copy.
-- Retain high-water marks after sale/removal to prevent repeated-add farming.
create table if not exists public.collector_copy_progress (
 user_id uuid not null references public.profiles(id) on delete cascade,
 card_id uuid not null references public.cards(id) on delete cascade,
 highest_quantity integer not null check(highest_quantity>=1),
 first_earned_at timestamptz not null,
 primary key(user_id,card_id)
);
create table if not exists public.collector_copy_rewards (
 user_id uuid not null references public.profiles(id) on delete cascade,
 card_id uuid not null references public.cards(id) on delete cascade,
 through_quantity integer not null check(through_quantity>=2),
 copies integer not null check(copies>0),
 earned_at timestamptz not null default now(),
 primary key(user_id,card_id,through_quantity)
);
create index if not exists collector_copy_rewards_period_idx on public.collector_copy_rewards(earned_at,user_id);
alter table public.collector_copy_progress enable row level security;
alter table public.collector_copy_rewards enable row level security;
revoke all on public.collector_copy_progress,public.collector_copy_rewards from public,anon,authenticated;

-- The first copy is already handled by collector_card_rewards.
-- The existing base reward is required, so unapproved cards cannot earn.
create or replace function public.collector_sync_copy_reward(p_user uuid,p_card uuid,p_quantity integer)
returns void language plpgsql security definer set search_path=public as $$
declare previous integer;
begin
 if p_quantity is null or p_quantity<1 or not exists(
  select 1 from public.collector_card_rewards r where r.user_id=p_user and r.card_id=p_card
 ) then return; end if;
 insert into public.collector_copy_progress(user_id,card_id,highest_quantity,first_earned_at)
 select p_user,p_card,1,r.earned_at from public.collector_card_rewards r
 where r.user_id=p_user and r.card_id=p_card on conflict do nothing;
 select highest_quantity into previous from public.collector_copy_progress
 where user_id=p_user and card_id=p_card for update;
 if p_quantity>previous then
  insert into public.collector_copy_rewards(user_id,card_id,through_quantity,copies)
  values(p_user,p_card,p_quantity,p_quantity-previous);
  update public.collector_copy_progress set highest_quantity=p_quantity
   where user_id=p_user and card_id=p_card;
 end if;
end $$;
revoke all on function public.collector_sync_copy_reward(uuid,uuid,integer) from public,anon,authenticated;

create or replace function public.collector_copy_on_ownership()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.quantity>0 and new.possession in ('Collection','For Sale') then
  perform public.collector_sync_copy_reward(new.user_id,new.card_id,new.quantity);
 end if;
 return new;
end $$;
revoke all on function public.collector_copy_on_ownership() from public,anon,authenticated;
-- Alphabetical AFTER trigger order puts the existing first-copy reward first.
drop trigger if exists zz_collector_copy_ownership on public.card_ownership;
create trigger zz_collector_copy_ownership after insert or update of quantity,possession,card_id,user_id
on public.card_ownership for each row execute function public.collector_copy_on_ownership();

-- Approval of a previously pending card creates the base reward and releases
-- its currently owned copies. Retained events become visible again on reapproval.
create or replace function public.collector_copy_on_base_reward()
returns trigger language plpgsql security definer set search_path=public as $$
declare q integer;
begin
 -- Restore the original award date after a catalog block is reversed.
 update public.collector_card_rewards r set earned_at=p.first_earned_at
 from public.collector_copy_progress p
 where r.user_id=new.user_id and r.card_id=new.card_id
 and p.user_id=r.user_id and p.card_id=r.card_id;
 select quantity into q from public.card_ownership
 where user_id=new.user_id and card_id=new.card_id and quantity>0
 and possession in ('Collection','For Sale');
 if found then perform public.collector_sync_copy_reward(new.user_id,new.card_id,q);end if;
 return new;
end $$;
revoke all on function public.collector_copy_on_base_reward() from public,anon,authenticated;
drop trigger if exists collector_copy_base_reward on public.collector_card_rewards;
create trigger collector_copy_base_reward after insert on public.collector_card_rewards
for each row execute function public.collector_copy_on_base_reward();

-- Preserve copy history when an administrator merges an exact catalog duplicate.
-- Refuse overlapping histories so an administrator can reconcile them safely.
create or replace function public.collector_move_copy_history()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.card_id is distinct from old.card_id then
  if exists(select 1 from public.collector_copy_progress where user_id=old.user_id and card_id=new.card_id) then
   raise exception 'Copy reward histories overlap; reconcile manually';
  end if;
  update public.collector_copy_progress set card_id=new.card_id where user_id=old.user_id and card_id=old.card_id;
  update public.collector_copy_rewards set card_id=new.card_id where user_id=old.user_id and card_id=old.card_id;
 end if;
 return new;
end $$;
revoke all on function public.collector_move_copy_history() from public,anon,authenticated;
drop trigger if exists collector_move_copy_history on public.collector_card_rewards;
create trigger collector_move_copy_history before update of card_id on public.collector_card_rewards
for each row execute function public.collector_move_copy_history();

-- Existing duplicates receive credit on migration day. Historical acquisition
-- times for individual copies are unavailable.
do $$ declare rec record;begin
 for rec in select o.user_id,o.card_id,o.quantity from public.card_ownership o
 join public.collector_card_rewards r on r.user_id=o.user_id and r.card_id=o.card_id
 where o.quantity>0 and o.possession in ('Collection','For Sale')
 loop perform public.collector_sync_copy_reward(rec.user_id,rec.card_id,rec.quantity);end loop;
end $$;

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
  ), copies as (
    select coalesce(sum(e.copies),0) as n,coalesce(sum(e.copies::bigint*r.xp),0) as xp
    from public.collector_copy_rewards e join public.collector_card_rewards r using(user_id,card_id)
    where e.user_id=auth.uid()
  )
  select jsonb_build_object('xp',earned.base_xp+copies.xp+public.collector_milestone_xp(earned.n)+weekly.bonus,
    'copy_xp',copies.xp,'rewarded_extra_copies',copies.n,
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
  from earned cross join active cross join weekly cross join copies where auth.uid() is not null;
$$;
revoke all on function public.collector_game_state() from public, anon;
grant execute on function public.collector_game_state() to authenticated;


-- Inventory rankings measure actual ownership, not XP eligibility.
-- No changes to catalog, rewards, pricing, or ownership writes.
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

  with inventory as (
    select user_id,count(distinct card_id) as unique_count,sum(quantity) as copies
    from public.card_ownership where quantity>0 and possession in ('Collection','For Sale') group by user_id
  ), active as (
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
  ), copy_scores as (
    select e.user_id,coalesce(sum(e.copies::bigint*r.xp) filter(where e.earned_at>=cutoff),0) as score
    from public.collector_copy_rewards e join public.collector_card_rewards r using(user_id,card_id)
    where p_mode='xp' group by e.user_id
  ), weekly_scores as (
    select w.user_id,coalesce(sum(w.xp) filter(where w.earned_at>=cutoff),0) as score
    from public.collector_weekly_rewards(null) w where p_mode='xp' group by w.user_id
  ), user_scores as (
    select x.user_id,x.score+coalesce(w.score,0)+coalesce(cs.score,0) as score,x.n||' rewarded unique cards' as detail
    from xp_scores x left join weekly_scores w on w.user_id=x.user_id
    left join copy_scores cs on cs.user_id=x.user_id
    union all
    select pr.id,0::bigint,'0 rewarded cards' from public.profiles pr
      where p_mode='xp' and not exists(select 1 from xp_scores x where x.user_id=pr.id)
    union all
    select pr.id,case when p_mode='collection' then coalesce(i.unique_count,0) else coalesce(i.copies,0) end,
      coalesce(i.unique_count,0)||' unique cards'
      from public.profiles pr left join inventory i on i.user_id=pr.id where p_mode in ('collection','copies')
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

