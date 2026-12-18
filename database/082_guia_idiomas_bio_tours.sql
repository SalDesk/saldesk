-- SalDesk - Idiomas, apresentacao e tours do guia
--
-- O formulario da pagina Guias tem os campos "Idiomas", "Bio" e "Tours que faz", mas a tabela staff
-- nao tinha onde os guardar: o servidor descartava-os e o operador via-os desaparecer ao reabrir.
-- Esta migracao junta as tres colunas (vazias para quem ja existe).
--
-- Reverter:
--   alter table public.staff drop column if exists languages,
--                            drop column if exists bio,
--                            drop column if exists tour_ids;

alter table public.staff
  add column if not exists languages jsonb not null default '[]'::jsonb,
  add column if not exists bio text,
  add column if not exists tour_ids jsonb not null default '[]'::jsonb;
