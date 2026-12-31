-- 085_saidas_pickup_reverter.sql
-- Desfaz a 085_saidas_pickup.sql por completo.
--
-- ATENCAO: isto apaga dados que nao voltam.
--   - Reverter ANTES o backend e a app da Fase 1: esse backend le estas tabelas e colunas e deixa de funcionar.
--   - Perde-se: todas as saidas (lugares mudados a mao, saidas fechadas), os locais de recolha e a sua ligacao
--     as actividades, e em cada reserva o local, a hora e o preco da recolha. O total das reservas nao muda,
--     mas deixa de se saber que parte dele e a recolha.
--   - Exportar ANTES, para ficheiro: departures, pickup_points e unit_pickups inteiras, e das reservations
--     as colunas id, departure_id, ota_hold_id, pickup_point_id, pickup_name, pickup_time, pickup_price e
--     pickup_total onde departure_id ou pickup_name nao estejam vazios. Os clientes com recolha marcada
--     continuam a contar com ela.
--
-- Caminho leve, que nao apaga nada: se o problema for so a venda de lugares, basta desligar as saidas. As
-- tabelas, as colunas e as recolhas ficam, e serve com o backend da Fase 1 ou com o anterior.
-- ATENCAO: com as saidas desligadas voltam a contar so os horarios da actividade. As saidas fechadas voltam a
-- vender e os lugares mudados a mao deixam de contar. Antes, guardar estas duas listas e avisar os operadores:
--
--   select id, name from public.units where uses_departures;
--   select d.unit_id, u.name, d.date, d.start_time, d.capacity, d.status from public.departures d
--     join public.units u on u.id = d.unit_id
--    where d.date >= current_date and (d.status <> 'open' or d.capacity_custom);
--
-- Correr so isto, sem o resto do ficheiro:
--
--   begin;
--   set local lock_timeout = '3s';
--   lock table public.reservations, public.ota_reservation_holds, public.units in access exclusive mode;
--   update public.units set uses_departures = false where uses_departures;
--   drop trigger if exists reservations_lugares_saida on public.reservations;
--   drop trigger if exists ota_holds_lugares_saida on public.ota_reservation_holds;
--   commit;
--
-- Para voltar a ligar: primeiro soltar as reservas que mudaram de dia ou hora com o backend anterior (ele nao
-- conhece departure_id), depois criar de novo os dois gatilhos (texto na 085, seccao 6) e ligar as saidas em
-- cada actividade pela app, que volta a ligar as reservas sem saida:
--
--   update public.reservations r set departure_id = null from public.departures d
--    where d.id = r.departure_id
--      and (d.unit_id <> r.unit_id or d.date <> r.check_in or d.start_time is distinct from r.start_time);

begin;

-- As reservas em curso trancam por esta ordem; com a mesma ordem nao ha deadlock. Se passarem 3 segundos
-- sem as conseguir, a transaccao cai com "lock timeout": nada muda e pode correr-se outra vez.
set local lock_timeout = '3s';
lock table public.reservations, public.ota_reservation_holds, public.units in access exclusive mode;

-- 1. Gatilhos e funcoes
drop trigger if exists reservations_lugares_saida on public.reservations;
drop trigger if exists ota_holds_lugares_saida on public.ota_reservation_holds;
drop trigger if exists departures_capacidade on public.departures;
drop function if exists public.verificar_lugares_reserva();
drop function if exists public.verificar_lugares_retido();
drop function if exists public.verificar_capacidade_saida();
drop function if exists public.lugares_ocupados_saida(uuid, uuid, uuid);

-- 2. Colunas das reservas e dos retidos (os indices caem com elas)
alter table public.reservations
  drop column if exists departure_id,
  drop column if exists ota_hold_id,
  drop column if exists pickup_point_id,
  drop column if exists pickup_name,
  drop column if exists pickup_time,
  drop column if exists pickup_price,
  drop column if exists pickup_total;
alter table public.ota_reservation_holds
  drop column if exists departure_id;

-- 3. Tabelas e configuracao por actividade
drop table if exists public.unit_pickups;
drop table if exists public.departures;
drop table if exists public.pickup_points;
alter table public.units
  drop constraint if exists units_id_operator_key,
  drop column if exists uses_departures,
  drop column if exists pickup_mode;

-- 4. Reserva entre parceiros: volta a funcao da 079, sem p_departure_id
drop function if exists public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, integer, integer, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz, uuid);

create or replace function public.criar_reserva_parceiro(
  p_provider_operator_id uuid,
  p_unit_id uuid,
  p_customer_id uuid,
  p_customer_name text,
  p_customer_email text,
  p_customer_phone text,
  p_service_date date,
  p_start_time time,
  p_guests int,
  p_capacity int,
  p_partner_total numeric,
  p_notes text,
  p_seller_operator_id uuid,
  p_seller_reservation_id uuid,
  p_offer_id uuid,
  p_unit_name text,
  p_sale_price numeric,
  p_currency text,
  p_cancel_deadline timestamptz
)
returns uuid
language plpgsql
set search_path = public, pg_temp
as $function$
declare
  v_estado_vendedor  text;
  v_ocupados         integer;
  v_grupo            boolean;
  v_reserva_prest    uuid;
  v_id               uuid;
begin
  -- 1. Tranca a reserva do vendedor; tem de ser dele e estar pendente ou confirmada
  select r.status
    into v_estado_vendedor
    from public.reservations r
   where r.id = p_seller_reservation_id
     and r.operator_id = p_seller_operator_id
   for update;

  if not found or v_estado_vendedor not in ('pending', 'confirmed') then
    raise exception 'PARTNER_RESERVATION_NOT_ELIGIBLE';
  end if;

  -- 2. Tranca a unidade do prestador (serializa as reservas concorrentes da mesma unidade)
  perform 1
     from public.units u
    where u.id = p_unit_id
      and u.operator_id = p_provider_operator_id
    for update;

  if not found then
    raise exception 'PARTNER_UNAVAILABLE';
  end if;

  -- 3. Reconta a ocupacao da sessao (depois das trancas); reserva de grupo conta como cheia.
  --    Capacidade desconhecida (null) falha fechada: nunca se reserva sem limite.
  select coalesce(sum(r.guests), 0),
         coalesce(bool_or(coalesce(r.is_group_booking, false)), false)
    into v_ocupados, v_grupo
    from public.reservations r
   where r.unit_id = p_unit_id
     and r.check_in = p_service_date
     and r.start_time = p_start_time
     and r.status in ('pending', 'confirmed', 'checked_in');

  if p_capacity is null or v_grupo or v_ocupados + p_guests > p_capacity then
    raise exception 'PARTNER_UNAVAILABLE';
  end if;

  -- 4. Reserva no prestador
  insert into public.reservations (
    operator_id, unit_id, customer_id, customer_name, customer_email, customer_phone,
    check_in, check_out, start_time, guests, total_price,
    status, source, payment_status, notes, is_group_booking, whatsapp_opt_in
  ) values (
    p_provider_operator_id, p_unit_id, p_customer_id, p_customer_name, p_customer_email, p_customer_phone,
    p_service_date, p_service_date, p_start_time, p_guests, p_partner_total,
    'confirmed', 'partner', 'pending', p_notes, false, false
  )
  returning id into v_reserva_prest;

  -- 5. Ligacao entre as duas reservas
  insert into public.partner_bookings (
    seller_operator_id, provider_operator_id, seller_reservation_id, provider_reservation_id,
    offer_id, unit_name, service_date, start_time, guests,
    partner_price, sale_price, currency, cancel_deadline
  ) values (
    p_seller_operator_id, p_provider_operator_id, p_seller_reservation_id, v_reserva_prest,
    p_offer_id, p_unit_name, p_service_date, p_start_time, p_guests,
    p_partner_total, p_sale_price, p_currency, p_cancel_deadline
  )
  returning id into v_id;

  -- 6. Soma o preco de venda ao total do vendedor e aplica a regra de pagamento
  perform public.partner_ajustar_total_reserva(p_seller_reservation_id, p_sale_price);

  -- 7.
  return v_id;
end;
$function$;

revoke all on function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, int, int, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz) from public, anon, authenticated;
grant execute on function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, int, int, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz) to service_role;

commit;

notify pgrst, 'reload schema';
