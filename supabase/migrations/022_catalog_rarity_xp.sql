-- Apply catalog rarity to complete, eligible cards immediately.
-- Incomplete or explicitly blocked identities still cannot earn XP.
-- This uses stored catalog flags, including AI-proposed flags on complete records.
create or replace function public.collector_card_xp(c public.cards)
returns integer language sql immutable set search_path=public as $$
 select case when not public.collector_card_eligible(c) then 0
   else greatest(10,
    case when c.rookie or c.insert_card then 15 else 0 end,
    case when coalesce(trim(lower(c.parallel)),'') not in ('','base','base card','regular','standard','unknown','uncertain','unconfirmed') then 20 else 0 end,
    case when c.patch or c.relic then 30 else 0 end,
    case when c.short_print or c.variation then 35 else 0 end,
    case when c.autographed then 40 else 0 end,
    case when c.print_run=1 then 120 when c.print_run between 2 and 10 then 90
         when c.print_run between 11 and 25 then 70 when c.print_run between 26 and 99 then 50
         when c.print_run between 100 and 199 then 35 when c.print_run between 200 and 999 then 25
         when c.print_run>999 or c.numbered then 20 else 0 end)
 end
$$;

-- Recalculate existing awards. Additional-copy XP uses these same rates.
update public.collector_card_rewards r set xp=public.collector_card_xp(c)
from public.cards c where c.id=r.card_id and public.collector_card_eligible(c);
