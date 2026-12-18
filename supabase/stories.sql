-- CONNECTLY Phase 2: friends-only stories (24-hour expiry).
-- Additive schema. Does not alter existing message data or claim E2EE.

begin;
create table if not exists public.story_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  text_content text check (text_content is null or char_length(text_content) <= 500),
  media_path text,
  media_kind text check (media_kind in ('image', 'video')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  constraint story_has_content check (nullif(trim(coalesce(text_content, '')), '') is not null or media_path is not null),
  constraint story_media_pair check ((media_path is null and media_kind is null) or (media_path is not null and media_kind is not null)),
  constraint story_expiry_window check (expires_at > created_at and expires_at <= created_at + interval '24 hours 5 minutes')
);
create index if not exists story_posts_expiry_idx on public.story_posts(expires_at desc);
create index if not exists story_posts_owner_created_idx on public.story_posts(user_id, created_at desc);
alter table public.story_posts enable row level security;
revoke all on public.story_posts from anon, authenticated;
grant select, insert, delete on public.story_posts to authenticated;

drop policy if exists story_posts_read_friends on public.story_posts;
create policy story_posts_read_friends on public.story_posts for select to authenticated
using (
  expires_at > now() and (
    user_id = (select auth.uid()) or (
      exists (select 1 from public.friend_requests fr where fr.status = 'accepted'
        and ((fr.sender_id = user_id and fr.receiver_id = (select auth.uid()))
          or (fr.receiver_id = user_id and fr.sender_id = (select auth.uid()))))
      and not exists (select 1 from public.user_blocks b
        where (b.blocker_id = user_id and b.blocked_id = (select auth.uid()))
          or (b.blocker_id = (select auth.uid()) and b.blocked_id = user_id))
    )
  )
);

drop policy if exists story_posts_insert_self on public.story_posts;
create policy story_posts_insert_self on public.story_posts for insert to authenticated
with check (user_id = (select auth.uid()) and expires_at <= now() + interval '24 hours 5 minutes'
  and (media_path is null or split_part(media_path, '/', 1) = (select auth.uid())::text));

drop policy if exists story_posts_delete_self on public.story_posts;
create policy story_posts_delete_self on public.story_posts for delete to authenticated
using (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('story-media', 'story-media', false, 20971520,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = 20971520, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists story_media_upload_own on storage.objects;
create policy story_media_upload_own on storage.objects for insert to authenticated
with check (bucket_id = 'story-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists story_media_read_friends on storage.objects;
create policy story_media_read_friends on storage.objects for select to authenticated
using (
  bucket_id = 'story-media' and (
    (storage.foldername(name))[1] = (select auth.uid())::text or exists (
      select 1 from public.story_posts s join public.friend_requests fr
        on fr.status = 'accepted'
        and ((fr.sender_id = s.user_id and fr.receiver_id = (select auth.uid()))
          or (fr.receiver_id = s.user_id and fr.sender_id = (select auth.uid())))
      where s.media_path = name and s.expires_at > now()
        and not exists (select 1 from public.user_blocks b
          where (b.blocker_id = s.user_id and b.blocked_id = (select auth.uid()))
            or (b.blocker_id = (select auth.uid()) and b.blocked_id = s.user_id))
    )
  )
);

drop policy if exists story_media_delete_own on storage.objects;
create policy story_media_delete_own on storage.objects for delete to authenticated
using (bucket_id = 'story-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
do $
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'story_posts'
     ) then
    alter publication supabase_realtime add table public.story_posts;
  end if;
end $;
commit;
