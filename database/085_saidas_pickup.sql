-- 085_saidas_pickup.sql
-- Excursoes, Fase 1: saidas (actividade + data + hora com capacidade e estado proprios)
-- e locais de pickup com preco, minutos antes da saida e quota.
--
-- Tudo e opcional por actividade (units.uses_departures, desligado por omissao).
-- Actividades sem saidas e reservas sem departure_id continuam exactamente como hoje:
-- os gatilhos novos so actuam quando ha departure_id.
--
-- Protecao contra overbooking: os gatilhos bloqueiam a linha da saida (FOR UPDATE)
-- e contam os lugares de reservas e retidos da GYG antes de aceitar a escrita.
-- Assim cobrem todos os caminhos (pagina publica, painel, Beach Seller, Parcerias, GYG).
--
-- Reversao (backend da Fase 1 tem de ser revertido ANTES; perde-se o pickup guardado
-- nas reservas):
--   begin;
--   drop trigger if exists reservations_lugares_saida on public.reservations;
--   drop trigger if exists ota_holds_lugares_saida on public.ota_reservation_holds;
--   drop trigger if exists departures_capacidade on public.departures;
--   drop function if exists public.verificar_lugares_reserva();
--   drop function if exists public.verificar_lugares_retido();
--   drop function if exists public.verificar_capacidade_saida();
--   drop function if exists public.lugares_ocupados_saida(uuid, uuid, uuid);
--   alter table public.reservations
--     drop column if exists departure_id, drop column if exists ota_hold_id,
--     drop column if exists pickup_point_id, drop column if exists pickup_name,
--     drop column if exists pickup_time, drop column if exists pickup_price,
--     drop column if exists pickup_total;
--   alter table public.ota_reservation_holds drop column if exists departure_id;
--   drop table if exists public.unit_pickups;
--   drop table if exists public.departures;
--   drop table if exists public.pickup_points;
--   alter table public.units drop constraint if exists units_id_operator_key,
--     drop column if exists uses_departures, drop column if exists pickup_mode;
--   -- recriar criar_reserva_parceiro com a assinatura antiga (corpo em database/079_reservas_entre_parceiros.sql):
--   drop function if exists public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, integer, integer, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz, uuid);
--   (correr aqui o "create or replace function public.criar_reserva_parceiro" da 079 e repor
--    revoke all ... from public, anon, authenticated + grant execute ... to service_role)
--   commit;

begin;

-- 1. Configuracao por actividade -------------------------------------------------
alter table public.units
  add column uses_departures boolean not null default false,
  add column pickup_mode text not null default 'shared'
    constraint units_pickup_mode_check check (pickup_mode in ('shared', 'quota'));

-- Permite chaves estrangeiras (unit_id, operator_id): a BD garante que uma saida ou
-- um pickup nunca pertence a uma actividade de outro operador.
alter table public.units add constraint units_id_operator_key unique (id, operator_id);

-- 2. Locais de pickup do operador -----------------------------------------------
create table public.pickup_points (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operators(id) on delete cascade,
  name_pt     text not null check (length(btrim(name_pt)) > 0),
  name_en     text,
  address     text,
  lat         numeric(9,6),
  lng         numeric(9,6),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint pickup_points_id_operator_key unique (id, operator_id)
);
create index pickup_points_operator_idx on public.pickup_points (operator_id);
create trigger pickup_points_updated_at before update on public.pickup_points
  for each row execute function public.update_updated_at();

-- 3. Pickups de cada actividade -------------------------------------------------
-- price: por pessoa nos passeios em grupo, por viatura nos privados (regra no backend).
-- minutes_before: a hora de recolha e a hora da saida menos estes minutos.
-- quota: lugares maximos deste pickup em cada saida (so no modo 'quota').
create table public.unit_pickups (
  id              uuid primary key default gen_random_uuid(),
  operator_id     uuid not null,
  unit_id         uuid not null,
  pickup_point_id uuid not null,
  minutes_before  integer not null default 0 check (minutes_before between 0 and 720),
  price           numeric(10,2) not null default 0 check (price >= 0),
  quota           integer check (quota is null or quota > 0),
  active          boolean not null default true,
  sort            integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint unit_pickups_unit_point_key unique (unit_id, pickup_point_id),
  constraint unit_pickups_unit_fkey foreign key (unit_id, operator_id)
    references public.units (id, operator_id) on delete cascade,
  constraint unit_pickups_point_fkey foreign key (pickup_point_id, operator_id)
    references public.pickup_points (id, operator_id) on delete restrict
);
create index unit_pickups_operator_idx on public.unit_pickups (operator_id);
create trigger unit_pickups_updated_at before update on public.unit_pickups
  for each row execute function public.update_updated_at();

-- 4. Saidas ---------------------------------------------------------------------
-- Criadas quando sao precisas (primeira reserva, ou o operador abre/fecha/muda a
-- capacidade), a partir dos horarios da actividade. Nunca se geram linhas para todos
-- os dias futuros.
create table public.departures (
  id           uuid primary key default gen_random_uuid(),
  operator_id  uuid not null,
  unit_id      uuid not null,
  date         date not null,
  start_time   time not null,
  capacity     integer not null check (capacity > 0),
  status       text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  pickup_mode  text not null default 'shared' check (pickup_mode in ('shared', 'quota')),
  -- true quando o operador mudou a capacidade desta saida a mao (o horario deixa de a actualizar)
  capacity_custom boolean not null default false,
  cancel_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint departures_unit_date_time_key unique (unit_id, date, start_time),
  constraint departures_unit_fkey foreign key (unit_id, operator_id)
    references public.units (id, operator_id) on delete cascade
);
create index departures_operator_date_idx on public.departures (operator_id, date);
create trigger departures_updated_at before update on public.departures
  for each row execute function public.update_updated_at();

-- 5. Reservas e retidos ---------------------------------------------------------
-- pickup_name, pickup_time, pickup_price e pickup_total sao copias do momento da
-- reserva: mudar o pickup depois nao altera reservas antigas.
alter table public.reservations
  add column departure_id    uuid references public.departures(id) on delete restrict,
  add column ota_hold_id     uuid references public.ota_reservation_holds(id) on delete set null,
  add column pickup_point_id uuid references public.pickup_points(id) on delete set null,
  add column pickup_name     text,
  add column pickup_time     time,
  add column pickup_price    numeric(10,2) check (pickup_price is null or pickup_price >= 0),
  add column pickup_total    numeric(10,2) check (pickup_total is null or pickup_total >= 0);
create index reservations_departure_idx on public.reservations (departure_id) where departure_id is not null;
-- Um retido da GYG da origem a uma so reserva: um book repetido nao grava outra.
create unique index reservations_ota_hold_unico on public.reservations (ota_hold_id) where ota_hold_id is not null;

alter table public.ota_reservation_holds
  add column departure_id uuid references public.departures(id) on delete restrict;
create index ota_holds_departure_idx on public.ota_reservation_holds (departure_id) where departure_id is not null;

-- 6. Contagem de lugares --------------------------------------------------------
-- Soma as reservas que ocupam lugar e os retidos da GYG ainda validos.
-- p_excluir_reserva: a propria reserva (num UPDATE).
-- p_excluir_retido: o retido que a reserva esta a converter (GYG), ou o proprio retido.
create or replace function public.lugares_ocupados_saida(
  p_departure_id uuid, p_excluir_reserva uuid, p_excluir_retido uuid,
  out ocupados integer, out privado boolean)
language sql stable
set search_path = public, pg_temp
as $$
  with r as (
    select coalesce(sum(guests), 0)::int g, coalesce(bool_or(is_group_booking), false) p
      from public.reservations
     where departure_id = p_departure_id
       and status in ('pending', 'confirmed', 'checked_in')
       and id is distinct from p_excluir_reserva
  ), h as (
    select coalesce(sum(participants), 0)::int g, coalesce(bool_or(is_group_booking), false) p
      from public.ota_reservation_holds
     where departure_id = p_departure_id
       and status = 'held'
       and expires_at > now()
       and id is distinct from p_excluir_retido
  )
  select r.g + h.g, r.p or h.p from r, h;
$$;

-- Regra comum: privado ocupa a saida inteira; grupo soma ate a capacidade.
create or replace function public.verificar_lugares_reserva()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_dep      public.departures%rowtype;
  v_ocupados integer;
  v_privado  boolean;
  v_quota    integer;
  v_pickup   integer;
begin
  if new.departure_id is null or new.status not in ('pending', 'confirmed', 'checked_in') then
    return new;
  end if;

  -- Mudancas que nao pedem mais lugares (pagamento, notas, confirmacao) nao voltam
  -- a verificar: uma saida fechada ou cheia nao impede confirmar quem ja la estava.
  if tg_op = 'UPDATE'
     and old.departure_id is not distinct from new.departure_id
     and old.status in ('pending', 'confirmed', 'checked_in')
     and new.guests <= old.guests
     and old.is_group_booking = new.is_group_booking
     and old.pickup_point_id is not distinct from new.pickup_point_id then
    return new;
  end if;

  select * into v_dep from public.departures where id = new.departure_id for update;
  if not found then
    raise exception 'DEPARTURE_NOT_FOUND';
  end if;
  if v_dep.operator_id <> new.operator_id or v_dep.unit_id <> new.unit_id
     or v_dep.date <> new.check_in or v_dep.start_time is distinct from new.start_time then
    raise exception 'DEPARTURE_MISMATCH';
  end if;
  if v_dep.status <> 'open' then
    raise exception 'DEPARTURE_CLOSED';
  end if;

  select o.ocupados, o.privado into v_ocupados, v_privado
    from public.lugares_ocupados_saida(new.departure_id, new.id, new.ota_hold_id) o;

  if new.guests > v_dep.capacity or v_privado
     or (new.is_group_booking and v_ocupados > 0)
     or (v_ocupados + new.guests > v_dep.capacity) then
    raise exception 'DEPARTURE_FULL';
  end if;

  if v_dep.pickup_mode = 'quota' and new.pickup_point_id is not null then
    select up.quota into v_quota
      from public.unit_pickups up
     where up.unit_id = new.unit_id and up.pickup_point_id = new.pickup_point_id;
    if v_quota is not null then
      select coalesce(sum(r.guests), 0)::int into v_pickup
        from public.reservations r
       where r.departure_id = new.departure_id
         and r.pickup_point_id = new.pickup_point_id
         and r.status in ('pending', 'confirmed', 'checked_in')
         and r.id <> new.id;
      if v_pickup + new.guests > v_quota then
        raise exception 'PICKUP_FULL';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create trigger reservations_lugares_saida
  before insert or update of departure_id, status, guests, is_group_booking, pickup_point_id
  on public.reservations
  for each row execute function public.verificar_lugares_reserva();

create or replace function public.verificar_lugares_retido()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_dep      public.departures%rowtype;
  v_ocupados integer;
  v_privado  boolean;
begin
  if new.departure_id is null or new.status <> 'held' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.departure_id is not distinct from new.departure_id
     and old.status = 'held' and new.participants <= old.participants then
    return new;
  end if;

  select * into v_dep from public.departures where id = new.departure_id for update;
  if not found then
    raise exception 'DEPARTURE_NOT_FOUND';
  end if;
  if v_dep.operator_id <> new.operator_id or v_dep.unit_id <> new.unit_id
     or v_dep.date <> new.check_in or v_dep.start_time is distinct from new.start_time then
    raise exception 'DEPARTURE_MISMATCH';
  end if;
  if v_dep.status <> 'open' then
    raise exception 'DEPARTURE_CLOSED';
  end if;

  select o.ocupados, o.privado into v_ocupados, v_privado
    from public.lugares_ocupados_saida(new.departure_id, null, new.id) o;

  if new.participants > v_dep.capacity or v_privado
     or (new.is_group_booking and v_ocupados > 0)
     or (v_ocupados + new.participants > v_dep.capacity) then
    raise exception 'DEPARTURE_FULL';
  end if;
  return new;
end;
$$;

create trigger ota_holds_lugares_saida
  before insert or update of departure_id, status, participants
  on public.ota_reservation_holds
  for each row execute function public.verificar_lugares_retido();

-- Baixar a capacidade abaixo dos lugares ja vendidos e recusado.
create or replace function public.verificar_capacidade_saida()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_ocupados integer;
begin
  if new.capacity < old.capacity then
    select o.ocupados into v_ocupados from public.lugares_ocupados_saida(new.id, null, null) o;
    if v_ocupados > new.capacity then
      raise exception 'CAPACITY_BELOW_BOOKED';
    end if;
  end if;
  return new;
end;
$$;

create trigger departures_capacidade
  before update of capacity on public.departures
  for each row execute function public.verificar_capacidade_saida();

-- 7. Acesso: so o backend (service_role), como nas migracoes 079, 080 e 083 ------
alter table public.pickup_points enable row level security;
alter table public.unit_pickups  enable row level security;
alter table public.departures    enable row level security;
revoke all on public.pickup_points, public.unit_pickups, public.departures from anon, authenticated;

revoke execute on function public.lugares_ocupados_saida(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.verificar_lugares_reserva()  from public, anon, authenticated;
revoke execute on function public.verificar_lugares_retido()   from public, anon, authenticated;
revoke execute on function public.verificar_capacidade_saida() from public, anon, authenticated;
grant  execute on function public.lugares_ocupados_saida(uuid, uuid, uuid) to service_role;
grant  execute on function public.verificar_lugares_reserva()  to service_role;
grant  execute on function public.verificar_lugares_retido()   to service_role;
grant  execute on function public.verificar_capacidade_saida() to service_role;

-- 8. Reserva entre parceiros com saida -------------------------------------------
-- Mesmo corpo da 079; ganha p_departure_id (ultimo, com valor por omissao) que vai para
-- a reserva do prestador, para o gatilho da saida validar os lugares.
drop function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, integer, integer, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz);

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
  p_cancel_deadline timestamptz,
  p_departure_id uuid default null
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

  -- 2. Tranca a unidade do prestador (serializa as reservas concorrentes da mesma unidade).
  --    'no key update' e nao 'update': uma reserva directa tranca a saida (gatilho) e so depois a
  --    chave estrangeira pede 'key share' na unidade; com 'for update' os dois caminhos davam deadlock.
  perform 1
     from public.units u
    where u.id = p_unit_id
      and u.operator_id = p_provider_operator_id
    for no key update;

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
    status, source, payment_status, notes, is_group_booking, whatsapp_opt_in,
    departure_id
  ) values (
    p_provider_operator_id, p_unit_id, p_customer_id, p_customer_name, p_customer_email, p_customer_phone,
    p_service_date, p_service_date, p_start_time, p_guests, p_partner_total,
    'confirmed', 'partner', 'pending', p_notes, false, false,
    p_departure_id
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

revoke all on function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, integer, integer, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, integer, integer, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz, uuid) to service_role;

commit;
