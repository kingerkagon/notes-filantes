-- Notes Filantes : préparation du projet Supabase pour le compte partagé.
-- À coller dans Supabase › SQL Editor › New query, puis « Run ».
-- Crée un espace de stockage privé « sync » où chaque compte ne voit que son propre dossier.

insert into storage.buckets (id, name, public)
values ('sync', 'sync', false)
on conflict (id) do nothing;

create policy "Notes Filantes : lire ses données"
on storage.objects for select to authenticated
using (bucket_id = 'sync' and (storage.foldername(name))[1] = (select auth.uid()::text));

create policy "Notes Filantes : ajouter ses données"
on storage.objects for insert to authenticated
with check (bucket_id = 'sync' and (storage.foldername(name))[1] = (select auth.uid()::text));

create policy "Notes Filantes : mettre à jour ses données"
on storage.objects for update to authenticated
using (bucket_id = 'sync' and (storage.foldername(name))[1] = (select auth.uid()::text))
with check (bucket_id = 'sync' and (storage.foldername(name))[1] = (select auth.uid()::text));
