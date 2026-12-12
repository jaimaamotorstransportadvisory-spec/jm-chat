-- Jai Maa Motors Team Chat: database setup
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run.
-- Safe to run again.

-- 1. Staff profiles --------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  phone text not null unique,
  role text not null default 'staff' check (role in ('staff','admin')),
  approved boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2. Messages ---------------------------------------------------------------
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  room text not null default 'group',
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '',
  mentions uuid[] not null default '{}',
  file_path text,
  file_name text,
  file_type text,
  file_size bigint,
  created_at timestamptz not null default now()
);
create index if not exists messages_room_time on public.messages (room, created_at desc);

-- 3. Who has seen which message (used by the 9 PM report) -----------------
create table if not exists public.message_reads (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

-- Helper functions ----------------------------------------------------------
create or replace function public.is_approved() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select approved from profiles where id = auth.uid()), false)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select approved and role = 'admin' from profiles where id = auth.uid()), false)
$$;

-- The very first person to sign up becomes the approved admin (the owner).
create or replace function public.first_user_is_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id <> new.id) then
    new.role := 'admin';
    new.approved := true;
  else
    new.role := 'staff';
    new.approved := false;
  end if;
  return new;
end $$;
drop trigger if exists profiles_first_admin on public.profiles;
create trigger profiles_first_admin before insert on public.profiles
  for each row execute function public.first_user_is_admin();

-- Staff cannot change their own role or approval.
create or replace function public.protect_profile_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    new.role := old.role;
    new.approved := old.approved;
  end if;
  return new;
end $$;
drop trigger if exists profiles_protect on public.profiles;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- Security rules (Row Level Security) ---------------------------------------
alter table public.profiles enable row level security;
alter table public.messages enable row level security;
alter table public.message_reads enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_approved());
drop policy if exists "profiles insert self" on public.profiles;
create policy "profiles insert self" on public.profiles for insert to authenticated
  with check (id = auth.uid());
drop policy if exists "profiles update" on public.profiles;
create policy "profiles update" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles delete admin" on public.profiles;
create policy "profiles delete admin" on public.profiles for delete to authenticated
  using (public.is_admin() and id <> auth.uid());

drop policy if exists "messages read" on public.messages;
create policy "messages read" on public.messages for select to authenticated
  using (public.is_approved());
drop policy if exists "messages send" on public.messages;
create policy "messages send" on public.messages for insert to authenticated
  with check (public.is_approved() and sender_id = auth.uid());
-- No update/delete policy: messages cannot be edited or deleted, so the record stays complete.

drop policy if exists "reads read" on public.message_reads;
create policy "reads read" on public.message_reads for select to authenticated
  using (public.is_approved());
drop policy if exists "reads mark" on public.message_reads;
create policy "reads mark" on public.message_reads for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());

-- Let logged-in users reach the tables (the rules above still decide what they see).
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert on public.messages to authenticated;
grant select, insert on public.message_reads to authenticated;
grant execute on function public.is_approved() to authenticated;
grant execute on function public.is_admin() to authenticated;

-- Live updates ----------------------------------------------------------------
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.profiles;
exception when duplicate_object then null; end $$;

-- File storage (photos, PDFs, other files) -----------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('chat-files', 'chat-files', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "chat files read" on storage.objects;
create policy "chat files read" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and public.is_approved());
drop policy if exists "chat files upload" on storage.objects;
create policy "chat files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and public.is_approved());
