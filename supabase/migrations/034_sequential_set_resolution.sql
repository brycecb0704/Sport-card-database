-- Ordered set resolution for entered cards.
-- Existing catalog sets are searched first; a new unverified set is created only
-- when the authenticated add-card flow has not found an official catalog match.
create or replace function public.find_or_create_card_set(
  p_name text,
  p_year integer,
  p_sport_name text,
  p_brand text,
  p_series text,
  p_identity_key text,
  p_source_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_sport_id uuid;
  v_set public.card_sets;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required to add a set.';
  end if;
  if v_name is null or nullif(trim(coalesce(p_identity_key, '')), '') is null then
    raise exception 'A set name and identity are required.';
  end if;

  -- Resolve the sport before matching so identical names in different sports
  -- never collapse into one set.
  select s.id
    into v_sport_id
    from public.sports s
   where lower(trim(s.name)) = lower(trim(coalesce(p_sport_name, '')))
   order by s.id
   limit 1;

  -- Step 1: exact full identity, including the official set name.
  select cs.*
    into v_set
    from public.card_sets cs
   where cs.identity_key = trim(p_identity_key)
   limit 1;
  if found then
    return to_jsonb(v_set);
  end if;

  -- Step 2: exact structured match. This also reuses an existing set if its
  -- identity key was created by an older app version.
  if v_sport_id is not null then
    select cs.*
      into v_set
      from public.card_sets cs
     where cs.sport_id = v_sport_id
       and cs.year is not distinct from p_year
       and lower(trim(coalesce(cs.brand, ''))) = lower(trim(coalesce(p_brand, '')))
       and lower(trim(coalesce(cs.series, ''))) = lower(trim(coalesce(p_series, '')))
       and lower(trim(cs.name)) = lower(trim(v_name))
     order by cs.verified desc, cs.created_at asc
     limit 1;
    if found then
      return to_jsonb(v_set);
    end if;
  end if;

  -- Step 3: create a distinct unverified catalog set. The browser has already
  -- searched the official set list using the same sport/year/brand/series and
  -- normalized title before calling this function.
  insert into public.card_sets (
    name, year, sport_id, brand, series, source, source_url, verified,
    identity_key, created_by
  )
  values (
    v_name, p_year, v_sport_id, nullif(trim(coalesce(p_brand, '')), ''),
    nullif(trim(coalesce(p_series, '')), ''), 'Collector Added',
    nullif(trim(coalesce(p_source_url, '')), ''), false,
    trim(p_identity_key), auth.uid()
  )
  on conflict (identity_key) do nothing;

  select cs.*
    into v_set
    from public.card_sets cs
   where cs.identity_key = trim(p_identity_key)
   limit 1;

  if not found then
    raise exception 'Could not create or find the card set.';
  end if;

  return to_jsonb(v_set);
end;
$$;

revoke all on function public.find_or_create_card_set(text, integer, text, text, text, text, text) from public, anon;
grant execute on function public.find_or_create_card_set(text, integer, text, text, text, text, text) to authenticated;
