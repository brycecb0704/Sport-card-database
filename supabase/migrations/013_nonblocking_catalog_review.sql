-- Accept complete catalog identities immediately; admin review is post-add.
-- Keep verified/master trust distinct from basic acceptance to protect rarity XP.
begin;
create or replace function public.collector_card_auto_confirmed(c public.cards)
returns boolean language sql immutable set search_path=public as $$
 select not c.game_catalog_blocked
   and c.sport_id is not null and c.card_set_id is not null
   and c.year_made between 1880 and 2100
   and nullif(btrim(c.name),'') is not null
   and nullif(btrim(c.card_number),'') is not null
   and nullif(btrim(c.card_brand),'') is not null
   and nullif(btrim(c.card_series),'') is not null
   and concat_ws(' ',c.name,c.card_number,c.card_brand,c.card_series,c.parallel,c.variant_type)
       !~* '(^|[^a-z])(unknown|uncertain|unconfirmed|ambiguous)([^a-z]|$)'
   and (not c.numbered or c.print_run > 0)
$$;
create or replace function public.collector_card_eligible(c public.cards)
returns boolean language sql immutable set search_path=public as $$
 select not c.game_catalog_blocked and
   (c.verified or c.game_catalog_trusted or coalesce(public.collector_card_auto_confirmed(c),false))
$$;
create or replace function public.collector_card_xp(c public.cards)
returns integer language sql immutable set search_path=public as $$
 select case when not public.collector_card_eligible(c) then 0
   when not (c.verified or c.game_catalog_trusted) then 10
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
-- A new AI/manual entry always enters the queue, even when immediately eligible.
-- Already independently trusted master-catalog links are not new submissions.
create or replace function public.queue_new_catalog_card_review()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.created_by is not null and not (new.verified or new.game_catalog_trusted) then
  insert into public.support_requests(user_id,card_id,category,subject,details)
  values(new.created_by,new.id,'new_card_review','Review newly added card',
    'New catalog card: '||coalesce(new.name,'Unknown')||' #'||coalesce(new.card_number,'')||
    '. Already available to collectors. Review identity, set, variant, rarity, image and price.');
 end if;
 return new;
end $$;
drop trigger if exists trg_queue_new_catalog_card_review on public.cards;
create trigger trg_queue_new_catalog_card_review after insert on public.cards
for each row execute function public.queue_new_catalog_card_review();

-- Identity corrections must recalculate eligibility, including admin exclusions.
drop trigger if exists collector_reward_review_trigger on public.cards;
create trigger collector_reward_review_trigger after update of verified,game_catalog_trusted,game_catalog_blocked,name,year_made,card_number,card_brand,card_series,card_set_id,sport_id,variant_type,parallel,rookie,insert_card,patch,relic,short_print,variation,autographed,print_run,numbered
on public.cards for each row execute function public.collector_reward_review();

-- Give currently owned eligible cards their first reward without duplicating old ones.
insert into public.collector_card_rewards(user_id,card_id,xp)
select o.user_id,c.id,public.collector_card_xp(c)
from public.card_ownership o join public.cards c on c.id=o.card_id
where public.collector_card_eligible(c) and o.quantity>0 and o.possession in ('Collection','For Sale')
on conflict(user_id,card_id) do nothing;
commit;
