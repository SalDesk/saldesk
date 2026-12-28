/* API de saidas contra a BD de testes: o updateUnit, o PATCH e os locais de recolha reais, com os
   gatilhos da migracao 085. Corre so quando existe backend/.env.test (projecto Supabase saldesk-testes);
   sem esse ficheiro os testes ficam saltados. Nunca aponta para producao nem chama a GYG. */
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

const mockLigacao = { db: null };
jest.mock('../../config/supabase', () => ({ supabaseAdmin: { from: (t) => mockLigacao.db.from(t) } }));
jest.mock('../../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('axios', () => ({ post: jest.fn(() => Promise.resolve({})) }));
jest.mock('../../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../../helpers/avisosReserva', () => ({ avisarNovaReserva: jest.fn(() => Promise.resolve()) }));
jest.mock('../../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../../messaging/service', () => ({ enfileirarAutomacao: jest.fn() }));

const { chamar } = require('../apoio/bdMemoria');
const { updateUnit } = require('../../controllers/unitsController');
const saidas = require('../../controllers/departuresController');
const pontos = require('../../controllers/pickupPointsController');
const { createReservation } = require('../../controllers/gygIntegratorController');
const { prepararPagamento } = require('../../helpers/lugarRetido');

jest.setTimeout(60000);

descrever('API de saidas (BD de testes)', () => {
  let db;
  const criados = { users: [], operators: [] };
  const DATA = '2027-04-25';
  const ficha = (...slots) => JSON.stringify({ time_slots: slots.map(([time, capacity]) => ({ time, capacity })) });

  async function novaActividade(sufixo, extra = {}) {
    const marca = `${sufixo}-${Date.now()}`;
    const email = `teste-api-${marca}@saldesk.test`;
    const { data: u, error: eu } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (eu) throw eu;
    criados.users.push(u.user.id);
    const { data: op, error: eo } = await db.from('operators').insert({
      user_id: u.user.id, name: `Teste API ${sufixo}`, slug: `teste-api-${marca}`, operator_type: 'activity', email,
    }).select('id').single();
    if (eo) throw eo;
    criados.operators.push(op.id);
    const { data: unit, error } = await db.from('units').insert({
      operator_id: op.id, name: 'Volta a ilha', unit_type: 'Tour', base_price: 40, capacity: 20, status: 'active',
      ota_product_ids: { getyourguide: `TESTE-${marca}` }, description: ficha(['09:00', 4], ['14:00', 6]), ...extra,
    }).select('id, operator_id, ota_product_ids').single();
    if (error) throw error;
    return { ...unit, produto: unit.ota_product_ids.getyourguide, marca };
  }

  async function inserir(tabela, linha) {
    const { data, error } = await db.from(tabela).insert(linha).select('id').single();
    if (error) throw error;
    return data.id;
  }
  const reservar = (un, pessoas, extra = {}) => inserir('reservations', {
    operator_id: un.operator_id, unit_id: un.id, customer_name: 'Cliente teste', customer_email: 'cliente@saldesk.test',
    check_in: DATA, check_out: DATA, start_time: '09:00', guests: pessoas, total_price: 40 * pessoas, status: 'confirmed', ...extra,
  });
  const reter = (un, pessoas, extra = {}) => inserir('ota_reservation_holds', {
    operator_id: un.operator_id, unit_id: un.id, channel: 'getyourguide', external_ref: `R-${un.marca}`, check_in: DATA, check_out: DATA,
    start_time: '09:00', participants: pessoas, total_price: 40, status: 'held', expires_at: new Date(Date.now() + 3600000).toISOString(), ...extra,
  });
  async function saidaDe(tabela, id) {
    const { data, error } = await db.from(tabela).select('departure_id').eq('id', id).single();
    if (error) throw error;
    return data.departure_id;
  }
  async function comErro(promessa) {
    const r = await promessa;
    if (r.lancou) throw r.lancou;
    return r;
  }
  const quem = (un) => ({ operator: { id: un.operator_id } });
  const editar = (un, body) => comErro(chamar(updateUnit, { ...quem(un), params: { id: un.id }, body }));
  const mudar = (un, body) => comErro(chamar(saidas.mudar, { ...quem(un), body: { unit_id: un.id, date: DATA, start_time: '09:00', ...body } }));
  const listar = async (un, from = DATA, to = DATA) => (await comErro(chamar(saidas.listar, { ...quem(un), query: { unit_id: un.id, from, to } }))).corpo.data;
  const pedirGyg = (un, pessoas, ref) => comErro(chamar(createReservation, {
    body: { data: { productId: un.produto, dateTime: `${DATA}T09:00:00-01:00`, gygBookingReference: ref, bookingItems: [{ category: 'ADULT', count: pessoas }] } },
  }));

  beforeAll(() => {
    db = createClient(URL_TESTE, CHAVE, { auth: { persistSession: false } });
    mockLigacao.db = db;
  });

  afterAll(async () => {
    if (!db) return;
    const falhas = [];
    const apagar = async (consulta) => { const { error } = await consulta; if (error) falhas.push(error.message); };
    for (const id of criados.operators) {
      await apagar(db.from('reservations').delete().eq('operator_id', id));
      await apagar(db.from('ota_reservation_holds').delete().eq('operator_id', id));
      await apagar(db.from('unit_pickups').delete().eq('operator_id', id));
      await apagar(db.from('operators').delete().eq('id', id));
    }
    for (const id of criados.users) await apagar(db.auth.admin.deleteUser(id));
    expect(falhas).toEqual([]);
  });

  test('ligar as saidas liga reservas e retidos, e o que nao cabe fica por ligar com aviso', async () => {
    const un = await novaActividade('ligar');
    const r1 = await reservar(un, 2);
    const h1 = await reter(un, 1);
    const naoCabe = await reservar(un, 2, { status: 'pending' });
    const cabe = await reservar(un, 1);
    const tarde = await reservar(un, 6, { start_time: '14:00', is_group_booking: true });
    const semHorario = await reservar(un, 1, { start_time: '11:30' });
    const cancelada = await reservar(un, 1, { status: 'cancelled' });

    const r = await editar(un, { uses_departures: true });
    expect(r.status).toBe(200);
    expect(r.corpo.data.uses_departures).toBe(true);
    expect(r.corpo.warnings).toEqual([
      { reservation_id: naoCabe, date: DATA, start_time: '09:00', code: 'DEPARTURE_FULL' },
      { reservation_id: semHorario, date: DATA, start_time: '11:30', code: 'INVALID_TIME_SLOT' },
    ]);
    const manha = await saidaDe('reservations', r1);
    expect(manha).toBeTruthy();
    expect(await saidaDe('ota_reservation_holds', h1)).toBe(manha);
    expect(await saidaDe('reservations', cabe)).toBe(manha);
    expect(await saidaDe('reservations', tarde)).toBeTruthy();
    for (const id of [naoCabe, semHorario, cancelada]) expect(await saidaDe('reservations', id)).toBeNull();

    expect(await listar(un)).toEqual([
      { date: DATA, start_time: '09:00', departure_id: manha, capacity: 4, status: 'open', capacity_custom: false, pickup_mode: 'shared', booked: 5, held: 1, private: false, blocked: false },
      { date: DATA, start_time: '14:00', departure_id: await saidaDe('reservations', tarde), capacity: 6, status: 'open', capacity_custom: false, pickup_mode: 'shared', booked: 6, held: 0, private: true, blocked: false },
    ]);

    /* Repetir nao muda nada e volta a avisar */
    expect((await editar(un, { uses_departures: true })).corpo.warnings).toEqual(r.corpo.warnings);
    expect(await saidaDe('reservations', r1)).toBe(manha);
  });

  test('um retido que substitui uma reserva da mesma referencia fica sem saida', async () => {
    const un = await novaActividade('troca');
    const antigo = await reter(un, 3, { status: 'booked' });
    const reserva = await reservar(un, 3, { ota_hold_id: antigo, source: 'getyourguide' });
    const novo = await reter(un, 4);
    expect((await editar(un, { uses_departures: true })).corpo.warnings).toEqual([]);
    expect(await saidaDe('reservations', reserva)).toBeTruthy();
    expect(await saidaDe('ota_reservation_holds', novo)).toBeNull();
  });

  test('depois de ligar, tres pedidos ao mesmo tempo para o ultimo lugar: so um entra', async () => {
    const un = await novaActividade('ultimo');
    await reservar(un, 3);
    await editar(un, { uses_departures: true });
    const respostas = await Promise.all(['a', 'b', 'c'].map((s) => pedirGyg(un, 1, `${un.marca}-${s}`)));
    expect(respostas.filter((r) => r.corpo.data)).toHaveLength(1);
    expect(respostas.filter((r) => r.corpo.errorCode === 'NO_AVAILABILITY')).toHaveLength(2);
    expect((await listar(un))[0]).toMatchObject({ booked: 3, held: 1 });
  });

  test('baixar os lugares: recusado abaixo dos reservados ou retidos, aceite no limite', async () => {
    const un = await novaActividade('baixar');
    await reservar(un, 2);
    await reter(un, 1);
    await editar(un, { uses_departures: true });
    expect(await mudar(un, { capacity: 1 })).toMatchObject({ status: 409, corpo: { code: 'CAPACITY_BELOW_BOOKED' } });
    expect(await mudar(un, { capacity: 2 })).toMatchObject({ status: 409, corpo: { code: 'CAPACITY_BELOW_BOOKED' } });
    expect((await listar(un))[0]).toMatchObject({ capacity: 4, capacity_custom: false });
    expect((await mudar(un, { capacity: 3 })).corpo.data).toMatchObject({ capacity: 3, capacity_custom: true, booked: 2, held: 1 });
    expect((await mudar(un, { status: 'closed' })).corpo.data).toMatchObject({ status: 'closed', capacity: 3, capacity_custom: true });
    expect((await pedirGyg(un, 1, `${un.marca}-x`)).corpo.errorCode).toBe('NO_AVAILABILITY');
  });

  test('subir os lugares pelo PATCH liga a reserva recusada, que passa a contar na quota e na saida', async () => {
    const un = await novaActividade('subir', { description: ficha(['09:00', 10]), pickup_mode: 'quota' });
    const hotel = await inserir('pickup_points', { operator_id: un.operator_id, name_pt: 'Hotel A' });
    await inserir('unit_pickups', { operator_id: un.operator_id, unit_id: un.id, pickup_point_id: hotel, quota: 4 });
    const primeira = await reservar(un, 8);
    const grupo = await reservar(un, 4, { pickup_point_id: hotel });
    const cheia = [{ reservation_id: grupo, date: DATA, start_time: '09:00', code: 'DEPARTURE_FULL' }];
    expect((await editar(un, { uses_departures: true })).corpo.warnings).toEqual(cheia);
    const saida = await saidaDe('reservations', primeira);

    /* 11 lugares ainda nao chegam para as 12 pessoas */
    const pouco = await mudar(un, { capacity: 11 });
    expect(pouco.corpo).toMatchObject({ data: { capacity: 11, booked: 12 }, warnings: cheia });
    expect(await saidaDe('reservations', grupo)).toBeNull();

    const r = await mudar(un, { capacity: 20 });
    expect(r.corpo.warnings).toEqual([]);
    expect(r.corpo.data).toMatchObject({ departure_id: saida, capacity: 20, booked: 12, held: 0 });
    expect(await saidaDe('reservations', grupo)).toBe(saida);

    /* Da quinta a oitava pessoa no Hotel A */
    const locais = await comErro(chamar(pontos.disponiveis, { ...quem(un), params: { id: un.id }, query: { date: DATA, time: '09:00' } }));
    expect(locais.corpo.data[0]).toMatchObject({ pickup_point_id: hotel, remaining: 0 });
    for (const pessoas of [4, 1]) {
      await expect(reservar(un, pessoas, { departure_id: saida, pickup_point_id: hotel })).rejects.toMatchObject({ message: expect.stringContaining('PICKUP_FULL') });
    }

    await reservar(un, 7, { departure_id: saida });
    const respostas = await Promise.all(['a', 'b'].map((s) => pedirGyg(un, 1, `${un.marca}-${s}`)));
    expect(respostas.filter((x) => x.corpo.data)).toHaveLength(1);
    expect(respostas.filter((x) => x.corpo.errorCode === 'NO_AVAILABILITY')).toHaveLength(1);
    expect((await listar(un))[0]).toMatchObject({ capacity: 20, booked: 19, held: 1 });
  });

  test('subir a quota de um local liga a reserva recusada com PICKUP_FULL no mesmo pedido', async () => {
    const un = await novaActividade('quota', { description: ficha(['09:00', 10]), pickup_mode: 'quota' });
    const hotel = await inserir('pickup_points', { operator_id: un.operator_id, name_pt: 'Hotel A' });
    const gravar = (quota) => comErro(chamar(pontos.substituirDaActividade, { ...quem(un), params: { id: un.id }, body: [{ pickup_point_id: hotel, quota }] }));
    expect((await gravar(2)).corpo.warnings).toEqual([]); // saidas ainda desligadas
    const primeira = await reservar(un, 2, { pickup_point_id: hotel });
    const segunda = await reservar(un, 3, { pickup_point_id: hotel });
    const cheia = [{ reservation_id: segunda, date: DATA, start_time: '09:00', code: 'PICKUP_FULL' }];
    expect((await editar(un, { uses_departures: true })).corpo.warnings).toEqual(cheia);
    const saida = await saidaDe('reservations', primeira);
    expect(saida).toBeTruthy();

    expect((await gravar(4)).corpo).toMatchObject({ data: [{ quota: 4 }], warnings: cheia });
    expect(await saidaDe('reservations', segunda)).toBeNull();
    expect((await gravar(5)).corpo).toMatchObject({ data: [{ quota: 5 }], warnings: [] });
    expect(await saidaDe('reservations', segunda)).toBe(saida);
  });

  test('duas reservas por pagar, de antes das saidas, voltam ao mesmo tempo para o ultimo lugar: so uma volta', async () => {
    const un = await novaActividade('repor');
    await reservar(un, 3);
    const porPagar = { status: 'cancelled', cancel_reason: 'payment_not_completed', payment_method: 'paypal', source: 'public' };
    const ids = [await reservar(un, 1, porPagar), await reservar(un, 1, porPagar)];
    await editar(un, { uses_departures: true });
    const respostas = await Promise.all(ids.map((id) => prepararPagamento(db, id)));
    expect(respostas.map((x) => (x.ok ? 'ok' : x.code)).sort()).toEqual(['HOLD_EXPIRED', 'ok']);
    expect(await saidaDe('reservations', ids[respostas.findIndex((x) => x.ok)])).toBeTruthy();
    expect((await listar(un))[0]).toMatchObject({ capacity: 4, booked: 4 });
  });

  test('desligar e voltar a ligar: as reservas feitas entretanto ficam ligadas', async () => {
    const un = await novaActividade('voltar');
    const antes = await reservar(un, 1);
    await editar(un, { uses_departures: true });
    const saida = await saidaDe('reservations', antes);
    expect(saida).toBeTruthy();
    await editar(un, { uses_departures: false });
    expect(await saidaDe('reservations', antes)).toBe(saida);
    const { corpo } = await pedirGyg(un, 1, `${un.marca}-meio`);
    const meio = await reservar(un, 1);
    expect(await saidaDe('ota_reservation_holds', corpo.data.reservationReference)).toBeNull();
    expect((await listar(un))[0]).toMatchObject({ departure_id: saida, booked: 2, held: 1 });
    expect((await editar(un, { uses_departures: true })).corpo.warnings).toEqual([]);
    expect(await saidaDe('reservations', meio)).toBe(saida);
    expect(await saidaDe('ota_reservation_holds', corpo.data.reservationReference)).toBe(saida);
  });

  test('mudar os horarios e o modo de recolha: so as saidas futuras que podem mudar', async () => {
    const un = await novaActividade('horario', { uses_departures: true });
    const nova = (date, extra = {}) => inserir('departures', { operator_id: un.operator_id, unit_id: un.id, date, start_time: '09:00', capacity: 4, ...extra });
    const passada = await nova('2026-01-10');
    const cheia = await nova(DATA);
    await reservar(un, 3, { departure_id: cheia });
    const livre = await nova('2027-04-26');
    const aMao = await nova('2027-04-27', { capacity_custom: true });

    const r = await editar(un, { description: ficha(['09:00', 2], ['14:00', 6]), pickup_mode: 'quota' });
    expect(r.corpo.warnings).toEqual([{ date: DATA, start_time: '09:00', code: 'CAPACITY_BELOW_BOOKED' }]);
    const { data, error } = await db.from('departures').select('id, capacity, pickup_mode').eq('unit_id', un.id);
    expect(error).toBeNull();
    expect(Object.fromEntries(data.map((d) => [d.id, [d.capacity, d.pickup_mode]]))).toEqual({
      [passada]: [4, 'shared'], [cheia]: [4, 'quota'], [livre]: [2, 'quota'], [aMao]: [4, 'quota'],
    });
    expect((await editar(un, { description: ficha() })).corpo.code).toBe('DEPARTURES_NEED_TIME_SLOTS');
  });

  test('locais de recolha: gravar, substituir, desactivar o que esta em uso e isolamento', async () => {
    const un = await novaActividade('recolha');
    const outro = await novaActividade('recolha-b');
    const criar = async (u, corpo) => (await comErro(chamar(pontos.criar, { ...quem(u), body: corpo }))).corpo.data;
    const gravar = (body) => comErro(chamar(pontos.substituirDaActividade, { ...quem(un), params: { id: un.id }, body }));
    const apagar = (id) => comErro(chamar(pontos.eliminar, { ...quem(un), params: { id } }));
    const a = await criar(un, { name_pt: 'Hotel A', lat: 16.5987, lng: -22.9046 });
    const b = await criar(un, { name_pt: 'Hotel B' });
    const alheio = await criar(outro, { name_pt: 'Hotel Z' });
    expect(a).toMatchObject({ name_pt: 'Hotel A', lat: 16.5987, lng: -22.9046, active: true });

    expect((await gravar([{ pickup_point_id: a.id, price: 5.5, minutes_before: 30 }, { pickup_point_id: b.id, quota: 3 }])).corpo.data).toEqual([
      { pickup_point_id: a.id, name_pt: 'Hotel A', name_en: null, address: null, point_active: true, minutes_before: 30, price: 5.5, quota: null, active: true, sort: 0 },
      { pickup_point_id: b.id, name_pt: 'Hotel B', name_en: null, address: null, point_active: true, minutes_before: 0, price: 0, quota: 3, active: true, sort: 1 },
    ]);
    expect((await gravar([{ pickup_point_id: alheio.id }])).corpo.code).toBe('INVALID_PICKUP');
    const r = await gravar([{ pickup_point_id: a.id, price: 7 }]);
    expect(r.corpo.data.map((p) => [p.pickup_point_id, p.price])).toEqual([[a.id, 7]]);
    const disponiveis = await comErro(chamar(pontos.disponiveis, { ...quem(un), params: { id: un.id }, query: { date: DATA, time: '09:00' } }));
    expect(disponiveis.corpo.data).toMatchObject([{ pickup_point_id: a.id, price: 7, pickup_time: '09:00', price_basis: 'person' }]);

    expect((await apagar(a.id)).corpo.data).toEqual({ deactivated: true });
    expect((await apagar(b.id)).corpo.data).toEqual({ deactivated: false });
    expect((await apagar(alheio.id)).status).toBe(404);
    expect((await apagar('nao-e-um-uuid')).status).toBe(404);
    expect((await gravar([])).corpo.data).toEqual([]);
    expect(await chamar(saidas.listar, { ...quem(un), query: { unit_id: outro.id, from: DATA, to: DATA } })).toMatchObject({ status: 404 });
  });
});
