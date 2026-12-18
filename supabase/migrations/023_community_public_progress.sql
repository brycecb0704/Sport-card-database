-- Public aggregate statistics for signed-in community members.
-- No ownership notes, purchase costs, private prices or individual reward events are returned.
create or replace function public.collector_public_progress(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 if not exists(select 1 from public.profiles where id=p_user_id) then
  raise exception 'Collector not found' using errcode='22023';
 end if;
 with earned as (
  select count(*) n,coalesce(sum(xp),0) base_xp,count(*) filter(where xp>=40) rare_count,
   count(*) filter(where earned_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC') weekly_count,
   count(*) filter(where xp>=40 and earned_at>=date_trunc('week',now() at time zone 'UTC') at time zone 'UTC') weekly_rare_count
  from public.collector_card_rewards where user_id=p_user_id
 ), copies as (
  select coalesce(sum(e.copies::bigint*r.xp),0) xp,coalesce(sum(e.copies),0) n
  from public.collector_copy_rewards e join public.collector_card_rewards r using(user_id,card_id)
  where e.user_id=p_user_id
 ), weekly as (
  select coalesce(sum(xp),0) bonus from public.collector_weekly_rewards(p_user_id)
 )
 select jsonb_build_object('xp',earned.base_xp+copies.xp+public.collector_milestone_xp(earned.n)+weekly.bonus,
  'rewarded_unique',earned.n,'rare_count',earned.rare_count,'weekly_count',earned.weekly_count,
  'weekly_rare_count',earned.weekly_rare_count,'copy_xp',copies.xp,'rewarded_extra_copies',copies.n,
  'milestone_xp',public.collector_milestone_xp(earned.n),'weekly_bonus',weekly.bonus)
 into result from earned cross join copies cross join weekly;
 return result;
end $$;
revoke all on function public.collector_public_progress(uuid) from public,anon;
grant execute on function public.collector_public_progress(uuid) to authenticated;
