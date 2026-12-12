-- JM Chat update 2: multiple groups + personal (one-to-one) chats.
-- Safe to run again.

create table if not exists public.rooms (
  id text primary key,
  name text not null,
  kind text not null check (kind in ('group','dm')),
  members uuid[] not null default '{}',   -- empty = everyone (main group)
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
insert into public.rooms (id, name, kind) values ('group', 'Jai Maa Motors Group', 'group')
on conflict (id) do nothing;

create or replace function public.can_access(r text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_approved() and (
    public.is_admin() or exists (
      select 1 from rooms where id = r and (cardinality(members) = 0 or auth.uid() = any(members))
    )
  )
$$;
grant execute on function public.can_access(text) to authenticated;

alter table public.rooms enable row level security;
drop policy if exists "rooms read" on public.rooms;
create policy "rooms read" on public.rooms for select to authenticated
  using (public.is_admin() or (public.is_approved() and (cardinality(members) = 0 or auth.uid() = any(members))));
drop policy if exists "rooms create" on public.rooms;
create policy "rooms create" on public.rooms for insert to authenticated
  with check (
    public.is_approved() and (
      (kind = 'dm' and cardinality(members) = 2 and auth.uid() = any(members)
        and id = 'dm:' || least(members[1]::text collate "C", members[2]::text collate "C") || ':' || greatest(members[1]::text collate "C", members[2]::text collate "C"))
      or (kind = 'group' and public.is_admin())
    )
  );
drop policy if exists "rooms admin update" on public.rooms;
create policy "rooms admin update" on public.rooms for update to authenticated using (public.is_admin());
grant select, insert, update on public.rooms to authenticated;

-- Messages: only people in the chat (and the owner) can read or write.
drop policy if exists "messages read" on public.messages;
create policy "messages read" on public.messages for select to authenticated
  using (public.can_access(room));
drop policy if exists "messages send" on public.messages;
create policy "messages send" on public.messages for insert to authenticated
  with check (sender_id = auth.uid() and public.can_access(room)
    and (public.is_approved() and exists (select 1 from rooms where id = room and (cardinality(members) = 0 or auth.uid() = any(members)))));

do $$ begin
  alter publication supabase_realtime add table public.rooms;
exception when duplicate_object then null; end $$;
