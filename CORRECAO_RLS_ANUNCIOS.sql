-- GUMBO STORE — permitir envio de anúncios somente por administradores
-- Execute este bloco uma única vez no SQL Editor do Supabase da loja.
-- Restringe o envio à role admin do app_metadata ou ao perfil role=admin.

begin;

drop policy if exists "Gumbo admins can upload store ads" on storage.objects;
create policy "Gumbo admins can upload store ads"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'store-ads'
    and (
      coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
      or exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'admin'
      )
    )
  );

drop policy if exists "Gumbo admins can insert store ad records" on public.store_ads;
create policy "Gumbo admins can insert store ad records"
  on public.store_ads
  for insert
  to authenticated
  with check (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

commit;
