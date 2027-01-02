-- XP medals use the same totals as Home. Existing awards keep their keys.

create or replace function public.collector_grant_xp_goals(p_user uuid)
returns bigint language plpgsql security definer set search_path=public as $$
declare
 p record; g record; k text; awarded bigint:=0; prior bigint;
 scores bigint[]; active bigint[];
begin
 if p_user is null then return 0; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,310031));
 for p in select * from public.collector_xp_periods() loop
  scores[p.ord]:=public.collector_xp_period_total(p_user,p.starts_on);
  active[p.ord]:=public.collector_xp_active_seconds(p_user,p.starts_on);
 end loop;
 -- New bonuses count in every current period. Each successful pass consumes
 -- at least one previously locked goal from the finite catalog.
 loop
  prior:=awarded;
  for g in
   select c.*,w.ord,w.starts_on from public.collector_xp_goal_catalog() c
   join public.collector_xp_periods() w using(period_kind)
   where not exists (select 1 from public.collector_xp_goal_unlocks a
     where a.user_id=p_user and a.period_kind=c.period_kind
       and a.starts_on=w.starts_on and a.code=c.code)
   order by c.target,w.ord
  loop
   if g.target > (case when g.code like 't%' then active[g.ord] else scores[g.ord]+awarded end)
    then continue; end if;
   k:=g.period_kind||':'||g.starts_on::text||':'||g.code;
   insert into public.collector_xp_goal_unlocks(user_id,goal_key,period_kind,starts_on,code,xp)
    values(p_user,k,g.period_kind,g.starts_on,g.code,g.xp) on conflict do nothing;
   if found then
    insert into public.collector_bonus_awards(user_id,award_key,kind,xp)
     values(p_user,'xpgoal:'||k,'achievement',g.xp) on conflict do nothing;
    if found then awarded:=awarded+g.xp; end if;
   end if;
  end loop;
  exit when prior=awarded;
 end loop;
 return awarded;
end $$;

create or replace function public.collector_xp_goal_status()
returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); newly bigint; periods jsonb; pending jsonb;
begin
 if u is null then raise exception 'Sign in required' using errcode='42501';end if;
 -- Settle earned contests before reporting total XP.
 perform public.collector_settle_contests();
 newly:=public.collector_grant_xp_goals(u);
 with totals as materialized (select w.*,public.collector_xp_period_total(u,w.starts_on) score from public.collector_xp_periods() w)
 select jsonb_agg(jsonb_build_object('period',p.period_kind,'starts_on',p.starts_on,'ends_on',p.ends_on,
  'total_xp',p.score,
  'qualifying_xp',p.score,
  'active_seconds',public.collector_xp_active_seconds(u,p.starts_on),
  'goals',(select jsonb_agg(jsonb_build_object('code',g.code,'title',g.title,'target',g.target,
    'xp',g.xp,'ceremony',g.ceremony,'metric',case when g.code like 't%' then 'seconds' else 'total_xp' end,'key',p.period_kind||':'||p.starts_on::text||':'||g.code,
    'unlocked',exists(select 1 from public.collector_xp_goal_unlocks a where a.user_id=u
      and a.goal_key=p.period_kind||':'||p.starts_on::text||':'||g.code))
    order by g.target) from public.collector_xp_goal_catalog() g where g.period_kind=p.period_kind))
  order by p.ord) into periods from totals p;
 select coalesce(jsonb_agg(to_jsonb(a) order by a.earned_at,a.goal_key),'[]'::jsonb) into pending
 from (select x.goal_key,x.period_kind,x.xp,x.earned_at,g.title,g.ceremony
   from public.collector_xp_goal_unlocks x join public.collector_xp_goal_catalog() g on g.code=x.code
   where x.user_id=u and x.acknowledged_at is null order by x.earned_at,x.goal_key limit 30) a;
 return jsonb_build_object('periods',periods,'pending',pending,'awarded_now',newly);
end $$;

-- Reconcile lifetime and open periods only, including bonus-only collectors.
do $$ declare r record; begin
 for r in select id from public.profiles order by id loop
  perform public.collector_grant_xp_goals(r.id);
 end loop;
end $$;
