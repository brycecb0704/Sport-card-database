-- Recover missing sport links only when related records agree; never guess from a brand.
with candidates as (
 select c.id, array_agg(distinct x.sport_id) filter(where x.sport_id is not null) as sports
 from public.cards c
 left join public.card_sets s on s.id=c.card_set_id
 left join public.players p on p.id=c.player_id
 left join public.teams t on t.id=c.team_id
 left join public.leagues l on l.id=c.league_id
 cross join lateral (values(s.sport_id),(p.sport_id),(t.sport_id),(l.sport_id)) x(sport_id)
 where c.sport_id is null
 group by c.id
)
update public.cards c set sport_id=k.sports[1]
from candidates k where c.id=k.id and c.sport_id is null and cardinality(k.sports)=1;

-- For manually confirmed accounts with a generic profile, restore a real name
-- only when the account already supplied it as signup metadata. Never publish email.
update public.profiles p
set display_name=left(trim(u.raw_user_meta_data->>'display_name'),80)
from auth.users u where u.id=p.id
and (p.display_name is null or trim(p.display_name)='' or lower(trim(p.display_name))='collector')
and nullif(trim(u.raw_user_meta_data->>'display_name'),'') is not null
and lower(trim(u.raw_user_meta_data->>'display_name')) not in ('collector','user');
