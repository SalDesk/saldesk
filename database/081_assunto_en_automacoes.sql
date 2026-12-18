-- SalDesk - Assunto em ingles nas automacoes
--
-- O painel das Automacoes tem os campos "Assunto PT" e "Assunto EN", mas a tabela so tinha "subject":
-- o assunto EN editado perdia-se ao recarregar e o cliente estrangeiro recebia o assunto em portugues.
-- Esta migracao junta a coluna subject_en (vazia: sem ela o envio continua a usar o assunto PT).
--
-- Reverter:
--   alter table public.automations drop column if exists subject_en;

alter table public.automations add column if not exists subject_en text;
