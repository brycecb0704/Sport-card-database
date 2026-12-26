-- Admin-triggered repeatable repair for existing catalog team links.
-- Known aliases are relinked; unmatched values stay visible for manual review.
begin;

create or replace function public.admin_reconcile_catalog_teams()
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_scanned integer := 0;
  v_fixed integer := 0;
  v_queued integer := 0;
  v_unassigned integer := 0;
begin
  if not public.is_catalog_admin() then
    raise exception 'Enable Admin Mode' using errcode='42501';
  end if;

  select count(*) into v_scanned from public.cards;

  -- Preserve every unrecognized source label before clearing a bad team link.
  insert into public.team_reconciliation_queue
    (card_id,previous_team_id,raw_team_name,sport_id,original_card_updated_at)
  select c.id,c.team_id,t.name,c.sport_id,c.updated_at
  from public.cards c
  join public.teams t on t.id=c.team_id
  where public.canonical_team_name(c.sport_id,t.name) is null
  on conflict (card_id) do update set
    previous_team_id=excluded.previous_team_id,
    raw_team_name=excluded.raw_team_name,
    sport_id=excluded.sport_id,
    original_card_updated_at=excluded.original_card_updated_at,
    status='pending',
    resolved_at=null;

  -- Repoint recognized aliases (old names, abbreviations, OCR with a card
  -- number prefix) to the one canonical team row for that sport.
  with resolved as (
    select c.id as card_row_id,target.id as new_team_id
    from public.cards c
    join public.teams old_team on old_team.id=c.team_id
    join public.teams target
      on target.sport_id=c.sport_id
     and target.name=public.canonical_team_name(c.sport_id,old_team.name)
    where public.canonical_team_name(c.sport_id,old_team.name) is not null
      and c.team_id is distinct from target.id
  ), updated as (
    update public.cards c set team_id=r.new_team_id
    from resolved r
    where c.id=r.card_row_id
    returning c.id
  )
  select count(*) into v_fixed from updated;

  -- Uncertain data is detached from the live team relationship, but its
  -- original label and card reference remain in the admin queue.
  with detached as (
    update public.cards c set team_id=null
    from public.teams t
    where t.id=c.team_id
      and public.canonical_team_name(c.sport_id,t.name) is null
    returning c.id
  )
  select count(*) into v_unassigned from detached;

  select count(*) into v_queued
  from public.team_reconciliation_queue q
  where q.status='pending';

  insert into public.admin_workspace_events(actor,action,summary)
  values(auth.uid(),'Team baseline rescan',
    'Scanned '||v_scanned||' catalog cards; corrected '||v_fixed||
    '; sent '||v_queued||' unmatched team labels to review.');

  return jsonb_build_object(
    'scanned',v_scanned,
    'corrected',v_fixed,
    'unmatched',v_queued,
    'detached_now',v_unassigned
  );
end;
$$;

revoke all on function public.admin_reconcile_catalog_teams() from public,anon;
grant execute on function public.admin_reconcile_catalog_teams() to authenticated;

commit;
