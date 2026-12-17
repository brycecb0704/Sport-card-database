-- Apply after 017. Safari can decode WebP but may not encode it with canvas.
-- Keep a single deterministic object key per card/player, regardless of encoding.
-- Supabase serves the actual MIME type supplied at upload.
update storage.buckets
set allowed_mime_types=array['image/webp','image/jpeg'], file_size_limit=40960
where id='shared-card-media';
do $$
begin
 if not exists(select 1 from storage.buckets where id='shared-card-media') then
   raise exception 'Apply migration 017_compact_shared_media.sql first';
 end if;
end $$;
