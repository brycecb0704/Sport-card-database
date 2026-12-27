-- Canonical team baseline and safe reconciliation of existing card links.
-- Recognized aliases are relinked to canonical teams. Unmatched values are
-- retained in an admin review queue before their card team link is cleared.
begin;

create table if not exists public.team_baseline (
  id uuid primary key default gen_random_uuid(),
  sport_id uuid not null references public.sports(id) on delete cascade,
  alias_name text not null,
  alias_key text not null,
  canonical_name text not null,
  created_at timestamptz not null default now(),
  unique (sport_id, alias_key)
);
create index if not exists team_baseline_sport_name_idx on public.team_baseline(sport_id, canonical_name);

create table if not exists public.team_reconciliation_queue (
  card_id uuid primary key references public.cards(id) on delete cascade,
  previous_team_id uuid references public.teams(id) on delete set null,
  raw_team_name text not null,
  sport_id uuid references public.sports(id) on delete set null,
  original_card_updated_at timestamptz,
  status text not null default 'pending' check(status in ('pending','resolved','dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

alter table public.team_baseline enable row level security;
alter table public.team_reconciliation_queue enable row level security;
drop policy if exists "Authenticated users can view canonical team baseline" on public.team_baseline;
create policy "Authenticated users can view canonical team baseline" on public.team_baseline
  for select to authenticated using (true);
drop policy if exists "Catalog admins can review unmatched card teams" on public.team_reconciliation_queue;
create policy "Catalog admins can review unmatched card teams" on public.team_reconciliation_queue
  for select to authenticated using (public.is_catalog_admin());
revoke all on public.team_baseline, public.team_reconciliation_queue from public, anon, authenticated;
grant select on public.team_baseline to authenticated;
grant select on public.team_reconciliation_queue to authenticated;

create or replace function public.team_baseline_key(value text)
returns text language sql immutable parallel safe set search_path=public as $$
  select trim(regexp_replace(lower(coalesce(value,'')), '[^[:alnum:]&]+', ' ', 'g'));
$$;
revoke all on function public.team_baseline_key(text) from public, anon, authenticated;

create or replace function public.canonical_team_name(p_sport_id uuid, p_raw_name text)
returns text language plpgsql stable security definer set search_path=public as $$
declare
  v_key text := public.team_baseline_key(p_raw_name);
  v_name text;
begin
  if p_sport_id is null or v_key = '' then return null; end if;
  select b.canonical_name into v_name
  from public.team_baseline b
  where b.sport_id = p_sport_id and b.alias_key = v_key
  limit 1;
  if v_name is not null then return v_name; end if;
  if v_key !~ '^[[:space:]]*#?[0-9]' then return null; end if;
  with hits as (
    select b.canonical_name, length(b.alias_key) as alias_length
    from public.team_baseline b
    where b.sport_id = p_sport_id
      and length(b.alias_key) >= 4
      and v_key like '%' || b.alias_key || '%'
  ), longest as (
    select max(alias_length) as alias_length from hits
  )
  select min(h.canonical_name) into v_name
  from hits h cross join longest l
  where h.alias_length = l.alias_length
  having count(distinct h.canonical_name) = 1;
  return v_name;
end;
$$;
revoke all on function public.canonical_team_name(uuid,text) from public, anon, authenticated;

insert into public.sports(name)
values ('Baseball'),('Football'),('Basketball'),('Hockey'),('Soccer')
on conflict (name) do nothing;

insert into public.team_baseline(sport_id,alias_name,alias_key,canonical_name)
select s.id, v.alias_name, public.team_baseline_key(v.alias_name), v.canonical_name
from (values
  ('baseball', 'Rockies', 'Colorado Rockies'),
  ('baseball', 'Blue Jays', 'Toronto Blue Jays'),
  ('baseball', 'St. L. Cardinals', 'St. Louis Cardinals'),
  ('football', 'Syracuse Orange', 'Syracuse Orange'),
  ('football', 'Syracuse', 'Syracuse Orange'),
  ('football', 'Wyoming Cowboys', 'Wyoming Cowboys'),
  ('football', 'University of Wyoming', 'Wyoming Cowboys'),
  ('basketball', 'Indiana University', 'Indiana Hoosiers'),
  ('baseball', 'Arizona Diamondbacks', 'Arizona Diamondbacks'),
  ('baseball', 'Atlanta Braves', 'Atlanta Braves'),
  ('baseball', 'Baltimore Orioles', 'Baltimore Orioles'),
  ('baseball', 'Boston Red Sox', 'Boston Red Sox'),
  ('baseball', 'Chicago Cubs', 'Chicago Cubs'),
  ('baseball', 'Chicago White Sox', 'Chicago White Sox'),
  ('baseball', 'Cincinnati Reds', 'Cincinnati Reds'),
  ('baseball', 'Cleveland Guardians', 'Cleveland Guardians'),
  ('baseball', 'Colorado Rockies', 'Colorado Rockies'),
  ('baseball', 'Detroit Tigers', 'Detroit Tigers'),
  ('baseball', 'Houston Astros', 'Houston Astros'),
  ('baseball', 'Kansas City Royals', 'Kansas City Royals'),
  ('baseball', 'Los Angeles Angels', 'Los Angeles Angels'),
  ('baseball', 'Angels', 'Los Angeles Angels'),
  ('baseball', 'Los Angeles Dodgers', 'Los Angeles Dodgers'),
  ('baseball', 'LA Dodgers', 'Los Angeles Dodgers'),
  ('baseball', 'Dodgers', 'Los Angeles Dodgers'),
  ('baseball', 'Miami Marlins', 'Miami Marlins'),
  ('baseball', 'Milwaukee Brewers', 'Milwaukee Brewers'),
  ('baseball', 'Minnesota Twins', 'Minnesota Twins'),
  ('baseball', 'New York Mets', 'New York Mets'),
  ('baseball', 'Mets', 'New York Mets'),
  ('baseball', 'New York Yankees', 'New York Yankees'),
  ('baseball', 'Yankees', 'New York Yankees'),
  ('baseball', 'Oakland Athletics', 'Oakland Athletics'),
  ('baseball', 'Athletics', 'Oakland Athletics'),
  ('baseball', 'Philadelphia Phillies', 'Philadelphia Phillies'),
  ('baseball', 'Pittsburgh Pirates', 'Pittsburgh Pirates'),
  ('baseball', 'San Diego Padres', 'San Diego Padres'),
  ('baseball', 'Padres', 'San Diego Padres'),
  ('baseball', 'San Francisco Giants', 'San Francisco Giants'),
  ('baseball', 'Seattle Mariners', 'Seattle Mariners'),
  ('baseball', 'St Louis Cardinals', 'St. Louis Cardinals'),
  ('baseball', 'Cardinals', 'St. Louis Cardinals'),
  ('baseball', 'St Louis', 'St. Louis Cardinals'),
  ('baseball', 'Tampa Bay Rays', 'Tampa Bay Rays'),
  ('baseball', 'Texas Rangers', 'Texas Rangers'),
  ('baseball', 'Toronto Blue Jays', 'Toronto Blue Jays'),
  ('baseball', 'Washington Nationals', 'Washington Nationals'),
  ('baseball', 'Brooklyn Dodgers', 'Brooklyn Dodgers'),
  ('baseball', 'Cleveland Indians', 'Cleveland Indians'),
  ('baseball', 'California Angels', 'California Angels'),
  ('baseball', 'Anaheim Angels', 'Anaheim Angels'),
  ('baseball', 'Montreal Expos', 'Montreal Expos'),
  ('baseball', 'Montréal Expos', 'Montreal Expos'),
  ('baseball', 'New York Giants', 'New York Giants'),
  ('baseball', 'Milwaukee Braves', 'Milwaukee Braves'),
  ('baseball', 'Florida Marlins', 'Florida Marlins'),
  ('baseball', 'St Louis Browns', 'St. Louis Browns'),
  ('baseball', 'Browns', 'St. Louis Browns'),
  ('baseball', 'Tampa Bay Devil Rays', 'Tampa Bay Devil Rays'),
  ('baseball', 'Philadelphia Athletics', 'Philadelphia Athletics'),
  ('baseball', 'Washington Senators', 'Washington Senators'),
  ('baseball', 'Kansas City Athletics', 'Kansas City Athletics'),
  ('baseball', 'Homestead Grays', 'Homestead Grays'),
  ('baseball', 'Yomiuri Giants', 'Yomiuri Giants'),
  ('baseball', 'Tokyo Yomiuri Giants', 'Yomiuri Giants'),
  ('baseball', 'Hanshin Tigers', 'Hanshin Tigers'),
  ('baseball', 'Yokohama DeNA BayStars', 'Yokohama DeNA BayStars'),
  ('baseball', 'DeNA BayStars', 'Yokohama DeNA BayStars'),
  ('baseball', 'Hiroshima Toyo Carp', 'Hiroshima Toyo Carp'),
  ('baseball', 'Hiroshima Carp', 'Hiroshima Toyo Carp'),
  ('baseball', 'Tokyo Yakult Swallows', 'Tokyo Yakult Swallows'),
  ('baseball', 'Yakult Swallows', 'Tokyo Yakult Swallows'),
  ('baseball', 'Chunichi Dragons', 'Chunichi Dragons'),
  ('baseball', 'Fukuoka SoftBank Hawks', 'Fukuoka SoftBank Hawks'),
  ('baseball', 'SoftBank Hawks', 'Fukuoka SoftBank Hawks'),
  ('baseball', 'Hokkaido Nippon-Ham Fighters', 'Hokkaido Nippon-Ham Fighters'),
  ('baseball', 'Nippon-Ham Fighters', 'Hokkaido Nippon-Ham Fighters'),
  ('baseball', 'Chiba Lotte Marines', 'Chiba Lotte Marines'),
  ('baseball', 'Lotte Marines', 'Chiba Lotte Marines'),
  ('baseball', 'Tohoku Rakuten Golden Eagles', 'Tohoku Rakuten Golden Eagles'),
  ('baseball', 'Rakuten Golden Eagles', 'Tohoku Rakuten Golden Eagles'),
  ('baseball', 'Saitama Seibu Lions', 'Saitama Seibu Lions'),
  ('baseball', 'Seibu Lions', 'Saitama Seibu Lions'),
  ('baseball', 'Orix Buffaloes', 'Orix Buffaloes'),
  ('baseball', 'Japan National Team', 'Japan National Team'),
  ('baseball', 'Team Japan', 'Japan National Team'),
  ('baseball', 'LSU Tigers', 'LSU Tigers'),
  ('baseball', 'LSU', 'LSU Tigers'),
  ('baseball', 'Louisiana State Tigers', 'LSU Tigers'),
  ('baseball', 'Texas Longhorns', 'Texas Longhorns'),
  ('baseball', 'Texas', 'Texas Longhorns'),
  ('baseball', 'Florida Gators', 'Florida Gators'),
  ('baseball', 'Florida', 'Florida Gators'),
  ('baseball', 'Tennessee Volunteers', 'Tennessee Volunteers'),
  ('baseball', 'Tennessee', 'Tennessee Volunteers'),
  ('baseball', 'Vanderbilt Commodores', 'Vanderbilt Commodores'),
  ('baseball', 'Vanderbilt', 'Vanderbilt Commodores'),
  ('baseball', 'Arkansas Razorbacks', 'Arkansas Razorbacks'),
  ('baseball', 'Arkansas', 'Arkansas Razorbacks'),
  ('baseball', 'Ole Miss Rebels', 'Ole Miss Rebels'),
  ('baseball', 'Ole Miss', 'Ole Miss Rebels'),
  ('baseball', 'Mississippi State Bulldogs', 'Mississippi State Bulldogs'),
  ('baseball', 'Mississippi State', 'Mississippi State Bulldogs'),
  ('baseball', 'Alabama Crimson Tide', 'Alabama Crimson Tide'),
  ('baseball', 'Alabama', 'Alabama Crimson Tide'),
  ('baseball', 'Auburn Tigers', 'Auburn Tigers'),
  ('baseball', 'Auburn', 'Auburn Tigers'),
  ('baseball', 'Georgia Bulldogs', 'Georgia Bulldogs'),
  ('baseball', 'Georgia', 'Georgia Bulldogs'),
  ('baseball', 'Kentucky Wildcats', 'Kentucky Wildcats'),
  ('baseball', 'Kentucky', 'Kentucky Wildcats'),
  ('baseball', 'South Carolina Gamecocks', 'South Carolina Gamecocks'),
  ('baseball', 'South Carolina', 'South Carolina Gamecocks'),
  ('baseball', 'Texas A&M Aggies', 'Texas A&M Aggies'),
  ('baseball', 'Texas A&M', 'Texas A&M Aggies'),
  ('baseball', 'Missouri Tigers', 'Missouri Tigers'),
  ('baseball', 'Missouri', 'Missouri Tigers'),
  ('baseball', 'Oklahoma Sooners', 'Oklahoma Sooners'),
  ('baseball', 'Oklahoma', 'Oklahoma Sooners'),
  ('baseball', 'Florida State Seminoles', 'Florida State Seminoles'),
  ('baseball', 'Florida State', 'Florida State Seminoles'),
  ('baseball', 'Miami Hurricanes', 'Miami Hurricanes'),
  ('baseball', 'Miami (FL)', 'Miami Hurricanes'),
  ('baseball', 'Clemson Tigers', 'Clemson Tigers'),
  ('baseball', 'Clemson', 'Clemson Tigers'),
  ('baseball', 'Virginia Cavaliers', 'Virginia Cavaliers'),
  ('baseball', 'Virginia', 'Virginia Cavaliers'),
  ('baseball', 'North Carolina Tar Heels', 'North Carolina Tar Heels'),
  ('baseball', 'North Carolina', 'North Carolina Tar Heels'),
  ('baseball', 'Wake Forest Demon Deacons', 'Wake Forest Demon Deacons'),
  ('baseball', 'Wake Forest', 'Wake Forest Demon Deacons'),
  ('baseball', 'Duke Blue Devils', 'Duke Blue Devils'),
  ('baseball', 'Duke', 'Duke Blue Devils'),
  ('baseball', 'Georgia Tech Yellow Jackets', 'Georgia Tech Yellow Jackets'),
  ('baseball', 'Georgia Tech', 'Georgia Tech Yellow Jackets'),
  ('baseball', 'Louisville Cardinals', 'Louisville Cardinals'),
  ('baseball', 'Louisville', 'Louisville Cardinals'),
  ('baseball', 'NC State Wolfpack', 'NC State Wolfpack'),
  ('baseball', 'NC State', 'NC State Wolfpack'),
  ('baseball', 'East Carolina Pirates', 'East Carolina Pirates'),
  ('baseball', 'East Carolina', 'East Carolina Pirates'),
  ('baseball', 'Stanford Cardinal', 'Stanford Cardinal'),
  ('baseball', 'Stanford', 'Stanford Cardinal'),
  ('baseball', 'UCLA Bruins', 'UCLA Bruins'),
  ('baseball', 'UCLA', 'UCLA Bruins'),
  ('baseball', 'USC Trojans', 'USC Trojans'),
  ('baseball', 'USC', 'USC Trojans'),
  ('baseball', 'Oregon Ducks', 'Oregon Ducks'),
  ('baseball', 'Oregon', 'Oregon Ducks'),
  ('baseball', 'Oregon State Beavers', 'Oregon State Beavers'),
  ('baseball', 'Oregon State', 'Oregon State Beavers'),
  ('baseball', 'Arizona Wildcats', 'Arizona Wildcats'),
  ('baseball', 'Arizona', 'Arizona Wildcats'),
  ('baseball', 'Arizona State Sun Devils', 'Arizona State Sun Devils'),
  ('baseball', 'Arizona State', 'Arizona State Sun Devils'),
  ('baseball', 'Cal State Fullerton Titans', 'Cal State Fullerton Titans'),
  ('baseball', 'Cal State Fullerton', 'Cal State Fullerton Titans'),
  ('baseball', 'UC Santa Barbara Gauchos', 'UC Santa Barbara Gauchos'),
  ('baseball', 'UC Santa Barbara', 'UC Santa Barbara Gauchos'),
  ('baseball', 'Texas Tech Red Raiders', 'Texas Tech Red Raiders'),
  ('baseball', 'Texas Tech', 'Texas Tech Red Raiders'),
  ('baseball', 'TCU Horned Frogs', 'TCU Horned Frogs'),
  ('baseball', 'TCU', 'TCU Horned Frogs'),
  ('baseball', 'Baylor Bears', 'Baylor Bears'),
  ('baseball', 'Baylor', 'Baylor Bears'),
  ('baseball', 'Oklahoma State Cowboys', 'Oklahoma State Cowboys'),
  ('baseball', 'Oklahoma State', 'Oklahoma State Cowboys'),
  ('baseball', 'Nebraska Cornhuskers', 'Nebraska Cornhuskers'),
  ('baseball', 'Nebraska', 'Nebraska Cornhuskers'),
  ('baseball', 'Michigan Wolverines', 'Michigan Wolverines'),
  ('baseball', 'Michigan', 'Michigan Wolverines'),
  ('baseball', 'Michigan State Spartans', 'Michigan State Spartans'),
  ('baseball', 'Michigan State', 'Michigan State Spartans'),
  ('baseball', 'Ohio State Buckeyes', 'Ohio State Buckeyes'),
  ('baseball', 'Ohio State', 'Ohio State Buckeyes'),
  ('baseball', 'Indiana Hoosiers', 'Indiana Hoosiers'),
  ('baseball', 'Indiana', 'Indiana Hoosiers'),
  ('baseball', 'Illinois Fighting Illini', 'Illinois Fighting Illini'),
  ('baseball', 'Illinois', 'Illinois Fighting Illini'),
  ('baseball', 'Maryland Terrapins', 'Maryland Terrapins'),
  ('baseball', 'Maryland', 'Maryland Terrapins'),
  ('baseball', 'Penn State Nittany Lions', 'Penn State Nittany Lions'),
  ('baseball', 'Penn State', 'Penn State Nittany Lions'),
  ('baseball', 'Notre Dame Fighting Irish', 'Notre Dame Fighting Irish'),
  ('baseball', 'Notre Dame', 'Notre Dame Fighting Irish'),
  ('baseball', 'Coastal Carolina Chanticleers', 'Coastal Carolina Chanticleers'),
  ('baseball', 'Coastal Carolina', 'Coastal Carolina Chanticleers'),
  ('baseball', 'Dallas Baptist Patriots', 'Dallas Baptist Patriots'),
  ('baseball', 'Dallas Baptist', 'Dallas Baptist Patriots'),
  ('baseball', 'Rice Owls', 'Rice Owls'),
  ('baseball', 'Rice', 'Rice Owls'),
  ('baseball', 'Houston Cougars', 'Houston Cougars'),
  ('baseball', 'Houston', 'Houston Cougars'),
  ('baseball', 'Louisiana Ragin'' Cajuns', 'Louisiana Ragin'' Cajuns'),
  ('baseball', 'Louisiana', 'Louisiana Ragin'' Cajuns'),
  ('baseball', 'Cal Bears', 'Cal Bears'),
  ('baseball', 'California Golden Bears', 'Cal Bears'),
  ('football', 'Dallas Cowboys', 'Dallas Cowboys'),
  ('football', 'Kansas City Chiefs', 'Kansas City Chiefs'),
  ('football', 'Philadelphia Eagles', 'Philadelphia Eagles'),
  ('football', 'Green Bay Packers', 'Green Bay Packers'),
  ('football', 'San Francisco 49ers', 'San Francisco 49ers'),
  ('football', 'Buffalo Bills', 'Buffalo Bills'),
  ('football', 'Chicago Bears', 'Chicago Bears'),
  ('football', 'New York Giants', 'New York Giants'),
  ('football', 'New York Jets', 'New York Jets'),
  ('football', 'Pittsburgh Steelers', 'Pittsburgh Steelers'),
  ('football', 'Baltimore Ravens', 'Baltimore Ravens'),
  ('football', 'Cincinnati Bengals', 'Cincinnati Bengals'),
  ('football', 'Detroit Lions', 'Detroit Lions'),
  ('football', 'Minnesota Vikings', 'Minnesota Vikings'),
  ('football', 'Denver Broncos', 'Denver Broncos'),
  ('football', 'Los Angeles Rams', 'Los Angeles Rams'),
  ('football', 'Los Angeles Chargers', 'Los Angeles Chargers'),
  ('football', 'Seattle Seahawks', 'Seattle Seahawks'),
  ('football', 'Miami Dolphins', 'Miami Dolphins'),
  ('football', 'New England Patriots', 'New England Patriots'),
  ('football', 'Tampa Bay Buccaneers', 'Tampa Bay Buccaneers'),
  ('football', 'Houston Texans', 'Houston Texans'),
  ('football', 'Atlanta Falcons', 'Atlanta Falcons'),
  ('football', 'New Orleans Saints', 'New Orleans Saints'),
  ('football', 'Carolina Panthers', 'Carolina Panthers'),
  ('football', 'Jacksonville Jaguars', 'Jacksonville Jaguars'),
  ('football', 'Indianapolis Colts', 'Indianapolis Colts'),
  ('football', 'Tennessee Titans', 'Tennessee Titans'),
  ('football', 'Cleveland Browns', 'Cleveland Browns'),
  ('football', 'Las Vegas Raiders', 'Las Vegas Raiders'),
  ('football', 'Arizona Cardinals', 'Arizona Cardinals'),
  ('football', 'Washington Commanders', 'Washington Commanders'),
  ('football', 'LSU Tigers', 'LSU Tigers'),
  ('football', 'LSU', 'LSU Tigers'),
  ('football', 'Louisiana State Tigers', 'LSU Tigers'),
  ('football', 'Texas Longhorns', 'Texas Longhorns'),
  ('football', 'Texas', 'Texas Longhorns'),
  ('football', 'Florida Gators', 'Florida Gators'),
  ('football', 'Florida', 'Florida Gators'),
  ('football', 'Tennessee Volunteers', 'Tennessee Volunteers'),
  ('football', 'Tennessee', 'Tennessee Volunteers'),
  ('football', 'Vanderbilt Commodores', 'Vanderbilt Commodores'),
  ('football', 'Vanderbilt', 'Vanderbilt Commodores'),
  ('football', 'Arkansas Razorbacks', 'Arkansas Razorbacks'),
  ('football', 'Arkansas', 'Arkansas Razorbacks'),
  ('football', 'Ole Miss Rebels', 'Ole Miss Rebels'),
  ('football', 'Ole Miss', 'Ole Miss Rebels'),
  ('football', 'Mississippi State Bulldogs', 'Mississippi State Bulldogs'),
  ('football', 'Mississippi State', 'Mississippi State Bulldogs'),
  ('football', 'Alabama Crimson Tide', 'Alabama Crimson Tide'),
  ('football', 'Alabama', 'Alabama Crimson Tide'),
  ('football', 'Auburn Tigers', 'Auburn Tigers'),
  ('football', 'Auburn', 'Auburn Tigers'),
  ('football', 'Georgia Bulldogs', 'Georgia Bulldogs'),
  ('football', 'Georgia', 'Georgia Bulldogs'),
  ('football', 'Kentucky Wildcats', 'Kentucky Wildcats'),
  ('football', 'Kentucky', 'Kentucky Wildcats'),
  ('football', 'South Carolina Gamecocks', 'South Carolina Gamecocks'),
  ('football', 'South Carolina', 'South Carolina Gamecocks'),
  ('football', 'Texas A&M Aggies', 'Texas A&M Aggies'),
  ('football', 'Texas A&M', 'Texas A&M Aggies'),
  ('football', 'Missouri Tigers', 'Missouri Tigers'),
  ('football', 'Missouri', 'Missouri Tigers'),
  ('football', 'Oklahoma Sooners', 'Oklahoma Sooners'),
  ('football', 'Oklahoma', 'Oklahoma Sooners'),
  ('football', 'Florida State Seminoles', 'Florida State Seminoles'),
  ('football', 'Florida State', 'Florida State Seminoles'),
  ('football', 'Miami Hurricanes', 'Miami Hurricanes'),
  ('football', 'Miami (FL)', 'Miami Hurricanes'),
  ('football', 'Clemson Tigers', 'Clemson Tigers'),
  ('football', 'Clemson', 'Clemson Tigers'),
  ('football', 'Virginia Cavaliers', 'Virginia Cavaliers'),
  ('football', 'Virginia', 'Virginia Cavaliers'),
  ('football', 'North Carolina Tar Heels', 'North Carolina Tar Heels'),
  ('football', 'North Carolina', 'North Carolina Tar Heels'),
  ('football', 'Wake Forest Demon Deacons', 'Wake Forest Demon Deacons'),
  ('football', 'Wake Forest', 'Wake Forest Demon Deacons'),
  ('football', 'Duke Blue Devils', 'Duke Blue Devils'),
  ('football', 'Duke', 'Duke Blue Devils'),
  ('football', 'Georgia Tech Yellow Jackets', 'Georgia Tech Yellow Jackets'),
  ('football', 'Georgia Tech', 'Georgia Tech Yellow Jackets'),
  ('football', 'Louisville Cardinals', 'Louisville Cardinals'),
  ('football', 'Louisville', 'Louisville Cardinals'),
  ('football', 'NC State Wolfpack', 'NC State Wolfpack'),
  ('football', 'NC State', 'NC State Wolfpack'),
  ('football', 'East Carolina Pirates', 'East Carolina Pirates'),
  ('football', 'East Carolina', 'East Carolina Pirates'),
  ('football', 'Stanford Cardinal', 'Stanford Cardinal'),
  ('football', 'Stanford', 'Stanford Cardinal'),
  ('football', 'UCLA Bruins', 'UCLA Bruins'),
  ('football', 'UCLA', 'UCLA Bruins'),
  ('football', 'USC Trojans', 'USC Trojans'),
  ('football', 'USC', 'USC Trojans'),
  ('football', 'Oregon Ducks', 'Oregon Ducks'),
  ('football', 'Oregon', 'Oregon Ducks'),
  ('football', 'Oregon State Beavers', 'Oregon State Beavers'),
  ('football', 'Oregon State', 'Oregon State Beavers'),
  ('football', 'Arizona Wildcats', 'Arizona Wildcats'),
  ('football', 'Arizona', 'Arizona Wildcats'),
  ('football', 'Arizona State Sun Devils', 'Arizona State Sun Devils'),
  ('football', 'Arizona State', 'Arizona State Sun Devils'),
  ('football', 'Cal State Fullerton Titans', 'Cal State Fullerton Titans'),
  ('football', 'Cal State Fullerton', 'Cal State Fullerton Titans'),
  ('football', 'UC Santa Barbara Gauchos', 'UC Santa Barbara Gauchos'),
  ('football', 'UC Santa Barbara', 'UC Santa Barbara Gauchos'),
  ('football', 'Texas Tech Red Raiders', 'Texas Tech Red Raiders'),
  ('football', 'Texas Tech', 'Texas Tech Red Raiders'),
  ('football', 'TCU Horned Frogs', 'TCU Horned Frogs'),
  ('football', 'TCU', 'TCU Horned Frogs'),
  ('football', 'Baylor Bears', 'Baylor Bears'),
  ('football', 'Baylor', 'Baylor Bears'),
  ('football', 'Oklahoma State Cowboys', 'Oklahoma State Cowboys'),
  ('football', 'Oklahoma State', 'Oklahoma State Cowboys'),
  ('football', 'Nebraska Cornhuskers', 'Nebraska Cornhuskers'),
  ('football', 'Nebraska', 'Nebraska Cornhuskers'),
  ('football', 'Michigan Wolverines', 'Michigan Wolverines'),
  ('football', 'Michigan', 'Michigan Wolverines'),
  ('football', 'Michigan State Spartans', 'Michigan State Spartans'),
  ('football', 'Michigan State', 'Michigan State Spartans'),
  ('football', 'Ohio State Buckeyes', 'Ohio State Buckeyes'),
  ('football', 'Ohio State', 'Ohio State Buckeyes'),
  ('football', 'Indiana Hoosiers', 'Indiana Hoosiers'),
  ('football', 'Indiana', 'Indiana Hoosiers'),
  ('football', 'Illinois Fighting Illini', 'Illinois Fighting Illini'),
  ('football', 'Illinois', 'Illinois Fighting Illini'),
  ('football', 'Maryland Terrapins', 'Maryland Terrapins'),
  ('football', 'Maryland', 'Maryland Terrapins'),
  ('football', 'Penn State Nittany Lions', 'Penn State Nittany Lions'),
  ('football', 'Penn State', 'Penn State Nittany Lions'),
  ('football', 'Notre Dame Fighting Irish', 'Notre Dame Fighting Irish'),
  ('football', 'Notre Dame', 'Notre Dame Fighting Irish'),
  ('football', 'Coastal Carolina Chanticleers', 'Coastal Carolina Chanticleers'),
  ('football', 'Coastal Carolina', 'Coastal Carolina Chanticleers'),
  ('football', 'Dallas Baptist Patriots', 'Dallas Baptist Patriots'),
  ('football', 'Dallas Baptist', 'Dallas Baptist Patriots'),
  ('football', 'Rice Owls', 'Rice Owls'),
  ('football', 'Rice', 'Rice Owls'),
  ('football', 'Houston Cougars', 'Houston Cougars'),
  ('football', 'Houston', 'Houston Cougars'),
  ('football', 'Louisiana Ragin'' Cajuns', 'Louisiana Ragin'' Cajuns'),
  ('football', 'Louisiana', 'Louisiana Ragin'' Cajuns'),
  ('football', 'Cal Bears', 'Cal Bears'),
  ('football', 'California Golden Bears', 'Cal Bears'),
  ('basketball', 'Los Angeles Lakers', 'Los Angeles Lakers'),
  ('basketball', 'Boston Celtics', 'Boston Celtics'),
  ('basketball', 'Chicago Bulls', 'Chicago Bulls'),
  ('basketball', 'Golden State Warriors', 'Golden State Warriors'),
  ('basketball', 'New York Knicks', 'New York Knicks'),
  ('basketball', 'Miami Heat', 'Miami Heat'),
  ('basketball', 'Dallas Mavericks', 'Dallas Mavericks'),
  ('basketball', 'Denver Nuggets', 'Denver Nuggets'),
  ('basketball', 'Philadelphia 76ers', 'Philadelphia 76ers'),
  ('basketball', 'Milwaukee Bucks', 'Milwaukee Bucks'),
  ('basketball', 'Phoenix Suns', 'Phoenix Suns'),
  ('basketball', 'San Antonio Spurs', 'San Antonio Spurs'),
  ('basketball', 'Los Angeles Clippers', 'Los Angeles Clippers'),
  ('basketball', 'Indiana Pacers', 'Indiana Pacers'),
  ('basketball', 'Cleveland Cavaliers', 'Cleveland Cavaliers'),
  ('basketball', 'Oklahoma City Thunder', 'Oklahoma City Thunder'),
  ('basketball', 'Houston Rockets', 'Houston Rockets'),
  ('basketball', 'Orlando Magic', 'Orlando Magic'),
  ('basketball', 'Minnesota Timberwolves', 'Minnesota Timberwolves'),
  ('basketball', 'Memphis Grizzlies', 'Memphis Grizzlies'),
  ('basketball', 'Brooklyn Nets', 'Brooklyn Nets'),
  ('basketball', 'Toronto Raptors', 'Toronto Raptors'),
  ('basketball', 'Detroit Pistons', 'Detroit Pistons'),
  ('basketball', 'Atlanta Hawks', 'Atlanta Hawks'),
  ('basketball', 'Charlotte Hornets', 'Charlotte Hornets'),
  ('basketball', 'Washington Wizards', 'Washington Wizards'),
  ('basketball', 'Portland Trail Blazers', 'Portland Trail Blazers'),
  ('basketball', 'Utah Jazz', 'Utah Jazz'),
  ('basketball', 'Sacramento Kings', 'Sacramento Kings'),
  ('basketball', 'New Orleans Pelicans', 'New Orleans Pelicans'),
  ('basketball', 'LSU Tigers', 'LSU Tigers'),
  ('basketball', 'LSU', 'LSU Tigers'),
  ('basketball', 'Louisiana State Tigers', 'LSU Tigers'),
  ('basketball', 'Texas Longhorns', 'Texas Longhorns'),
  ('basketball', 'Texas', 'Texas Longhorns'),
  ('basketball', 'Florida Gators', 'Florida Gators'),
  ('basketball', 'Florida', 'Florida Gators'),
  ('basketball', 'Tennessee Volunteers', 'Tennessee Volunteers'),
  ('basketball', 'Tennessee', 'Tennessee Volunteers'),
  ('basketball', 'Vanderbilt Commodores', 'Vanderbilt Commodores'),
  ('basketball', 'Vanderbilt', 'Vanderbilt Commodores'),
  ('basketball', 'Arkansas Razorbacks', 'Arkansas Razorbacks'),
  ('basketball', 'Arkansas', 'Arkansas Razorbacks'),
  ('basketball', 'Ole Miss Rebels', 'Ole Miss Rebels'),
  ('basketball', 'Ole Miss', 'Ole Miss Rebels'),
  ('basketball', 'Mississippi State Bulldogs', 'Mississippi State Bulldogs'),
  ('basketball', 'Mississippi State', 'Mississippi State Bulldogs'),
  ('basketball', 'Alabama Crimson Tide', 'Alabama Crimson Tide'),
  ('basketball', 'Alabama', 'Alabama Crimson Tide'),
  ('basketball', 'Auburn Tigers', 'Auburn Tigers'),
  ('basketball', 'Auburn', 'Auburn Tigers'),
  ('basketball', 'Georgia Bulldogs', 'Georgia Bulldogs'),
  ('basketball', 'Georgia', 'Georgia Bulldogs'),
  ('basketball', 'Kentucky Wildcats', 'Kentucky Wildcats'),
  ('basketball', 'Kentucky', 'Kentucky Wildcats'),
  ('basketball', 'South Carolina Gamecocks', 'South Carolina Gamecocks'),
  ('basketball', 'South Carolina', 'South Carolina Gamecocks'),
  ('basketball', 'Texas A&M Aggies', 'Texas A&M Aggies'),
  ('basketball', 'Texas A&M', 'Texas A&M Aggies'),
  ('basketball', 'Missouri Tigers', 'Missouri Tigers'),
  ('basketball', 'Missouri', 'Missouri Tigers'),
  ('basketball', 'Oklahoma Sooners', 'Oklahoma Sooners'),
  ('basketball', 'Oklahoma', 'Oklahoma Sooners'),
  ('basketball', 'Florida State Seminoles', 'Florida State Seminoles'),
  ('basketball', 'Florida State', 'Florida State Seminoles'),
  ('basketball', 'Miami Hurricanes', 'Miami Hurricanes'),
  ('basketball', 'Miami (FL)', 'Miami Hurricanes'),
  ('basketball', 'Clemson Tigers', 'Clemson Tigers'),
  ('basketball', 'Clemson', 'Clemson Tigers'),
  ('basketball', 'Virginia Cavaliers', 'Virginia Cavaliers'),
  ('basketball', 'Virginia', 'Virginia Cavaliers'),
  ('basketball', 'North Carolina Tar Heels', 'North Carolina Tar Heels'),
  ('basketball', 'North Carolina', 'North Carolina Tar Heels'),
  ('basketball', 'Wake Forest Demon Deacons', 'Wake Forest Demon Deacons'),
  ('basketball', 'Wake Forest', 'Wake Forest Demon Deacons'),
  ('basketball', 'Duke Blue Devils', 'Duke Blue Devils'),
  ('basketball', 'Duke', 'Duke Blue Devils'),
  ('basketball', 'Georgia Tech Yellow Jackets', 'Georgia Tech Yellow Jackets'),
  ('basketball', 'Georgia Tech', 'Georgia Tech Yellow Jackets'),
  ('basketball', 'Louisville Cardinals', 'Louisville Cardinals'),
  ('basketball', 'Louisville', 'Louisville Cardinals'),
  ('basketball', 'NC State Wolfpack', 'NC State Wolfpack'),
  ('basketball', 'NC State', 'NC State Wolfpack'),
  ('basketball', 'East Carolina Pirates', 'East Carolina Pirates'),
  ('basketball', 'East Carolina', 'East Carolina Pirates'),
  ('basketball', 'Stanford Cardinal', 'Stanford Cardinal'),
  ('basketball', 'Stanford', 'Stanford Cardinal'),
  ('basketball', 'UCLA Bruins', 'UCLA Bruins'),
  ('basketball', 'UCLA', 'UCLA Bruins'),
  ('basketball', 'USC Trojans', 'USC Trojans'),
  ('basketball', 'USC', 'USC Trojans'),
  ('basketball', 'Oregon Ducks', 'Oregon Ducks'),
  ('basketball', 'Oregon', 'Oregon Ducks'),
  ('basketball', 'Oregon State Beavers', 'Oregon State Beavers'),
  ('basketball', 'Oregon State', 'Oregon State Beavers'),
  ('basketball', 'Arizona Wildcats', 'Arizona Wildcats'),
  ('basketball', 'Arizona', 'Arizona Wildcats'),
  ('basketball', 'Arizona State Sun Devils', 'Arizona State Sun Devils'),
  ('basketball', 'Arizona State', 'Arizona State Sun Devils'),
  ('basketball', 'Cal State Fullerton Titans', 'Cal State Fullerton Titans'),
  ('basketball', 'Cal State Fullerton', 'Cal State Fullerton Titans'),
  ('basketball', 'UC Santa Barbara Gauchos', 'UC Santa Barbara Gauchos'),
  ('basketball', 'UC Santa Barbara', 'UC Santa Barbara Gauchos'),
  ('basketball', 'Texas Tech Red Raiders', 'Texas Tech Red Raiders'),
  ('basketball', 'Texas Tech', 'Texas Tech Red Raiders'),
  ('basketball', 'TCU Horned Frogs', 'TCU Horned Frogs'),
  ('basketball', 'TCU', 'TCU Horned Frogs'),
  ('basketball', 'Baylor Bears', 'Baylor Bears'),
  ('basketball', 'Baylor', 'Baylor Bears'),
  ('basketball', 'Oklahoma State Cowboys', 'Oklahoma State Cowboys'),
  ('basketball', 'Oklahoma State', 'Oklahoma State Cowboys'),
  ('basketball', 'Nebraska Cornhuskers', 'Nebraska Cornhuskers'),
  ('basketball', 'Nebraska', 'Nebraska Cornhuskers'),
  ('basketball', 'Michigan Wolverines', 'Michigan Wolverines'),
  ('basketball', 'Michigan', 'Michigan Wolverines'),
  ('basketball', 'Michigan State Spartans', 'Michigan State Spartans'),
  ('basketball', 'Michigan State', 'Michigan State Spartans'),
  ('basketball', 'Ohio State Buckeyes', 'Ohio State Buckeyes'),
  ('basketball', 'Ohio State', 'Ohio State Buckeyes'),
  ('basketball', 'Indiana Hoosiers', 'Indiana Hoosiers'),
  ('basketball', 'Indiana', 'Indiana Hoosiers'),
  ('basketball', 'Illinois Fighting Illini', 'Illinois Fighting Illini'),
  ('basketball', 'Illinois', 'Illinois Fighting Illini'),
  ('basketball', 'Maryland Terrapins', 'Maryland Terrapins'),
  ('basketball', 'Maryland', 'Maryland Terrapins'),
  ('basketball', 'Penn State Nittany Lions', 'Penn State Nittany Lions'),
  ('basketball', 'Penn State', 'Penn State Nittany Lions'),
  ('basketball', 'Notre Dame Fighting Irish', 'Notre Dame Fighting Irish'),
  ('basketball', 'Notre Dame', 'Notre Dame Fighting Irish'),
  ('basketball', 'Coastal Carolina Chanticleers', 'Coastal Carolina Chanticleers'),
  ('basketball', 'Coastal Carolina', 'Coastal Carolina Chanticleers'),
  ('basketball', 'Dallas Baptist Patriots', 'Dallas Baptist Patriots'),
  ('basketball', 'Dallas Baptist', 'Dallas Baptist Patriots'),
  ('basketball', 'Rice Owls', 'Rice Owls'),
  ('basketball', 'Rice', 'Rice Owls'),
  ('basketball', 'Houston Cougars', 'Houston Cougars'),
  ('basketball', 'Houston', 'Houston Cougars'),
  ('basketball', 'Louisiana Ragin'' Cajuns', 'Louisiana Ragin'' Cajuns'),
  ('basketball', 'Louisiana', 'Louisiana Ragin'' Cajuns'),
  ('basketball', 'Cal Bears', 'Cal Bears'),
  ('basketball', 'California Golden Bears', 'Cal Bears'),
  ('hockey', 'Boston Bruins', 'Boston Bruins'),
  ('hockey', 'Chicago Blackhawks', 'Chicago Blackhawks'),
  ('hockey', 'Detroit Red Wings', 'Detroit Red Wings'),
  ('hockey', 'Toronto Maple Leafs', 'Toronto Maple Leafs'),
  ('hockey', 'Montreal Canadiens', 'Montreal Canadiens'),
  ('hockey', 'New York Rangers', 'New York Rangers'),
  ('hockey', 'Pittsburgh Penguins', 'Pittsburgh Penguins'),
  ('hockey', 'Edmonton Oilers', 'Edmonton Oilers'),
  ('hockey', 'Colorado Avalanche', 'Colorado Avalanche'),
  ('hockey', 'Vegas Golden Knights', 'Vegas Golden Knights'),
  ('hockey', 'Tampa Bay Lightning', 'Tampa Bay Lightning'),
  ('hockey', 'Dallas Stars', 'Dallas Stars'),
  ('hockey', 'Florida Panthers', 'Florida Panthers'),
  ('hockey', 'Washington Capitals', 'Washington Capitals'),
  ('hockey', 'Carolina Hurricanes', 'Carolina Hurricanes'),
  ('hockey', 'Los Angeles Kings', 'Los Angeles Kings'),
  ('hockey', 'Vancouver Canucks', 'Vancouver Canucks'),
  ('hockey', 'Calgary Flames', 'Calgary Flames'),
  ('hockey', 'Ottawa Senators', 'Ottawa Senators'),
  ('hockey', 'Winnipeg Jets', 'Winnipeg Jets'),
  ('hockey', 'Philadelphia Flyers', 'Philadelphia Flyers'),
  ('hockey', 'New Jersey Devils', 'New Jersey Devils'),
  ('hockey', 'New York Islanders', 'New York Islanders'),
  ('hockey', 'St. Louis Blues', 'St. Louis Blues'),
  ('hockey', 'Nashville Predators', 'Nashville Predators'),
  ('hockey', 'Seattle Kraken', 'Seattle Kraken'),
  ('hockey', 'Minnesota Wild', 'Minnesota Wild'),
  ('hockey', 'Buffalo Sabres', 'Buffalo Sabres'),
  ('hockey', 'Anaheim Ducks', 'Anaheim Ducks'),
  ('hockey', 'San Jose Sharks', 'San Jose Sharks'),
  ('hockey', 'Columbus Blue Jackets', 'Columbus Blue Jackets'),
  ('hockey', 'Utah Mammoth', 'Utah Mammoth'),
  ('soccer', 'Manchester United', 'Manchester United'),
  ('soccer', 'Manchester City', 'Manchester City'),
  ('soccer', 'Liverpool', 'Liverpool'),
  ('soccer', 'Arsenal', 'Arsenal'),
  ('soccer', 'Chelsea', 'Chelsea'),
  ('soccer', 'Tottenham Hotspur', 'Tottenham Hotspur'),
  ('soccer', 'Tottenham', 'Tottenham Hotspur'),
  ('soccer', 'Newcastle United', 'Newcastle United'),
  ('soccer', 'Aston Villa', 'Aston Villa'),
  ('soccer', 'Everton', 'Everton'),
  ('soccer', 'West Ham United', 'West Ham United'),
  ('soccer', 'Real Madrid', 'Real Madrid'),
  ('soccer', 'Barcelona', 'Barcelona'),
  ('soccer', 'FC Barcelona', 'Barcelona'),
  ('soccer', 'Atletico Madrid', 'Atletico Madrid'),
  ('soccer', 'Bayern Munich', 'Bayern Munich'),
  ('soccer', 'Borussia Dortmund', 'Borussia Dortmund'),
  ('soccer', 'Paris Saint-Germain', 'Paris Saint-Germain'),
  ('soccer', 'PSG', 'Paris Saint-Germain'),
  ('soccer', 'Inter Milan', 'Inter Milan'),
  ('soccer', 'AC Milan', 'AC Milan'),
  ('soccer', 'Juventus', 'Juventus'),
  ('soccer', 'Napoli', 'Napoli'),
  ('soccer', 'Ajax', 'Ajax'),
  ('soccer', 'Benfica', 'Benfica'),
  ('soccer', 'Porto', 'Porto'),
  ('soccer', 'Celtic', 'Celtic'),
  ('soccer', 'Rangers', 'Rangers'),
  ('soccer', 'Inter Miami CF', 'Inter Miami CF'),
  ('soccer', 'Inter Miami', 'Inter Miami CF'),
  ('soccer', 'LA Galaxy', 'LA Galaxy'),
  ('soccer', 'Los Angeles FC', 'Los Angeles FC'),
  ('soccer', 'Seattle Sounders FC', 'Seattle Sounders FC'),
  ('soccer', 'Japan National Team', 'Japan National Team'),
  ('soccer', 'Team Japan', 'Japan National Team')
) as v(sport_name,alias_name,canonical_name)
join public.sports s on lower(s.name)=lower(v.sport_name)
on conflict (sport_id,alias_key) do update
set alias_name=excluded.alias_name, canonical_name=excluded.canonical_name;

insert into public.teams(name,sport_id,active)
select distinct b.canonical_name,b.sport_id,true
from public.team_baseline b
on conflict (sport_id,name) do update set active=true;

-- On installations with 037, leave live links alone. The admin rescan
-- already handles them. Only replay pending, detached cards below.
do $initial_cleanup$
begin
if to_regprocedure('public.admin_reconcile_catalog_teams()') is null then
-- Keep original unmatched labels in a private admin queue, then detach them
-- from cards so incorrect affiliations stop leaking into user collections.
insert into public.team_reconciliation_queue(card_id,previous_team_id,raw_team_name,sport_id,original_card_updated_at)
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

with resolved as (
  select c.id as card_row_id, canonical_team.id as new_team_id
  from public.cards c
  join public.teams old_team on old_team.id=c.team_id
  cross join lateral (
    select target.id
    from public.teams target
    where target.sport_id=c.sport_id
      and target.name=public.canonical_team_name(c.sport_id,old_team.name)
    limit 1
  ) canonical_team
  where public.canonical_team_name(c.sport_id,old_team.name) is not null
)
update public.cards c set team_id=r.new_team_id
from resolved r where c.id=r.card_row_id and c.team_id is distinct from r.new_team_id;

update public.cards c set team_id=null
from public.teams old_team
where old_team.id=c.team_id
  and public.canonical_team_name(c.sport_id,old_team.name) is null;

-- Preserve old reference rows for audit, but prevent inactive and malformed
-- entries from being treated as selectable teams.
update public.teams t set active=false
where exists (select 1 from public.team_reconciliation_queue q where q.previous_team_id=t.id)
  and not exists (
    select 1 from public.team_baseline b
    where b.sport_id=t.sport_id and b.canonical_name=t.name
  );

end if;
end;
$initial_cleanup$;

-- Recover the detached records from the December review. A city alone
-- cannot identify a franchise. Never register these cities as global aliases.
-- A shared rule covers multiple sets with the same player/year/source.
with reviewed(sport,player,card_year,label,team) as (
  values
    ('baseball', 'Paul Skenes', '2025', 'Pittsburgh', 'Pittsburgh Pirates'),
    ('baseball', 'Vinny Castilla', '1994', 'Rockies', 'Colorado Rockies'),
    ('baseball', 'Trevor Story', '2022', 'Colorado', 'Colorado Rockies'),
    ('baseball', 'Carlos Delgado', '1994', 'Blue Jays', 'Toronto Blue Jays'),
    ('baseball', 'Mike Trout', '2022', 'Los Angeles', 'Los Angeles Angels'),
    ('baseball', 'Mike Trout', '2021', 'Los Angeles', 'Los Angeles Angels'),
    ('baseball', 'Khris Davis', '2019', 'Oakland', 'Oakland Athletics'),
    ('baseball', 'Roman Anthony', '2026', 'Boston', 'Boston Red Sox'),
    ('baseball', 'Roman Anthony', '2025', 'Boston', 'Boston Red Sox'),
    ('baseball', 'Bo Bichette', '2021', 'Blue Jays', 'Toronto Blue Jays'),
    ('baseball', 'Kris Bryant', '2019', 'Chicago', 'Chicago Cubs'),
    ('baseball', 'Kazuma Okamoto', '2026', 'Toronto', 'Toronto Blue Jays'),
    ('baseball', 'Nate Pearson', '2021', 'Blue Jays', 'Toronto Blue Jays'),
    ('baseball', 'Chipper Jones', '2026', 'Atlanta', 'Atlanta Braves'),
    ('baseball', 'Andrew Fischer', '2026', 'Milwaukee', 'Milwaukee Brewers'),
    ('baseball', 'Jacob Misiorowski', '2025', 'Milwaukee', 'Milwaukee Brewers'),
    ('baseball', 'Cade Horton', '2025', 'Chicago', 'Chicago Cubs'),
    ('baseball', 'Travis Bazzana', '2026', 'Cleveland', 'Cleveland Guardians'),
    ('baseball', 'Chase DeLauter', '2026', 'Cleveland', 'Cleveland Guardians'),
    ('baseball', 'Noble Meyer', '2025', 'Miami', 'Miami Marlins'),
    ('football', 'Steve Angeli', '2025', 'Syracuse', 'Syracuse Orange'),
    ('football', 'Michael Mayer', '2023', 'Raiders', 'Las Vegas Raiders'),
    ('football', 'Jalen Tolbert', '2022', 'Cowboys', 'Dallas Cowboys'),
    ('basketball', 'Trayce Jackson-Davis', '2023', 'Indiana University', 'Indiana Hoosiers'),
    ('football', 'Josh Allen', '2023', 'University of Wyoming', 'Wyoming Cowboys'),
    ('basketball', 'Trayce Jackson-Davis', '2024', 'San Francisco', 'Golden State Warriors'),
    ('baseball', 'Jackson Ferris', '2026', 'Los Angeles', 'Los Angeles Dodgers'),
    ('baseball', 'Gil Hodges', '2026', 'Brooklyn', 'Brooklyn Dodgers'),
    ('baseball', 'Ryan Clifford', '2026', 'New York', 'New York Mets'),
    ('baseball', 'Joe Mack', '2026', 'Miami', 'Miami Marlins'),
    ('baseball', 'Dylan Beavers', '2026', 'Baltimore', 'Baltimore Orioles'),
    ('baseball', 'Travis Sykora', '2026', 'Washington', 'Washington Nationals'),
    ('baseball', 'Nolan McLean', '2026', 'New York', 'New York Mets'),
    ('baseball', 'Drew Thorpe', '2026', 'Chicago', 'Chicago White Sox'),
    ('baseball', 'Kristian Campbell', '2026', 'Boston', 'Boston Red Sox'),
    ('baseball', 'Jesus Made', '2026', 'Milwaukee', 'Milwaukee Brewers'),
    ('baseball', 'Eli Willits', '2026', 'Washington', 'Washington Nationals'),
    ('baseball', 'Hye-Seong Kim', '2026', 'Los Angeles', 'Los Angeles Dodgers'),
    ('baseball', 'Keibert Ruiz', '2021', 'Los Angeles', 'Los Angeles Dodgers'),
    ('baseball', 'David Price', '2007', 'Tampa Bay', 'Tampa Bay Devil Rays'),
    ('baseball', 'Bob Gibson', '1988', 'Cards', 'St. Louis Cardinals'),
    ('baseball', 'Stan Musial', '1988', 'St. L. Cardinals', 'St. Louis Cardinals')
), repaired as (
  update public.cards c set team_id=t.id
  from public.team_reconciliation_queue q
  join public.sports s on s.id=q.sport_id
  join reviewed r on r.sport=lower(s.name)
    and public.team_baseline_key(q.raw_team_name)=public.team_baseline_key(r.label)
  join public.teams t on t.sport_id=s.id and t.name=r.team and t.active
  where q.status='pending' and c.id=q.card_id and c.sport_id=q.sport_id
    and c.team_id is null and c.year_made::text=r.card_year
    and public.team_baseline_key(c.name)=public.team_baseline_key(r.player)
  returning c.id
), closed as (
  update public.team_reconciliation_queue q
  set status='resolved', resolved_at=now()
  from repaired where q.card_id=repaired.id
  returning q.card_id
)
-- The statement snapshot still includes the pending rows just closed.
select count(*) as restored_team_links,
  (select count(*) from public.team_reconciliation_queue where status='pending')
    - count(*) as remaining_unmatched
from closed;

commit;
