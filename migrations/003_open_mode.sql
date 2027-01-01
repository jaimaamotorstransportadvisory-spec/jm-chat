-- JM Chat update 3: OPEN MODE (bina ID/password)
-- Owner ke kehne par: chat kholne ke liye login nahi chahiye, sirf naam chuno.
-- DHYAN: iske baad jiske paas bhi chat ka link hoga wo saari chat, photo aur file padh/bhej sakega.
-- Wapas band karna ho to neeche "BAND KARNE KE LIYE" wala hissa chalao.
-- Supabase > SQL Editor > New query > ye poora paste karo > Run.

grant usage on schema public to anon;
grant select, update on public.profiles to anon;
grant select, insert on public.messages to anon;
grant select, insert on public.message_reads to anon;
grant select, insert, update on public.rooms to anon;

drop policy if exists "open profiles read" on public.profiles;
create policy "open profiles read" on public.profiles for select to anon using (true);
drop policy if exists "open profiles update" on public.profiles;
create policy "open profiles update" on public.profiles for update to anon using (true);

drop policy if exists "open messages read" on public.messages;
create policy "open messages read" on public.messages for select to anon using (true);
drop policy if exists "open messages send" on public.messages;
create policy "open messages send" on public.messages for insert to anon with check (true);

drop policy if exists "open reads read" on public.message_reads;
create policy "open reads read" on public.message_reads for select to anon using (true);
drop policy if exists "open reads mark" on public.message_reads;
create policy "open reads mark" on public.message_reads for insert to anon with check (true);

drop policy if exists "open rooms read" on public.rooms;
create policy "open rooms read" on public.rooms for select to anon using (true);
drop policy if exists "open rooms create" on public.rooms;
create policy "open rooms create" on public.rooms for insert to anon with check (true);
drop policy if exists "open rooms update" on public.rooms;
create policy "open rooms update" on public.rooms for update to anon using (true);

drop policy if exists "open chat files read" on storage.objects;
create policy "open chat files read" on storage.objects for select to anon using (bucket_id = 'chat-files');
drop policy if exists "open chat files upload" on storage.objects;
create policy "open chat files upload" on storage.objects for insert to anon with check (bucket_id = 'chat-files');

-- ---------- BAND KARNE KE LIYE (login wapas chahiye to sirf ye lines chalao) ----------
-- drop policy "open profiles read" on public.profiles;  drop policy "open profiles update" on public.profiles;
-- drop policy "open messages read" on public.messages; drop policy "open messages send" on public.messages;
-- drop policy "open reads read" on public.message_reads; drop policy "open reads mark" on public.message_reads;
-- drop policy "open rooms read" on public.rooms; drop policy "open rooms create" on public.rooms; drop policy "open rooms update" on public.rooms;
-- drop policy "open chat files read" on storage.objects; drop policy "open chat files upload" on storage.objects;
