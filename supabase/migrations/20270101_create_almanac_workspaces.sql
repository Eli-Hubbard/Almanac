-- Almanac per-user cloud workspace sync + private file storage bucket

create table if not exists public.almanac_workspaces (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  revision bigint not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now()
);

alter table public.almanac_workspaces enable row level security;

revoke all on public.almanac_workspaces from public, anon;
grant select, insert, update, delete on public.almanac_workspaces to authenticated;

drop policy if exists "Users can read own workspace" on public.almanac_workspaces;
create policy "Users can read own workspace"
  on public.almanac_workspaces
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own workspace" on public.almanac_workspaces;
create policy "Users can insert own workspace"
  on public.almanac_workspaces
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update own workspace" on public.almanac_workspaces;
create policy "Users can update own workspace"
  on public.almanac_workspaces
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own workspace" on public.almanac_workspaces;
create policy "Users can delete own workspace"
  on public.almanac_workspaces
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.almanac_touch_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_almanac_workspaces_updated_at on public.almanac_workspaces;
create trigger trg_almanac_workspaces_updated_at
  before update on public.almanac_workspaces
  for each row
  execute function public.almanac_touch_updated_at();

-- Private Storage bucket for uploaded class PDFs, slides, and diagrams (50 MB per file max)
insert into storage.buckets (id, name, public, file_size_limit)
values ('almanac-files', 'almanac-files', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "Almanac users upload own files" on storage.objects;
create policy "Almanac users upload own files"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'almanac-files'
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  );

drop policy if exists "Almanac users read own files" on storage.objects;
create policy "Almanac users read own files"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'almanac-files'
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
    and owner_id = (select auth.jwt() ->> 'sub')
  );

drop policy if exists "Almanac users update own files" on storage.objects;
create policy "Almanac users update own files"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'almanac-files'
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
    and owner_id = (select auth.jwt() ->> 'sub')
  )
  with check (
    bucket_id = 'almanac-files'
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  );

drop policy if exists "Almanac users delete own files" on storage.objects;
create policy "Almanac users delete own files"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'almanac-files'
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
    and owner_id = (select auth.jwt() ->> 'sub')
  );
