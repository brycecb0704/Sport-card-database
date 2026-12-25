-- In-place value leaderboard update.
-- Replaces the existing collector_game_leaderboard function; it does not add a second leaderboard RPC.
-- Top Players sums estimated value across every active community-owned copy.
-- Top Cards ranks exact catalog cards by per-copy catalog estimate.
-- Existing XP, collection-size, copy-count, and drilldown modes are preserved.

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
  if p_mode not in ('xp','collection','copies','cards','players','player_cards','card_collectors','player_collectors') then
    raise exception 'Invalid leaderboard';
  end if;
  if p_period not in ('all','week','month') then raise exception 'Invalid period'; end if;
  if length(coalesce(p_query,''))>100 then raise exception 'Search too long'; end if;
  cutoff := case p_period
    when 'week' then date_trunc('week',now() at time zone 'UTC') at time zone 'UTC'
    when 'month' then date_trunc('month',now() at time zone 'UTC') at time zone 'UTC'
    else '-infinity'::timestamptz end;

  with manual_prices as (
    select distinct on(card_id) card_id,estimated_value
    from public.card_prices
    where source='admin_manual' and estimated_value>0
    order by card_id,fetched_at desc
  ), latest_attempt as (
    select distinct on(card_id) card_id,price_note
    from public.card_prices
    where source in ('cardpricer_reference','ebay_active_asking')
      and fetched_at>=now()-interval '30 days'
    order by card_id,fetched_at desc
  ), reference_prices as (
    select distinct on(card_id) card_id,estimated_value
    from public.card_prices
    where source='cardpricer_reference' and estimated_value>0
      and fetched_at>=now()-interval '30 days'
    order by card_id,fetched_at desc
  ), active_prices as (
    select distinct on(card_id) card_id,estimated_value
    from public.card_prices
    where source='ebay_active_asking' and estimated_value>0
      and fetched_at>=now()-interval '30 days'
    order by card_id,fetched_at desc
  ), estimates as (
    select c.id as card_id,
      case
        when mp.estimated_value is not null then mp.estimated_value
        when la.price_note like 'Catalog identity needs review:%'
          or la.price_note like 'Catalog identification incomplete:%' then null
        else coalesce(rp.estimated_value,ap.estimated_value)
      end as estimated_value
    from public.cards c
    left join manual_prices mp on mp.card_id=c.id
    left join latest_attempt la on la.card_id=c.id
    left join reference_prices rp on rp.card_id=c.id
    left join active_prices ap on ap.card_id=c.id
  ), inventory as (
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
  ), community_inventory as (
    select o.user_id,o.card_id,o.quantity,c.name,c.year_made,c.card_number,
      c.card_series,c.card_brand,c.parallel,c.verified,c.game_catalog_trusted,
      coalesce(nullif(trim(p.name),''),c.name) as player_name,
      coalesce(c.player_id::text,
        coalesce(c.sport_id::text,'unknown')||':'||
        lower(trim(coalesce(nullif(trim(p.name),''),c.name)))) as player_key,
      coalesce(s.name,'Unknown sport') as sport,
      coalesce(e.estimated_value,0)::numeric as estimate
    from public.card_ownership o
    join public.cards c on c.id=o.card_id
    left join public.players p on p.id=c.player_id
    left join public.sports s on s.id=c.sport_id
    left join estimates e on e.card_id=c.id
    where o.quantity>0 and o.possession in ('Collection','For Sale')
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
    select a.card_id::text,a.name,concat_ws(' · ',
        a.year_made::text,nullif(a.card_brand,''),nullif(a.card_series,''),
        case when nullif(trim(a.card_number),'') is not null then '#'||trim(a.card_number) end,
        nullif(a.parallel,''),sum(a.quantity)::text||' community copies',
        count(distinct a.user_id)::text||' collectors',
        case when a.verified then 'Verified' when a.game_catalog_trusted then 'Master catalog' else 'Unverified catalog entry' end),
      max(a.estimate)::numeric,false
      from community_inventory a where p_mode='cards'
      group by a.card_id,a.name,a.year_made,a.card_brand,a.card_series,a.card_number,a.parallel,a.verified,a.game_catalog_trusted
      having max(a.estimate)>0
    union all
    select a.player_key,min(a.player_name),
      min(a.sport)||' · '||count(distinct a.card_id)::text||' variants · '||
        sum(a.quantity)::text||' community copies · '||count(distinct a.user_id)::text||' collectors',
      sum(a.estimate*a.quantity)::numeric,false
      from community_inventory a where p_mode='players'
      group by a.player_key
      having sum(a.estimate*a.quantity)>0
    union all
    select a.card_id::text,a.name,concat_ws(' · ',
        a.year_made::text,nullif(a.card_brand,''),nullif(a.card_series,''),
        case when nullif(trim(a.card_number),'') is not null then '#'||trim(a.card_number) end,
        nullif(a.parallel,''),sum(a.quantity)::text||' community copies',
        count(distinct a.user_id)::text||' collectors'),
      sum(a.estimate*a.quantity)::numeric,false
      from community_inventory a
      where p_mode='player_cards' and a.player_key=p_subject
      group by a.card_id,a.name,a.year_made,a.card_brand,a.card_series,
        a.card_number,a.parallel
      having sum(a.estimate*a.quantity)>0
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
-- Clean up the temporary separate function from the earlier draft, if it was installed.
drop function if exists public.collector_value_leaderboard(text,text);
revoke all on function public.collector_game_leaderboard(text,text,text,text) from public, anon;
grant execute on function public.collector_game_leaderboard(text,text,text,text) to authenticated;

