-- Set coverage summaries. Counts describe database entries, not a manufacturer's full release.
create table if not exists public.collector_set_totals (
 set_id uuid primary key references public.card_sets(id) on delete cascade,
 loaded_count bigint not null default 0 check(loaded_count>=0),
 official_total integer check(official_total>0),
 source_url text, refreshed_at timestamptz not null default now(),
 check ((official_total is null and source_url is null) or
        (official_total is not null and source_url ~ '^https://[^[:space:]]+$'))
);
alter table public.collector_set_totals enable row level security;
revoke all on public.collector_set_totals from public,anon,authenticated;
create or replace function public.refresh_collector_set_totals()
returns jsonb language plpgsql security definer set search_path=public as $$
declare n bigint;
begin
 if not public.is_catalog_admin() then raise exception 'Active Admin Mode required' using errcode='42501';end if;
 insert into public.collector_set_totals(set_id,loaded_count,refreshed_at)
 select s.id,count(c.id),now() from public.card_sets s left join public.cards c on c.card_set_id=s.id
 group by s.id
 on conflict(set_id) do update set loaded_count=excluded.loaded_count,refreshed_at=excluded.refreshed_at;
 get diagnostics n=row_count;
 return jsonb_build_object('sets',n);
end $$;
create or replace function public.admin_set_published_total(p_set_id uuid,p_total integer,p_source text)
returns void language plpgsql security definer set search_path=public as $$
declare n bigint;
begin
 if not public.is_catalog_admin() then raise exception 'Active Admin Mode required' using errcode='42501';end if;
 if not exists(select 1 from public.card_sets where id=p_set_id) then raise exception 'Set not found';end if;
 if p_total is not null and (p_total<1 or p_total>10000000 or p_source is null or p_source !~ '^https://[^[:space:]]+$') then
  raise exception 'A positive total and HTTPS source are required';
 end if;
 select count(*) into n from public.cards where card_set_id=p_set_id;
 if p_total is not null and p_total<n then raise exception 'Published total is below loaded entries; review duplicates or scope';end if;
 insert into public.collector_set_totals(set_id,loaded_count,official_total,source_url,refreshed_at)
 values(p_set_id,n,p_total,case when p_total is null then null else p_source end,now())
 on conflict(set_id) do update set loaded_count=excluded.loaded_count,official_total=excluded.official_total,
 source_url=excluded.source_url,refreshed_at=excluded.refreshed_at;
end $$;
create or replace function public.get_collector_set_totals()
returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('set_id',set_id,'loaded_count',loaded_count,
 'official_total',official_total,'source_url',source_url,'refreshed_at',refreshed_at)) from public.collector_set_totals),'[]'::jsonb);
end $$;
revoke all on function public.refresh_collector_set_totals(),public.admin_set_published_total(uuid,integer,text),public.get_collector_set_totals() from public,anon;
grant execute on function public.refresh_collector_set_totals(),public.admin_set_published_total(uuid,integer,text),public.get_collector_set_totals() to authenticated;
