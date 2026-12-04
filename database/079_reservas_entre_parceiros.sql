-- SalDesk - Reservas entre parceiros (fase 1)
--
-- partner_offers: oferta de uma unidade do prestador aos parceiros (preco de parceiro, base do preco,
--   prazo de cancelamento em horas). Uma oferta por unidade.
-- partner_bookings: ligacao entre a reserva do vendedor (o parceiro que vende ao cliente) e a reserva
--   criada no prestador (source 'partner'). partner_price e o total devido ao prestador pela reserva;
--   sale_price e o valor somado ao total da reserva do vendedor.
-- reservations.source passa a aceitar 'partner'.
-- Funcoes transaccionais (so o service role as chama, via supabaseAdmin.rpc):
--   criar_reserva_parceiro, cancelar_reserva_parceiro, marcar_reservas_parceiro_pagas.
-- Erros levantados com raise exception '<CODIGO>'; o backend converte a mensagem no codigo HTTP.
-- ATENCAO: aplicar ANTES de implantar o backend, que passa a ler e escrever estas tabelas e funcoes.

-- ============================================================
-- Tabelas
-- ============================================================

create table if not exists public.partner_offers (
  id             uuid primary key default gen_random_uuid(),
  operator_id    uuid not null references public.operators(id) on delete cascade,
  unit_id        uuid not null unique references public.units(id) on delete cascade,
  partner_price  numeric(10,2) not null check (partner_price >= 0),
  price_basis    text not null default 'per_person' check (price_basis in ('per_person', 'per_booking')),
  cancel_hours   integer not null default 24 check (cancel_hours >= 0 and cancel_hours <= 720),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.partner_bookings (
  id                       uuid primary key default gen_random_uuid(),
  seller_operator_id       uuid not null references public.operators(id),
  provider_operator_id     uuid not null references public.operators(id),
  seller_reservation_id    uuid not null references public.reservations(id) on delete restrict,
  provider_reservation_id  uuid not null unique references public.reservations(id) on delete restrict,
  offer_id                 uuid null references public.partner_offers(id) on delete set null,
  unit_name                text not null,
  service_date             date not null,
  start_time               time not null,
  guests                   integer not null check (guests > 0),
  partner_price            numeric(10,2) not null check (partner_price >= 0),
  sale_price               numeric(10,2) not null check (sale_price >= 0),
  currency                 text not null,
  cancel_deadline          timestamptz not null,
  status                   text not null default 'active'
                             check (status in ('active', 'cancelled_by_seller', 'cancelled_by_provider')),
  paid_at                  timestamptz null,
  paid_method              text null check (paid_method in ('transfer', 'cash')),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index if not exists partner_bookings_seller_date_idx
  on public.partner_bookings (seller_operator_id, service_date);
create index if not exists partner_bookings_provider_date_idx
  on public.partner_bookings (provider_operator_id, service_date);
create index if not exists partner_bookings_seller_reservation_idx
  on public.partner_bookings (seller_reservation_id);

-- updated_at automatico, como nas outras tabelas (funcao update_updated_at da 001)
drop trigger if exists partner_offers_updated_at on public.partner_offers;
create trigger partner_offers_updated_at
  before update on public.partner_offers
  for each row execute function public.update_updated_at();
drop trigger if exists partner_bookings_updated_at on public.partner_bookings;
create trigger partner_bookings_updated_at
  before update on public.partner_bookings
  for each row execute function public.update_updated_at();

-- RLS ligado e sem politicas: so o service role (backend) chega a estas tabelas.
alter table public.partner_offers enable row level security;
alter table public.partner_bookings enable row level security;

-- ============================================================
-- Origem 'partner' nas reservas (lista da 038 mais 'partner')
-- ============================================================

alter table public.reservations drop constraint if exists reservations_source_check;
alter table public.reservations add constraint reservations_source_check
  check (source in ('admin','public','direct','manual','viator','getyourguide','booking_com','airbnb','conect','partner'));

-- ============================================================
-- Regra de pagamento depois de mudar o total (interna; usada pelas funcoes 1 e 2)
-- Soma p_delta ao total da reserva (minimo 0). So mexe no estado de pagamento quando
-- payment_status esta em ('paid','partial'):
--   paid_ref = coalesce(amount_paid, total antigo se 'paid', senao 0)
--   novo estado = 'paid' se paid_ref >= novo total, senao 'partial'
--   se amount_paid era nulo e o estado era 'paid', grava amount_paid = paid_ref.
-- ============================================================

create or replace function public.partner_ajustar_total_reserva(p_reservation_id uuid, p_delta numeric)
returns void
language plpgsql
set search_path = public, pg_temp
as $function$
declare
  v_total   numeric;
  v_pago    numeric;
  v_estado  text;
  v_novo    numeric;
  v_ref     numeric;
begin
  select r.total_price, r.amount_paid, r.payment_status
    into v_total, v_pago, v_estado
    from public.reservations r
   where r.id = p_reservation_id
   for update;

  if not found then
    return;
  end if;

  v_novo := greatest(coalesce(v_total, 0) + p_delta, 0);

  if v_estado in ('paid', 'partial') then
    v_ref := coalesce(v_pago, case when v_estado = 'paid' then coalesce(v_total, 0) else 0 end);
    update public.reservations
       set total_price = v_novo,
           payment_status = case when v_ref >= v_novo then 'paid' else 'partial' end,
           amount_paid = case when v_pago is null and v_estado = 'paid' then v_ref else amount_paid end
     where id = p_reservation_id;
  else
    update public.reservations
       set total_price = v_novo
     where id = p_reservation_id;
  end if;
end;
$function$;

-- ============================================================
-- Funcao 1: criar a reserva no prestador e ligar a reserva do vendedor
-- ============================================================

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

-- ============================================================
-- Funcao 2: cancelar uma reserva entre parceiros
-- ============================================================

create or replace function public.cancelar_reserva_parceiro(
  p_id uuid,
  p_novo_estado text,
  p_cancelar_prestador boolean,
  p_ajustar_total boolean
)
returns void
language plpgsql
set search_path = public, pg_temp
as $function$
declare
  v_pb  public.partner_bookings%rowtype;
begin
  select pb.*
    into v_pb
    from public.partner_bookings pb
   where pb.id = p_id
   for update;

  if not found or v_pb.status <> 'active' then
    raise exception 'PARTNER_BOOKING_NOT_ACTIVE';
  end if;

  if p_novo_estado is null or p_novo_estado not in ('cancelled_by_seller', 'cancelled_by_provider') then
    raise exception 'PARTNER_INVALID_STATUS';
  end if;

  update public.partner_bookings
     set status = p_novo_estado
   where id = p_id;

  if p_cancelar_prestador then
    update public.reservations
       set status = 'cancelled'
     where id = v_pb.provider_reservation_id
       and status in ('pending', 'confirmed', 'checked_in');
  end if;

  if p_ajustar_total then
    perform public.partner_ajustar_total_reserva(v_pb.seller_reservation_id, -v_pb.sale_price);
  end if;
end;
$function$;

-- ============================================================
-- Funcao 3: o prestador marca reservas entre parceiros como pagas
-- ============================================================

create or replace function public.marcar_reservas_parceiro_pagas(
  p_provider_operator_id uuid,
  p_ids uuid[],
  p_method text,
  p_date date
)
returns int
language plpgsql
set search_path = public, pg_temp
as $function$
declare
  v_pb         public.partner_bookings%rowtype;
  v_prestador  text;
  v_n          integer := 0;
begin
  select o.name
    into v_prestador
    from public.operators o
   where o.id = p_provider_operator_id;

  for v_pb in
    select pb.*
      from public.partner_bookings pb
     where pb.id = any(p_ids)
       and pb.provider_operator_id = p_provider_operator_id
       and pb.status = 'active'
       and pb.paid_at is null
     order by pb.id
     for update
  loop
    update public.partner_bookings
       set paid_at = now(),
           paid_method = p_method
     where id = v_pb.id;

    update public.reservations
       set payment_status = 'paid',
           amount_paid = v_pb.partner_price,
           payment_method = p_method
     where id = v_pb.provider_reservation_id;

    insert into public.expenses (operator_id, category, amount, currency, date, notes)
    values (
      v_pb.seller_operator_id,
      'Parceiros',
      v_pb.partner_price,
      v_pb.currency,
      p_date,
      v_pb.unit_name || ' — ' || coalesce(v_prestador, '') || ' — '
        || to_char(v_pb.service_date, 'DD/MM/YYYY') || ' — ' || v_pb.guests || ' pessoas'
    );

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

-- ============================================================
-- Permissoes: so o backend (service role, via supabaseAdmin.rpc) executa estas funcoes.
-- ============================================================

revoke all on function public.partner_ajustar_total_reserva(uuid, numeric) from public, anon, authenticated;
revoke all on function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, int, int, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz) from public, anon, authenticated;
revoke all on function public.cancelar_reserva_parceiro(uuid, text, boolean, boolean) from public, anon, authenticated;
revoke all on function public.marcar_reservas_parceiro_pagas(uuid, uuid[], text, date) from public, anon, authenticated;
grant execute on function public.partner_ajustar_total_reserva(uuid, numeric) to service_role;
grant execute on function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, int, int, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz) to service_role;
grant execute on function public.cancelar_reserva_parceiro(uuid, text, boolean, boolean) to service_role;
grant execute on function public.marcar_reservas_parceiro_pagas(uuid, uuid[], text, date) to service_role;
