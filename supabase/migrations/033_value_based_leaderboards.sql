-- Value-based Game Center leaderboards.
-- Top Players sums current shared catalog estimates across every active community-owned copy.
-- Top Cards ranks each exact card by its current per-copy estimate.
-- Purchase costs, notes, and other private ownership fields are never returned.

create or replace function public.collector_value_leaderboard(
  p_mode text default 'players',
  p_query text default ''
) returns jsonb
language plpgsql
stable
security definer
set search_path=public
as $$
declare
  output jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode='42501';
  end if;
  if p_mode not in ('cards','players') then
    raise exception 'Invalid value leaderboard';
  end if;
  if length(coalesce(p_query,''))>100 then
    raise exception 'Search too long';
  end if;

  with manual_prices as (
    select card_id,estimated_value
    from public.card_prices
    where source='admin_manual' and estimated_value>0
  ),
  latest_attempt as (
    select distinct on(card_id) card_id,price_note
    from public.card_prices
    where source in ('cardpricer_reference','ebay_active_asking')
      and fetched_at>=now()-interval '30 days'
    order by card_id,fetched_at desc
  ),
  reference_prices as (
    select card_id,estimated_value
    from public.card_prices
    where source='cardpricer_reference'
      and estimated_value>0
      and fetched_at>=now()-interval '30 days'
  ),
  active_prices as (
    select card_id,estimated_value
    from public.card_prices
    where source='ebay_active_asking'
      and estimated_value>0
      and fetched_at>=now()-interval '30 days'
  ),
  estimates as (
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
  ),
  community_inventory as (
    select o.user_id,o.card_id,o.quantity,
      c.name,c.year_made,c.card_number,c.card_series,c.card_brand,c.parallel,
      c.verified,c.game_catalog_trusted,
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
    where o.quantity>0
      and o.possession in ('Collection','For Sale')
  ),
  results as (
    select i.player_key as key,
      min(i.player_name) as label,
      min(i.sport)||' · '||count(distinct i.card_id)::text||' variants · '||
        sum(i.quantity)::text||' community copies · '||
        count(distinct i.user_id)::text||' collectors' as detail,
      sum(i.estimate*i.quantity)::numeric as score,
      false as is_me
    from community_inventory i
    where p_mode='players'
    group by i.player_key
    having sum(i.estimate*i.quantity)>0

    union all

    select i.card_id::text as key,
      i.name as label,
      concat_ws(' · ',
        i.year_made::text,
        nullif(i.card_brand,''),
        nullif(i.card_series,''),
        case when nullif(trim(i.card_number),'') is not null then '#'||trim(i.card_number) end,
        nullif(i.parallel,''),
        sum(i.quantity)::text||' community copies',
        count(distinct i.user_id)::text||' collectors',
        case when i.verified then 'Verified'
             when i.game_catalog_trusted then 'Master catalog'
             else 'Unverified catalog entry' end
      ) as detail,
      max(i.estimate)::numeric as score,
      false as is_me
    from community_inventory i
    where p_mode='cards'
    group by i.card_id,i.name,i.year_made,i.card_brand,i.card_series,
      i.card_number,i.parallel,i.verified,i.game_catalog_trusted
    having max(i.estimate)>0
  ),
  matching as (
    select r.*,
      dense_rank() over(order by r.score desc) as rank,
      row_number() over(order by r.score desc,r.label,r.key) as row_no
    from results r
    where trim(coalesce(p_query,''))=''
      or position(lower(trim(p_query)) in lower(r.label||' '||r.detail))>0
  )
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'key',key,'label',label,'detail',detail,'score',score,
      'is_me',is_me,'rank',rank
    ) order by row_no),
    '[]'::jsonb
  )
  into output
  from matching
  where row_no<=100;

  return output;
end;
$$;

revoke all on function public.collector_value_leaderboard(text,text) from public,anon;
grant execute on function public.collector_value_leaderboard(text,text) to authenticated;
