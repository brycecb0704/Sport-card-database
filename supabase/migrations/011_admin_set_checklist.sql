-- Import a reviewed checklist into an existing missing-set request.
-- Apply after 009/010. The administrator supplies the licensed/authorized source.
-- No ownership rows are created, and existing verified records are not overwritten.
create or replace function public.checklist_norm(v text)
returns text language sql immutable set search_path=public as $$
 select lower(regexp_replace(trim(coalesce(v,'')),'[[:space:]]+',' ','g'));
$$;
create or replace function public.checklist_parallel(v text)
returns text language sql immutable set search_path=public as $$
 select case when public.checklist_norm(v) in ('base','base card','regular','standard') then '' else public.checklist_norm(v) end;
$$;
create or replace function public.admin_import_set_checklist(p_set_id uuid,p_source_url text,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 s public.card_sets%rowtype;
 row_data jsonb;
 existing public.cards%rowtype;
 candidate public.cards%rowtype;
 card_name text;
 number_text text;
 parallel_text text;
 variant_text text;
 run integer;
 serial_key text;
 identity text;
 flag text;
 inserted integer:=0;
 confirmed integer:=0;
 unchanged integer:=0;
 row_number integer:=0;
 seen text[]:=array[]::text[];
begin
 if not public.is_catalog_admin() then raise exception 'Admin access required' using errcode='42501';end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'Checklist must be a JSON array';end if;
 if jsonb_array_length(p_rows)<1 or jsonb_array_length(p_rows)>100 then raise exception 'Import 1–100 rows per batch';end if;
 if p_source_url is null or p_source_url !~* '^https://[^[:space:]]+$' or length(p_source_url)>1000 then raise exception 'Provide the HTTPS checklist source URL';end if;
 select * into s from public.card_sets where id=p_set_id for update;
 if not found then raise exception 'Set not found';end if;
 if s.source is distinct from 'AI identified (unverified)' then raise exception 'This importer is for missing AI-discovered sets only';end if;
 if s.sport_id is null or s.year is null or nullif(trim(s.brand),'') is null or nullif(trim(s.name),'') is null then
  raise exception 'Set identity needs sport, year, brand and name before importing';
 end if;
 if not exists(select 1 from public.support_requests r where r.card_set_id=s.id and r.category='missing_set_review' and r.status in ('open','in_review')) then
  raise exception 'An open missing-set review request is required';
 end if;
 if exists(select 1 from public.card_sets x where x.id<>s.id and x.sport_id=s.sport_id and x.year=s.year
  and public.checklist_norm(x.name)=public.checklist_norm(s.name)
  and public.checklist_norm(x.brand)=public.checklist_norm(s.brand)
  and public.checklist_norm(coalesce(nullif(x.series,''),x.name))=public.checklist_norm(coalesce(nullif(s.series,''),s.name))) then
  raise exception 'Another database set has the same identity. Reconcile sets before importing';
 end if;
 for row_data in select value from jsonb_array_elements(p_rows) loop
  row_number:=row_number+1;
  if jsonb_typeof(row_data)<>'object' then raise exception 'Row % is not an object',row_number;end if;
  if not (row_data ? 'parallel') or jsonb_typeof(row_data->'parallel') not in ('string','null') then raise exception 'Row % requires explicit parallel (blank for base)',row_number;end if;
  card_name:=trim(coalesce(row_data->>'name',''));
  number_text:=trim(regexp_replace(trim(coalesce(row_data->>'card_number','')),'^#[[:space:]]*',''));
  parallel_text:=trim(coalesce(row_data->>'parallel',''));
  if public.checklist_parallel(parallel_text)='' then parallel_text:='';end if;
  variant_text:=trim(coalesce(row_data->>'variant_type',''));
  if length(card_name)<2 or length(card_name)>120 or length(number_text)<1 or length(number_text)>36
    or length(parallel_text)>80 or length(variant_text)>80 then raise exception 'Row % has invalid name, card number, parallel or variant',row_number;end if;
  if public.checklist_norm(parallel_text||' '||variant_text)~'(^|[^a-z])(unknown|uncertain|unconfirmed|ambiguous)([^a-z]|$)' then raise exception 'Row % has unresolved variant identity',row_number;end if;
  run:=null;
  if nullif(row_data->>'print_run','') is not null then
   if (row_data->>'print_run')!~'^[1-9][0-9]{0,9}$' then raise exception 'Row % has invalid print run',row_number;end if;
   if (row_data->>'print_run')::numeric>2147483647 then raise exception 'Row % has invalid print run',row_number;end if;
   run:=(row_data->>'print_run')::integer;
  end if;
  foreach flag in array array['rookie','numbered','autographed','relic','patch','insert_card','short_print','variation'] loop
   if row_data ? flag and jsonb_typeof(row_data->flag)<>'boolean' then raise exception 'Row %: % must be true or false',row_number,flag;end if;
  end loop;
  -- Identity includes the card number, parallel, explicit variant and print run.
  serial_key:=jsonb_build_array(s.id,public.checklist_norm(card_name),public.checklist_norm(number_text),
    public.checklist_parallel(parallel_text),public.checklist_norm(variant_text),run)::text;
  if serial_key=any(seen) then raise exception 'Duplicate checklist row %',row_number;end if;
  seen:=array_append(seen,serial_key);
  identity:='checklist:'||md5(serial_key);
  existing:=null;
  -- Reject ambiguous existing rows rather than creating another copy or guessing.
  for candidate in select * from public.cards c where c.card_set_id=s.id
    and public.checklist_norm(regexp_replace(trim(coalesce(c.card_number,'')),'^#[[:space:]]*',''))=public.checklist_norm(number_text)
    and public.checklist_parallel(c.parallel)=public.checklist_parallel(parallel_text)
  loop
   if candidate.print_run is distinct from run and candidate.print_run is not null and run is not null then continue;end if;
   if public.checklist_norm(candidate.variant_type)<>public.checklist_norm(variant_text)
     and public.checklist_norm(candidate.variant_type)<>'' and public.checklist_norm(variant_text)<>'' then continue;end if;
   if public.checklist_norm(candidate.name)<>public.checklist_norm(card_name)
    or candidate.print_run is distinct from run
    or public.checklist_norm(candidate.variant_type)<>public.checklist_norm(variant_text)
    or existing.id is not null then
    raise exception 'Row % conflicts with an existing card; review card # % before importing',row_number,number_text;
   end if;
   existing:=candidate;
  end loop;
  if existing.id is not null then
   if existing.game_catalog_blocked then raise exception 'Row % matches a card excluded from competition',row_number;end if;
   if existing.verified or existing.game_catalog_trusted then unchanged:=unchanged+1;continue;end if;
   update public.cards set verified=true,source_url=p_source_url,
    rookie=coalesce((row_data->>'rookie')::boolean,false),
    numbered=coalesce((row_data->>'numbered')::boolean,false) or run is not null,
    autographed=coalesce((row_data->>'autographed')::boolean,false),
    relic=coalesce((row_data->>'relic')::boolean,false),patch=coalesce((row_data->>'patch')::boolean,false),
    insert_card=coalesce((row_data->>'insert_card')::boolean,false),
    short_print=coalesce((row_data->>'short_print')::boolean,false),variation=coalesce((row_data->>'variation')::boolean,false)
   where id=existing.id;
   confirmed:=confirmed+1;
  else
   insert into public.cards(card_id,name,card_number,card_set_id,sport_id,year_made,card_brand,card_series,
     parallel,variant_type,print_run,numbered,rookie,autographed,relic,patch,insert_card,short_print,variation,
     identity_key,source,source_url,verified,created_by)
   values('checklist-'||md5(serial_key),card_name,number_text,s.id,s.sport_id,s.year,s.brand,coalesce(nullif(s.series,''),s.name),
     nullif(parallel_text,''),nullif(variant_text,''),run,coalesce((row_data->>'numbered')::boolean,false) or run is not null,
     coalesce((row_data->>'rookie')::boolean,false),coalesce((row_data->>'autographed')::boolean,false),
     coalesce((row_data->>'relic')::boolean,false),coalesce((row_data->>'patch')::boolean,false),
     coalesce((row_data->>'insert_card')::boolean,false),coalesce((row_data->>'short_print')::boolean,false),
     coalesce((row_data->>'variation')::boolean,false),identity,'Admin checklist import',p_source_url,true,auth.uid());
   inserted:=inserted+1;
  end if;
 end loop;
 return jsonb_build_object('inserted',inserted,'confirmed',confirmed,'unchanged',unchanged,'processed',row_number);
end $$;
revoke all on function public.admin_import_set_checklist(uuid,text,jsonb) from public,anon;
grant execute on function public.admin_import_set_checklist(uuid,text,jsonb) to authenticated;
