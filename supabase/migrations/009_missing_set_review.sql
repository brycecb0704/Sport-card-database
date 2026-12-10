-- Queue one checklist-import request per AI-discovered set.
alter table public.support_requests add column if not exists card_set_id uuid references public.card_sets(id) on delete set null;
alter table public.support_requests drop constraint if exists support_requests_category_check;
alter table public.support_requests add constraint support_requests_category_check check (category in ('bug','card_correction','price_review','new_card_review','missing_set_review','feature_request','other'));
create unique index if not exists support_requests_missing_set_unique on public.support_requests(card_set_id) where category='missing_set_review';
create or replace function public.queue_missing_set_review()
returns trigger language plpgsql security definer set search_path=public as $$
declare s public.card_sets%rowtype;
begin
 if new.created_by is null or new.card_set_id is null or new.source is distinct from 'AI identified (unverified)' then return new; end if;
 select * into s from public.card_sets where id=new.card_set_id;
 if s.source is distinct from 'AI identified (unverified)' or coalesce(s.verified,false) then return new; end if;
 insert into public.support_requests(user_id,card_id,card_set_id,category,subject,details)
 values(new.created_by,new.id,s.id,'missing_set_review','Import missing set checklist',
 concat('Set: ',s.name,' | Year: ',s.year,' | Brand: ',s.brand,' | Series: ',s.series,' | Sport ID: ',s.sport_id,'. Import full checklist and available inserts/parallels; reconcile existing cards.'))
 on conflict (card_set_id) where category='missing_set_review' do nothing;
 return new;
end $$;
drop trigger if exists trg_queue_missing_set_review on public.cards;
create trigger trg_queue_missing_set_review after insert on public.cards for each row execute function public.queue_missing_set_review();
