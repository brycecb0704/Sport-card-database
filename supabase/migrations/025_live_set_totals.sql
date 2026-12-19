-- Run after 024. Seed every set immediately and read current counts on each refresh.
insert into public.collector_set_totals(set_id,loaded_count,refreshed_at)
select s.id,count(c.id),now() from public.card_sets s left join public.cards c on c.card_set_id=s.id
group by s.id
on conflict(set_id) do update set loaded_count=excluded.loaded_count,refreshed_at=excluded.refreshed_at;

create or replace function public.get_collector_set_totals()
returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 return coalesce((
  select jsonb_agg(jsonb_build_object('set_id',s.id,'loaded_count',s.n,
   'official_total',t.official_total,'source_url',t.source_url,'refreshed_at',now()))
  from (
   select cs.id,count(c.id) n from public.card_sets cs
   left join public.cards c on c.card_set_id=cs.id group by cs.id
  ) s left join public.collector_set_totals t on t.set_id=s.id
 ),'[]'::jsonb);
end $$;
revoke all on function public.get_collector_set_totals() from public,anon;
grant execute on function public.get_collector_set_totals() to authenticated;
