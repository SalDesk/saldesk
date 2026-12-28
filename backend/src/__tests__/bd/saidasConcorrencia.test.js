/* Testes da regra de lugares das saidas (migracao 085) contra a BD de testes.
   Corre so quando existe backend/.env.test (projecto Supabase saldesk-testes);
   sem esse ficheiro os testes ficam saltados. Nunca aponta para producao. */
const path = require('path');
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');

const ficheiro = path.join(__dirname, '..', '..', '..', '.env.test');
const env = fs.existsSync(ficheiro) ? require('dotenv').parse(fs.readFileSync(ficheiro)) : {};
const URL_TESTE = env.TEST_SUPABASE_URL;
const CHAVE = env.TEST_SUPABASE_SERVICE_KEY;
const PRODUCAO = 'qicqyqcnmlpynkuwkbpw';
const temBd = Boolean(URL_TESTE && CHAVE) && !URL_TESTE.includes(PRODUCAO);
const descrever = temBd ? describe : describe.skip;

jest.setTimeout(60000);

descrever('saidas: lugares em simultaneo (BD de testes)', () => {
  let db;
  const criados = { users: [], operators: [] };
  const DATA = '2027-03-15';

  async function novoOperador(sufixo) {
    const email = `teste-${sufixo}-${Date.now()}@saldesk.test`;
    const { data: u, error: eu } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (eu) throw eu;
    criados.users.push(u.user.id);
    const { data: op, error } = await db.from('operators').insert({
      user_id: u.user.id, name: `Teste ${sufixo}`, slug: `teste-${sufixo}-${Date.now()}`,
      operator_type: 'activity', email,
    }).select('id').single();
    if (error) throw error;
    criados.operators.push(op.id);
    return op.id;
  }

  async function novaActividade(operatorId) {
    const { data, error } = await db.from('units').insert({
      operator_id: operatorId, name: 'Volta a ilha', unit_type: 'Tour', base_price: 40,
      capacity: 20, uses_departures: true,
    }).select('id').single();
    if (error) throw error;
    return data.id;
  }

  async function novaSaida(operatorId, unitId, hora, capacidade, modo = 'shared') {
    const { data, error } = await db.from('departures').insert({
      operator_id: operatorId, unit_id: unitId, date: DATA, start_time: hora,
      capacity: capacidade, pickup_mode: modo,
    }).select('id').single();
    if (error) throw error;
    return data.id;
  }

  function reserva(operatorId, unitId, saidaId, hora, pessoas, extra = {}) {
    return db.from('reservations').insert({
      operator_id: operatorId, unit_id: unitId, departure_id: saidaId,
      customer_name: 'Cliente teste', customer_email: 'cliente@saldesk.test',
      check_in: DATA, check_out: DATA, start_time: hora, guests: pessoas,
      total_price: 40 * pessoas, status: 'pending', ...extra,
    }).select('id').single();
  }

  async function lugaresOcupados(saidaId) {
    const { data, error } = await db.from('reservations').select('guests')
      .eq('departure_id', saidaId).in('status', ['pending', 'confirmed', 'checked_in']);
    if (error) throw error;
    return data.reduce((s, r) => s + r.guests, 0);
  }

  beforeAll(() => {
    db = createClient(URL_TESTE, CHAVE, { auth: { persistSession: false } });
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of criados.operators) {
      await db.from('partner_bookings').delete().eq('seller_operator_id', id);
      await db.from('partner_bookings').delete().eq('provider_operator_id', id);
      await db.from('reservations').delete().eq('operator_id', id);
      await db.from('ota_reservation_holds').delete().eq('operator_id', id);
      await db.from('operators').delete().eq('id', id);
    }
    for (const id of criados.users) await db.auth.admin.deleteUser(id);
  });

  test('ultimo lugar: 10 pedidos ao mesmo tempo, so 1 entra', async () => {
    const op = await novoOperador('ultimo');
    const un = await novaActividade(op);
    const saida = await novaSaida(op, un, '09:00', 4);
    const { error: e0 } = await reserva(op, un, saida, '09:00', 3);
    expect(e0).toBeNull();

    const resultados = await Promise.all(
      Array.from({ length: 10 }, () => reserva(op, un, saida, '09:00', 1)));
    const aceites = resultados.filter((r) => !r.error);
    const recusas = resultados.filter((r) => r.error);

    expect(aceites).toHaveLength(1);
    expect(recusas.every((r) => /DEPARTURE_FULL/.test(r.error.message))).toBe(true);
    expect(await lugaresOcupados(saida)).toBe(4);
  });

  test('quota do pickup: 6 pedidos ao mesmo tempo para quota 2, so 2 entram', async () => {
    const op = await novoOperador('quota');
    const un = await novaActividade(op);
    const { data: pp, error: ep } = await db.from('pickup_points')
      .insert({ operator_id: op, name_pt: 'Hotel Teste' }).select('id').single();
    expect(ep).toBeNull();
    const { error: eu } = await db.from('unit_pickups')
      .insert({ operator_id: op, unit_id: un, pickup_point_id: pp.id, quota: 2 });
    expect(eu).toBeNull();
    const saida = await novaSaida(op, un, '10:00', 12, 'quota');

    const resultados = await Promise.all(
      Array.from({ length: 6 }, () => reserva(op, un, saida, '10:00', 1, { pickup_point_id: pp.id })));
    const aceites = resultados.filter((r) => !r.error);

    expect(aceites).toHaveLength(2);
    expect(resultados.filter((r) => r.error)
      .every((r) => /PICKUP_FULL/.test(r.error.message))).toBe(true);
    // Sem pickup (ou noutro) ainda ha lugar na saida
    const { error: livre } = await reserva(op, un, saida, '10:00', 1);
    expect(livre).toBeNull();
  });

  test('GYG e pagina publica ao mesmo tempo nunca passam a capacidade', async () => {
    const op = await novoOperador('gyg');
    const un = await novaActividade(op);
    const saida = await novaSaida(op, un, '14:00', 5);
    const expira = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const pedidos = [];
    for (let i = 0; i < 4; i += 1) {
      pedidos.push(db.from('ota_reservation_holds').insert({
        operator_id: op, unit_id: un, departure_id: saida, check_in: DATA, check_out: DATA,
        start_time: '14:00', participants: 2, expires_at: expira,
      }).select('id').single());
      pedidos.push(reserva(op, un, saida, '14:00', 2));
    }
    const resultados = await Promise.all(pedidos);
    const aceites = resultados.filter((r) => !r.error);

    expect(aceites).toHaveLength(2); // 2 + 2 = 4 de 5; um terceiro de 2 ja nao cabe
    const { data: retidos } = await db.from('ota_reservation_holds')
      .select('participants').eq('departure_id', saida).eq('status', 'held');
    const total = (await lugaresOcupados(saida)) + retidos.reduce((s, h) => s + h.participants, 0);
    expect(total).toBeLessThanOrEqual(5);
  });

  test('saida fechada: o gatilho so aceita a reserva que converte um retido valido dessa saida', async () => {
    const op = await novoOperador('fechada');
    const un = await novaActividade(op);
    const saida = await novaSaida(op, un, '09:00', 6);
    const outra = await novaSaida(op, un, '14:00', 6);
    const retido = async (departureId, hora, extra = {}) => {
      const { data, error } = await db.from('ota_reservation_holds').insert({
        operator_id: op, unit_id: un, departure_id: departureId, channel: 'getyourguide', external_ref: `F-${Math.random()}`,
        check_in: DATA, check_out: DATA, start_time: hora, participants: 2, status: 'held',
        expires_at: new Date(Date.now() + 3600000).toISOString(), ...extra,
      }).select('id').single();
      if (error) throw error;
      return data.id;
    };
    const bom = await retido(saida, '09:00');
    const doutra = await retido(outra, '14:00');
    const vencido = await retido(saida, '09:00', { expires_at: new Date(Date.now() - 60000).toISOString() });
    const { error } = await db.from('departures').update({ status: 'closed' }).eq('id', saida);
    expect(error).toBeNull();

    const tentar = (pessoas, extra) => reserva(op, un, saida, '09:00', pessoas, extra);
    for (const [pessoas, extra] of [[1, {}], [2, { ota_hold_id: doutra }], [2, { ota_hold_id: vencido }], [3, { ota_hold_id: bom }]]) {
      expect((await tentar(pessoas, extra)).error?.message).toMatch(/DEPARTURE_CLOSED/);
    }
    expect((await tentar(2, { ota_hold_id: bom })).error).toBeNull();
    expect(await lugaresOcupados(saida)).toBe(2);
  });

  test('apagar uma saida sem reservas solta o retido que la estava', async () => {
    const op = await novoOperador('apagada');
    const un = await novaActividade(op);
    const saida = await novaSaida(op, un, '09:00', 6);
    const { data: h, error: eh } = await db.from('ota_reservation_holds').insert({
      operator_id: op, unit_id: un, departure_id: saida, channel: 'getyourguide', external_ref: `A-${Date.now()}`,
      check_in: DATA, check_out: DATA, start_time: '09:00', participants: 2, status: 'cancelled', expires_at: new Date().toISOString(),
    }).select('id').single();
    expect(eh).toBeNull();
    expect((await db.from('departures').delete().eq('id', saida)).error).toBeNull();
    const { data } = await db.from('ota_reservation_holds').select('departure_id').eq('id', h.id).single();
    expect(data.departure_id).toBeNull();
  });

  test('isolamento: saida nao pode apontar para actividade de outro operador', async () => {
    const opA = await novoOperador('isolA');
    const opB = await novoOperador('isolB');
    const unA = await novaActividade(opA);
    const { error } = await db.from('departures').insert({
      operator_id: opB, unit_id: unA, date: DATA, start_time: '08:00', capacity: 4,
    });
    expect(error).not.toBeNull();
    expect(error.code).toBe('23503');
  });

  test('isolamento: reserva do operador B numa saida do operador A e recusada', async () => {
    const opA = await novoOperador('cruzA');
    const opB = await novoOperador('cruzB');
    const unA = await novaActividade(opA);
    const saidaA = await novaSaida(opA, unA, '16:00', 4);
    const { error } = await reserva(opB, unA, saidaA, '16:00', 1);
    expect(error).not.toBeNull();
    expect(error.message).toMatch(/DEPARTURE_MISMATCH/);
  });

  test('saida nova tem capacity_custom falso', async () => {
    const op = await novoOperador('custom');
    const un = await novaActividade(op);
    const saida = await novaSaida(op, un, '07:00', 6);
    const { data, error } = await db.from('departures')
      .select('capacity_custom').eq('id', saida).single();
    expect(error).toBeNull();
    expect(data.capacity_custom).toBe(false);
  });

  test('reserva de parceiro numa saida cheia e recusada pela BD', async () => {
    const vendedor = await novoOperador('vend');
    const prestador = await novoOperador('prest');
    const unV = await novaActividade(vendedor);
    const unP = await novaActividade(prestador);
    const { data: rv, error: ev } = await reserva(vendedor, unV, null, '11:00', 1);
    expect(ev).toBeNull();
    const saida = await novaSaida(prestador, unP, '11:00', 2);
    const { error: e0 } = await reserva(prestador, unP, saida, '11:00', 2);
    expect(e0).toBeNull();

    const { error } = await db.rpc('criar_reserva_parceiro', {
      p_provider_operator_id: prestador, p_unit_id: unP, p_customer_id: null,
      p_customer_name: 'Cliente teste', p_customer_email: 'cliente@saldesk.test',
      p_customer_phone: null, p_service_date: DATA, p_start_time: '11:00', p_guests: 1,
      p_capacity: 10, p_partner_total: 30, p_notes: null, p_seller_operator_id: vendedor,
      p_seller_reservation_id: rv.id, p_offer_id: null, p_unit_name: 'Volta a ilha',
      p_sale_price: 40, p_currency: 'EUR', p_cancel_deadline: null,
      p_departure_id: saida,
    });
    expect(error).not.toBeNull();
    expect(error.message).toMatch(/DEPARTURE_FULL/);
  });
});
