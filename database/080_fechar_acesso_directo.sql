-- SalDesk - Fechar o acesso directo da internet as tabelas
--
-- A chave publica (anon) esta no codigo do painel, como e normal no Supabase. Com ela, e com a sessao
-- de qualquer conta, dava para escrever directamente nas tabelas sem passar pelo servidor:
--   - um operador podia mudar o proprio plano (politica operador_acesso_proprio em operators);
--   - qualquer pessoa podia inserir reservas e pedidos (politicas *_insercao_publica).
-- O painel, os sites e a Wandr so falam com a API, que usa a chave de servico (service_role). Esta
-- migracao retira todo o acesso de anon e authenticated ao esquema public. O login (auth) nao muda.
--
-- Reverter (repoe o estado anterior das tabelas, sequencias e funcoes):
--   grant all on all tables    in schema public to anon, authenticated;
--   grant all on all sequences in schema public to anon, authenticated;
--   grant execute on function public.registar_uso_voucher, public.update_updated_at to anon, authenticated;
--   (e recriar as 3 politicas abaixo, se fizerem falta)

begin;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- So as nossas funcoes com acesso publico; as de extensoes ficam como estao.
revoke execute on function public.registar_uso_voucher from public, anon, authenticated;
revoke execute on function public.update_updated_at    from public, anon, authenticated;
grant  execute on function public.registar_uso_voucher to service_role;
grant  execute on function public.update_updated_at    to service_role;

-- Tabelas criadas daqui para a frente nascem fechadas.
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

-- Segunda barreira: sem insercoes anonimas, mesmo que alguem reponha as permissoes.
drop policy if exists reservations_insercao_publica on public.reservations;
drop policy if exists orders_insercao_publica       on public.orders;
drop policy if exists order_items_insercao_publica  on public.order_items;

commit;

-- Verificacao: tem de devolver 0 linhas.
-- select grantee, table_name, privilege_type from information_schema.role_table_grants
--  where table_schema = 'public' and grantee in ('anon', 'authenticated');
