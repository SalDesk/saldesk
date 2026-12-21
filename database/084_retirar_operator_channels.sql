-- 084: retira a tabela operator_channels (integracao antiga de canais OTA: Viator e GYG
-- Supplier API). O codigo que a usava saiu do servidor a 2026-12-20 (f1f2236); a tabela
-- estava vazia, sem chaves estrangeiras, vistas nem funcoes que dependessem dela.
-- O gatilho channels_updated_at sai com a tabela.
drop table if exists public.operator_channels;
