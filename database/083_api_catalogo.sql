-- SalDesk - API de catalogo para sites proprios dos operadores
--
-- Uma chave por operador (indice unico em operator_id). Guarda-se so o hash sha256 da chave e os
-- ultimos 4 caracteres para o painel mostrar; a chave em claro so aparece ao operador quando e criada.
-- A tabela fica fechada a anon e authenticated, como todas desde a 080: so a API (service_role) a usa.
--
-- Reverter:
--   drop table if exists public.operator_api_keys;

begin;

create table if not exists public.operator_api_keys (
  id            uuid primary key default gen_random_uuid(),
  operator_id   uuid not null references public.operators(id) on delete cascade,
  key_hash      text not null unique,
  key_last4     text not null,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);

create unique index if not exists operator_api_keys_operator_id_key on public.operator_api_keys(operator_id);

alter table public.operator_api_keys enable row level security;
revoke all on public.operator_api_keys from anon, authenticated;

commit;
