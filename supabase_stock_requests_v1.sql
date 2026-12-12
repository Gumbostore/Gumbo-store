-- GUMBO STORE — Pedidos de estoque (v1)
-- Execute uma única vez no SQL Editor do Supabase.

create table if not exists public.stock_requests (
  id uuid primary key default gen_random_uuid(),
  tiktok_username text not null,
  requested_item text not null,
  message text,
  created_at timestamptz not null default now(),
  constraint stock_requests_tiktok_username_length
    check (char_length(tiktok_username) between 2 and 40),
  constraint stock_requests_tiktok_username_format
    check (tiktok_username ~ '^[A-Za-z0-9._]+$'),
  constraint stock_requests_item_length
    check (char_length(btrim(requested_item)) between 2 and 120),
  constraint stock_requests_message_length
    check (message is null or char_length(message) <= 1000)
);

create index if not exists stock_requests_created_at_idx
  on public.stock_requests (created_at desc);

alter table public.stock_requests enable row level security;

-- Remove somente políticas com estes nomes, para permitir reaplicar o script.
drop policy if exists "stock_requests_public_insert" on public.stock_requests;
drop policy if exists "stock_requests_admin_select" on public.stock_requests;
drop policy if exists "stock_requests_admin_delete" on public.stock_requests;

-- Visitantes podem enviar solicitações, mas não podem ler nem alterar registros.
create policy "stock_requests_public_insert"
  on public.stock_requests
  for insert
  to anon, authenticated
  with check (
    char_length(btrim(tiktok_username)) between 2 and 40
    and tiktok_username ~ '^[A-Za-z0-9._]+$'
    and char_length(btrim(requested_item)) between 2 and 120
    and (message is null or char_length(message) <= 1000)
  );

-- Somente usuários cujo perfil possui role=admin podem visualizar solicitações.
create policy "stock_requests_admin_select"
  on public.stock_requests
  for select
  to authenticated
  using ((select public.is_admin()));

-- Somente administradores podem excluir solicitações.
create policy "stock_requests_admin_delete"
  on public.stock_requests
  for delete
  to authenticated
  using ((select public.is_admin()));

revoke all on table public.stock_requests from public, anon, authenticated;
grant insert on table public.stock_requests to anon, authenticated;
grant select, delete on table public.stock_requests to authenticated;
