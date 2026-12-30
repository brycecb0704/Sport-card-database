-- 039: Count first copies and subsequent increases equally. Run after 038.
-- One row per quantity increase keeps bulk additions compact. Revoked cards
-- are excluded until reapproved. Existing high-water marks remain unchanged.
create or replace function public.collector_reward_events(p_user uuid)
returns table(user_id uuid,card_id uuid,earned_at timestamptz,xp integer,qty integer,is_extra boolean)
language sql stable set search_path=public as $$
 select r.user_id,r.card_id,r.earned_at,r.xp,1,false
 from public.collector_card_rewards r where p_user is null or r.user_id=p_user
 union all
 select e.user_id,e.card_id,e.earned_at,r.xp,e.copies,true
 from public.collector_copy_rewards e join public.collector_card_rewards r using(user_id,card_id)
 where p_user is null or e.user_id=p_user;
$$;
revoke all on function public.collector_reward_events(uuid) from public,anon,authenticated;

create or replace function public.collector_weekly_rewards(p_user_id uuid default null)
returns table(user_id uuid,award_key text,xp integer,earned_at timestamptz)
language sql stable set search_path=public as $$
  with ordered as (
    select l.user_id,l.xp,l.earned_at,
      date_trunc('week',l.earned_at at time zone 'UTC') as week_start,
      sum(l.qty) over(partition by l.user_id,date_trunc('week',l.earned_at at time zone 'UTC')
        order by l.earned_at,l.card_id) as n
    from public.collector_reward_events(p_user_id) l
    where p_user_id is null or l.user_id=p_user_id
  ), weekly as (
    select o.user_id,o.week_start,
      min(o.earned_at) filter(where o.n>=3) as three_at,
      min(o.earned_at) filter(where o.n>=10) as ten_at,
      min(o.earned_at) filter(where o.xp>=40) as rare_at
    from ordered o group by o.user_id,o.week_start
  )
  select w.user_id,v.award_key,v.xp,v.completed_at
  from weekly w cross join lateral (values
    ('three_cards'::text,20,w.three_at),('ten_cards'::text,40,w.ten_at),('rare_find'::text,15,w.rare_at)
  ) v(award_key,xp,completed_at)
  where v.completed_at is not null;
$$;

create or replace function public.collector_event_metrics(p_user uuid,p_since timestamptz default null,p_until timestamptz default null)
returns jsonb language sql stable security definer set search_path=public as $$
 with cards as (
   select r.xp,r.qty,r.is_extra,c.* from public.collector_reward_events(p_user) r
   join public.cards c on c.id=r.card_id
   where (p_since is null or r.earned_at>=p_since) and (p_until is null or r.earned_at<p_until)
 )
 select jsonb_build_object(
   'cards',coalesce(sum(qty),0),'base_xp',coalesce(sum(xp::bigint*qty),0),
   'rare',coalesce(sum(qty) filter(where xp>=40),0),
   'rookie',coalesce(sum(qty) filter(where rookie),0),'auto',coalesce(sum(qty) filter(where autographed),0),
   'numbered',coalesce(sum(qty) filter(where numbered),0),'memo',coalesce(sum(qty) filter(where patch or relic),0),
   'insert',coalesce(sum(qty) filter(where insert_card),0),
   'parallel',coalesce(sum(qty) filter(where coalesce(trim(lower(parallel)),'') not in ('','base','base card','regular','standard','unknown','uncertain','unconfirmed')),0),
   'sports',count(distinct sport_id),'sets',count(distinct card_set_id),
   'players',count(distinct (sport_id,lower(trim(name)))),
   'brands',count(distinct nullif(lower(trim(card_brand)),'')),
   'years',count(distinct year_made),
   'extras',coalesce(sum(qty) filter(where is_extra),0))
 from cards;
$$;

-- Both profile views share the same copy counts and milestone calculation.
create or replace function public.collector_public_progress_base(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 if not exists(select 1 from public.profiles where id=p_user_id) then
  raise exception 'Collector not found' using errcode='22023';
 end if;
 with earned as (
  select coalesce(sum(qty),0) n,count(*) filter(where not is_extra) unique_n,
   coalesce(sum(xp::bigint*qty),0) card_xp,
   coalesce(sum(xp::bigint*qty) filter(where is_extra),0) copy_xp,
   coalesce(sum(qty) filter(where xp>=40),0) rare_count,
   coalesce(sum(qty) filter(where earned_at>=week_start),0) weekly_count,
   coalesce(sum(qty) filter(where xp>=40 and earned_at>=week_start),0) weekly_rare_count
  from public.collector_reward_events(p_user_id)
  cross join (select date_trunc('week',now() at time zone 'UTC') at time zone 'UTC' week_start) w
 ), weekly as (
  select coalesce(sum(xp),0) bonus,
    coalesce(sum(xp) filter(where earned_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC'),0) current_bonus
  from public.collector_weekly_rewards(p_user_id)
 )
 select jsonb_build_object('xp',card_xp+public.collector_milestone_xp(n)+bonus,
  'earned_count',n,'rewarded_unique',unique_n,'rare_count',rare_count,'weekly_count',weekly_count,
  'weekly_rare_count',weekly_rare_count,'copy_xp',copy_xp,'rewarded_extra_copies',n-unique_n,
  'milestone_xp',public.collector_milestone_xp(n),'weekly_bonus',bonus,'weekly_current_bonus',current_bonus)
 into result from earned cross join weekly;
 return result;
end $$;

create or replace function public.collector_game_state_base()
returns jsonb language sql stable security definer set search_path=public as $$
 with active as (
    select count(*) as n,count(*) filter(where not public.collector_card_eligible(c) and not c.game_catalog_blocked) as pending,
      count(*) filter(where c.game_catalog_blocked) as blocked
    from public.card_ownership o join public.cards c on c.id=o.card_id
    where o.user_id=auth.uid() and o.quantity>0 and o.possession in ('Collection','For Sale')
 )
 select public.collector_public_progress_base(auth.uid())||jsonb_build_object(
    'week_ends_at',(date_trunc('week',now() at time zone 'UTC')+interval '7 days') at time zone 'UTC',
    'active_count',active.n,'pending_count',active.pending,'blocked_count',active.blocked,
    'recent',coalesce((select jsonb_agg(to_jsonb(r) order by r.earned_at desc) from (
      select c.name,c.year_made,c.card_number,c.parallel,l.xp,l.qty,l.earned_at
      from public.collector_reward_events(auth.uid()) l join public.cards c on c.id=l.card_id
      order by l.earned_at desc,l.card_id limit 8
    ) r),'[]'::jsonb))
 from active where auth.uid() is not null;
$$;

-- Attribute each threshold to the period when it was crossed, even when
-- one quantity increase crosses several milestones.
create or replace function public.collector_xp_period_total(p_user uuid,p_start date)
returns bigint language sql stable security definer set search_path=public as $$
 with cutoff as (select p_start::timestamp at time zone 'UTC' t),
 points as (
  select coalesce(sum(xp::bigint*qty) filter(where earned_at>=t),0) card_xp,
    coalesce(sum(qty),0) total,coalesce(sum(qty) filter(where earned_at<t),0) prior_qty
  from public.collector_reward_events(p_user),cutoff
 ), events(points,earned_at) as (
  select w.xp::bigint,w.earned_at from public.collector_weekly_rewards(p_user) w union all
  select b.xp::bigint,b.earned_at from public.collector_bonus_awards b where b.user_id=p_user union all
  select a.xp::bigint,a.earned_at from public.collector_contest_awards a where a.user_id=p_user
 )
 select card_xp+public.collector_milestone_xp(total)-public.collector_milestone_xp(prior_qty)
   +(select coalesce(sum(e.points),0) from events e,cutoff c where e.earned_at>=c.t)
 from points;
$$;

-- Count owned quantities toward card goals. Variety goals still measure
-- separate people, sets, players, sports, brands and years.
create or replace function public.collector_community_achievement_catalog()
returns table(code text,label text,description text,metric text,target integer,xp integer)
language sql immutable set search_path=public as $$
 select * from (values
 ('profile','Profile Ready','Add a display name and a bio of at least 10 characters.','profile',1,25),
 ('visit1','First Visit','Visit another collector’s profile.','visits',1,15),
 ('visit2','Collector Explorer','Visit 2 different collectors’ profiles.','visits',2,30),
 ('visit3','Community Regular','Visit 3 different collectors’ profiles.','visits',3,50),
 ('visit4','Community Guide','Visit 4 different collectors’ profiles.','visits',4,75),
 ('shared1','Common Ground','Own a card also owned by another collector.','shared',1,25),
 ('shared5','Shared Favorites','Own 5 card copies also owned by others.','shared',5,50),
 ('shared15','Community Curator','Own 15 card copies also owned by others.','shared',15,100),
 ('shared50','Shared Collection','Own 50 card copies also owned by others.','shared',50,250),
 ('people2','First Community','Participate in a community with 2 active collectors.','collectors',2,25),
 ('people5','Growing Community','Participate in a community with 5 active collectors.','collectors',5,75),
 ('cards50','Community 50','Participate in a community with 50 card copies.','community_cards',50,50),
 ('cards250','Community 250','Participate in a community with 250 card copies.','community_cards',250,125),
 ('cards1000','Community 1000','Participate in a community with 1,000 card copies.','community_cards',1000,300),
 ('shared2','Shared Cards 2','Own 2 card copies also owned by another collector.','shared',2,30),
 ('shared3','Shared Cards 3','Own 3 card copies also owned by another collector.','shared',3,40),
 ('shared10','Shared Cards 10','Own 10 card copies also owned by another collector.','shared',10,75),
 ('shared25','Shared Cards 25','Own 25 card copies also owned by another collector.','shared',25,150),
 ('shared75','Shared Cards 75','Own 75 card copies also owned by another collector.','shared',75,350),
 ('shared100','Shared Cards 100','Own 100 card copies also owned by another collector.','shared',100,500),
 ('shared250','Shared Cards 250','Own 250 card copies also owned by another collector.','shared',250,1000),
 ('shared500','Shared Cards 500','Own 500 card copies also owned by another collector.','shared',500,2000),
 ('cards10','Community Cards 10','Participate in a community owning 10 card copies.','community_cards',10,20),
 ('cards25','Community Cards 25','Participate in a community owning 25 card copies.','community_cards',25,35),
 ('cards75','Community Cards 75','Participate in a community owning 75 card copies.','community_cards',75,60),
 ('cards100','Community Cards 100','Participate in a community owning 100 card copies.','community_cards',100,75),
 ('cards150','Community Cards 150','Participate in a community owning 150 card copies.','community_cards',150,90),
 ('cards500','Community Cards 500','Participate in a community owning 500 card copies.','community_cards',500,175),
 ('cards750','Community Cards 750','Participate in a community owning 750 card copies.','community_cards',750,225),
 ('cards1500','Community Cards 1,500','Participate in a community owning 1,500 card copies.','community_cards',1500,400),
 ('cards2500','Community Cards 2,500','Participate in a community owning 2,500 card copies.','community_cards',2500,600),
 ('cards5000','Community Cards 5,000','Participate in a community owning 5,000 card copies.','community_cards',5000,1000),
 ('cards10000','Community Cards 10,000','Participate in a community owning 10,000 card copies.','community_cards',10000,1500),
 ('people3','Community Collectors 3','Participate in a community with 3 active collectors.','collectors',3,40),
 ('people4','Community Collectors 4','Participate in a community with 4 active collectors.','collectors',4,55),
 ('people10','Community Collectors 10','Participate in a community with 10 active collectors.','collectors',10,125),
 ('people15','Community Collectors 15','Participate in a community with 15 active collectors.','collectors',15,175),
 ('people25','Community Collectors 25','Participate in a community with 25 active collectors.','collectors',25,250),
 ('people50','Community Collectors 50','Participate in a community with 50 active collectors.','collectors',50,500),
 ('copies25','Community Copies 25','Participate in a community owning 25 total copies.','community_copies',25,25),
 ('copies100','Community Copies 100','Participate in a community owning 100 total copies.','community_copies',100,50),
 ('copies500','Community Copies 500','Participate in a community owning 500 total copies.','community_copies',500,125),
 ('copies1000','Community Copies 1,000','Participate in a community owning 1,000 total copies.','community_copies',1000,200),
 ('copies2500','Community Copies 2,500','Participate in a community owning 2,500 total copies.','community_copies',2500,400),
 ('copies5000','Community Copies 5,000','Participate in a community owning 5,000 total copies.','community_copies',5000,750),
 ('copies10000','Community Copies 10,000','Participate in a community owning 10,000 total copies.','community_copies',10000,1200),
 ('copies25000','Community Copies 25,000','Participate in a community owning 25,000 total copies.','community_copies',25000,2000),
 ('sets5','Community Sets 5','Participate in a community collecting cards from 5 distinct sets.','community_sets',5,25),
 ('sets10','Community Sets 10','Participate in a community collecting cards from 10 distinct sets.','community_sets',10,40),
 ('sets25','Community Sets 25','Participate in a community collecting cards from 25 distinct sets.','community_sets',25,75),
 ('sets50','Community Sets 50','Participate in a community collecting cards from 50 distinct sets.','community_sets',50,125),
 ('sets100','Community Sets 100','Participate in a community collecting cards from 100 distinct sets.','community_sets',100,225),
 ('sets250','Community Sets 250','Participate in a community collecting cards from 250 distinct sets.','community_sets',250,500),
 ('sets500','Community Sets 500','Participate in a community collecting cards from 500 distinct sets.','community_sets',500,900),
 ('sports2','Community Sports 2','Participate in a community collecting cards from 2 sports.','community_sports',2,25),
 ('sports3','Community Sports 3','Participate in a community collecting cards from 3 sports.','community_sports',3,40),
 ('sports5','Community Sports 5','Participate in a community collecting cards from 5 sports.','community_sports',5,75),
 ('sports8','Community Sports 8','Participate in a community collecting cards from 8 sports.','community_sports',8,150),
 ('partners2','Shared With 2 Collectors','Own cards in common with 2 different collectors.','shared_collectors',2,35),
 ('partners3','Shared With 3 Collectors','Own cards in common with 3 different collectors.','shared_collectors',3,60),
 ('partners4','Shared With 4 Collectors','Own cards in common with 4 different collectors.','shared_collectors',4,90),
 ('partners5','Shared With 5 Collectors','Own cards in common with 5 different collectors.','shared_collectors',5,125),
 ('partners10','Shared With 10 Collectors','Own cards in common with 10 different collectors.','shared_collectors',10,250),
 ('partners25','Shared With 25 Collectors','Own cards in common with 25 different collectors.','shared_collectors',25,600)
 ) t(code,label,description,metric,target,xp);
$$;
create or replace function public.collector_community_metrics(p_user uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 with active as materialized (
   select user_id,card_id,quantity from public.card_ownership
   where quantity>0 and possession in ('Collection','For Sale')
 ), mine as (select card_id,quantity from active where user_id=p_user),
 shared as (select coalesce(sum(m.quantity),0) n from mine m where exists(
   select 1 from active a where a.card_id=m.card_id and a.user_id<>p_user))
 select jsonb_build_object(
  'profile',case when exists(select 1 from public.profiles where id=p_user
    and length(trim(coalesce(display_name,'')))>0 and length(trim(coalesce(bio,'')))>=10) then 1 else 0 end,
  'visits',(select count(*) from public.collector_community_visits where user_id=p_user),
  'shared',(select n from shared),'owned',(select coalesce(sum(quantity),0) from mine),
  'shared_collectors',(select count(distinct a.user_id) from active a
    where a.user_id<>p_user and exists(select 1 from mine m where m.card_id=a.card_id)),
  'collectors',(select count(distinct user_id) from active),
  'community_cards',(select coalesce(sum(quantity),0) from active),
  'community_copies',(select coalesce(sum(quantity),0) from active),
  'community_sets',(select count(distinct c.card_set_id) from active a join public.cards c on c.id=a.card_id),
  'community_sports',(select count(distinct c.sport_id) from active a join public.cards c on c.id=a.card_id));
$$;

create or replace function public.collector_game_leaderboard(
  p_mode text default 'xp', p_subject text default '', p_period text default 'all', p_query text default ''
) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
  period_start date;
  output jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
  if p_mode not in ('xp','collection','copies','cards','players','player_cards','card_collectors','player_collectors') then
    raise exception 'Invalid leaderboard';
  end if;
  if p_period not in ('all','week','month') then raise exception 'Invalid period'; end if;
  if length(coalesce(p_query,''))>100 then raise exception 'Search too long'; end if;
  if p_mode='xp' then
    select starts_on into strict period_start from public.collector_xp_periods()
      where period_kind=case coalesce(p_period,'all') when 'all' then 'lifetime' else p_period end;
    with counts as (
      select user_id,sum(qty) n from public.collector_reward_events(null)
      where earned_at >= (period_start::timestamp at time zone 'UTC') group by user_id
    ), scores as materialized (
      select p.id,coalesce(nullif(p.display_name,''),p.username,'Collector') label,
        public.collector_xp_period_total(p.id,period_start) score,coalesce(c.n,0) n
      from public.profiles p left join counts c on c.user_id=p.id
    ), ranked as (
      select *,dense_rank() over(order by score desc) r,
        row_number() over(order by score desc,label,id) pos from scores
    )
    select coalesce(jsonb_agg(jsonb_build_object('key',id,'label',label,'score',score,
      'rank',r,'is_me',id=auth.uid(),'detail',n||case when n=1 then ' rewarded copy' else ' rewarded copies' end)
      order by pos),'[]'::jsonb) into output from ranked where pos<=100 or id=auth.uid();
    return output;
  end if;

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
  ), user_scores(user_id,score,detail) as (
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
revoke all on function public.collector_game_leaderboard(text,text,text,text) from public, anon;
grant execute on function public.collector_game_leaderboard(text,text,text,text) to authenticated;



-- Apply newly reached achievements to existing collectors once. Weekly
-- and milestone awards are computed directly from the recorded timestamps.
do $$ declare u uuid; begin
 for u in select id from public.profiles loop
  perform public.collector_grant_bonuses(u);
  perform public.collector_grant_community(u);
 end loop;
end $$;
