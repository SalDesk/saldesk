/* GetYourGuide contra a BD de testes: o controlador real (reserve e book) com os gatilhos da
   migracao 085, e o cron dos retidos vencidos. Corre so quando existe backend/.env.test (projecto
   Supabase saldesk-testes); sem esse ficheiro os testes ficam saltados. Nunca aponta para producao
   nem chama a GYG: axios, emails e avisos sao simulados. */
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

/* falharRetido: a actualizacao do retido para 'booked' falha, como numa quebra de ligacao */
const mockLigacao = { db: null, falharRetido: false };
jest.mock('../../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../../config/supabase', () => ({
  supabaseAdmin: {
    from: (t) => {
      const q = mockLigacao.db.from(t);
      if (t !== 'ota_reservation_holds' || !mockLigacao.falharRetido) return q;
      const update = q.update.bind(q);
      q.update = (v) => (v.status === 'booked' ? { eq: () => Promise.resolve({ error: { message: 'ligacao perdida' } }) } : update(v));
      return q;
    },
  },
}));
jest.mock('axios', () => ({ post: jest.fn(() => Promise.resolve({})) }));
jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('../../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../../helpers/avisosReserva', () => ({ avisarNovaReserva: jest.fn(() => Promise.resolve()) }));
jest.mock('../../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../../messaging/service', () => ({ enfileirarAutomacao: jest.fn() }));
jest.mock('../../messaging/context', () => ({ nomeDoGuia: jest.fn() }));
jest.mock('../../services/pedidoAvaliacaoService', () => ({ enviarPedidosAutomaticos: jest.fn() }));

const { queryAvailability, createReservation, createBooking } = require('../../controllers/gygIntegratorController');
const { expirarRetidosGyg } = require('../../services/cronService');
const { avisarNovaReserva } = require('../../helpers/avisosReserva');

jest.setTimeout(60000);

descrever('GYG com saidas (BD de testes)', () => {
  let db;
  const criados = { users: [], operators: [] };
  const DATA = '2027-04-20';

  async function novaActividade(sufixo, { slots, tipo = 'activity', ...extra } = {}) {
    const marca = `${sufixo}-${Date.now()}`;
    const email = `teste-gyg-${marca}@saldesk.test`;
    const { data: u, error: eu } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (eu) throw eu;
    criados.users.push(u.user.id);
    const { data: op, error: eo } = await db.from('operators').insert({
      user_id: u.user.id, name: `Teste GYG ${sufixo}`, slug: `teste-gyg-${marca}`, operator_type: tipo, email,
    }).select('id').single();
    if (eo) throw eo;
    criados.operators.push(op.id);
    const { data: unit, error } = await db.from('units').insert({
      operator_id: op.id, name: 'Volta a ilha', unit_type: 'Tour', base_price: 40, capacity: 4, status: 'active',
      uses_departures: true, ota_product_ids: { getyourguide: `TESTE-${marca}` },
      description: JSON.stringify({ time_slots: slots || [{ time: '09:00', capacity: 4 }, { time: '14:00', capacity: 4 }] }), ...extra,
    }).select('id, operator_id, ota_product_ids').single();
    if (error) throw error;
    return { ...unit, produto: unit.ota_product_ids.getyourguide, ref: `GYG-${marca}` };
  }

  async function chamar(fn, pedido) {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    const next = jest.fn();
    await fn({ query: {}, body: {}, ...pedido }, res, next);
    if (next.mock.calls.length) throw next.mock.calls[0][0];
    return res.json.mock.calls[0][0];
  }
  const reservar = (un, pessoas, { hora = '09:00', ref = un.ref } = {}) => chamar(createReservation, {
    body: { data: { productId: un.produto, dateTime: `${DATA}T${hora}:00-01:00`, gygBookingReference: ref, bookingItems: [{ category: 'ADULT', count: pessoas }] } },
  });
  const confirmar = (un, retidoId, pessoas, { ref = un.ref } = {}) => chamar(createBooking, {
    body: {
      data: {
        reservationReference: retidoId, gygBookingReference: ref, comment: 'teste', bookingItems: [{ category: 'ADULT', count: pessoas }],
        travelers: [{ email: 'cliente@saldesk.test', firstName: 'Cliente', lastName: 'Teste', phoneNumber: '1' }],
      },
    },
  });
  async function reservarEConfirmar(un, pessoas, opcoes) {
    const r = await reservar(un, pessoas, opcoes);
    expect(r.errorCode).toBeUndefined();
    const b = await confirmar(un, r.data.reservationReference, pessoas, opcoes);
    expect(b.errorCode).toBeUndefined();
    return b.data.bookingReference;
  }
  async function reservas(un) {
    const { data, error } = await db.from('reservations')
      .select('id, status, guests, check_in, check_out, start_time, departure_id, ota_hold_id').eq('unit_id', un.id);
    if (error) throw error;
    return data;
  }
  const activas = async (un) => (await reservas(un)).filter((r) => r.status === 'confirmed');

  beforeAll(() => {
    db = createClient(URL_TESTE, CHAVE, { auth: { persistSession: false } });
    mockLigacao.db = db;
    ['GYG_NOTIFY_AVAILABILITY_URL', 'GYG_NOTIFY_USERNAME', 'GYG_NOTIFY_PASSWORD'].forEach((k) => { delete process.env[k]; });
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of criados.operators) {
      await db.from('reservations').delete().eq('operator_id', id);
      await db.from('ota_reservation_holds').delete().eq('operator_id', id);
      await db.from('operators').delete().eq('id', id);
    }
    for (const id of criados.users) await db.auth.admin.deleteUser(id);
  });

  test('duas reservas GYG no mesmo dia em horarios diferentes sao aceites', async () => {
    const un = await novaActividade('horas');
    await reservarEConfirmar(un, 2, { ref: `${un.ref}-a` });
    await reservarEConfirmar(un, 2, { hora: '14:00', ref: `${un.ref}-b` });
    const lista = await activas(un);
    expect(lista.map((r) => r.start_time).sort()).toEqual(['09:00:00', '14:00:00']);
    lista.forEach((r) => {
      expect(r).toMatchObject({ check_in: DATA, check_out: DATA });
      expect(r.departure_id).toBeTruthy();
      expect(r.ota_hold_id).toBeTruthy();
    });
  });

  test('sem horarios: duas reservas no mesmo dia ate a capacidade', async () => {
    const un = await novaActividade('dia', { slots: [], uses_departures: false });
    await reservarEConfirmar(un, 2, { hora: '00:00', ref: `${un.ref}-a` });
    await reservarEConfirmar(un, 2, { hora: '00:00', ref: `${un.ref}-b` });
    expect((await reservar(un, 1, { hora: '00:00', ref: `${un.ref}-c` })).errorCode).toBe('NO_AVAILABILITY');
    expect(await activas(un)).toHaveLength(2);
  });

  test('mudar quantidade de 3 para 4 numa saida de 4 e aceite', async () => {
    const un = await novaActividade('muda');
    const antiga = await reservarEConfirmar(un, 3);
    const nova = await reservarEConfirmar(un, 4);
    const lista = await reservas(un);
    expect(lista.find((r) => r.id === antiga).status).toBe('cancelled');
    expect(lista.find((r) => r.id === nova)).toMatchObject({ status: 'confirmed', guests: 4, departure_id: lista.find((r) => r.id === antiga).departure_id });
    const { data: retidos } = await db.from('ota_reservation_holds').select('status, reservation_id, departure_id').eq('unit_id', un.id).order('created_at');
    expect(retidos.map((h) => [h.status, h.departure_id !== null])).toEqual([['cancelled', true], ['booked', false]]);
    expect(retidos[1].reservation_id).toBe(nova);
  });

  test('mudar quantidade: se outro ocupa o lugar entretanto, a reserva antiga fica de pe', async () => {
    const un = await novaActividade('repor');
    const antiga = await reservarEConfirmar(un, 3);
    const r = await reservar(un, 4);
    const [{ departure_id: saida }] = await reservas(un);
    const { error } = await db.from('reservations').insert({
      operator_id: un.operator_id, unit_id: un.id, departure_id: saida, customer_name: 'Outro', customer_email: 'outro@saldesk.test',
      check_in: DATA, check_out: DATA, start_time: '09:00', guests: 1, total_price: 40, status: 'confirmed',
    });
    expect(error).toBeNull();
    expect((await confirmar(un, r.data.reservationReference, 4)).errorCode).toBe('NO_AVAILABILITY');
    const lista = await activas(un);
    expect(lista).toHaveLength(2);
    expect(lista.find((x) => x.id === antiga)).toMatchObject({ guests: 3, departure_id: saida });
  });

  test('duas reservas ao mesmo tempo para os ultimos lugares: so uma entra', async () => {
    const un = await novaActividade('corrida');
    const respostas = await Promise.all(['a', 'b', 'c'].map((s) => reservar(un, 3, { ref: `${un.ref}-${s}` })));
    expect(respostas.filter((r) => r.data)).toHaveLength(1);
    expect(respostas.filter((r) => r.errorCode === 'NO_AVAILABILITY')).toHaveLength(2);
  });

  test.each([['com horarios', '09:00', {}], ['sem horarios', '00:00', { slots: [] }]])(
    'sem saidas, %s: tres reserve ao mesmo tempo para os ultimos lugares, so um fica', async (nome, hora, extra) => {
      const un = await novaActividade(nome.replace(' ', '-'), { uses_departures: false, ...extra });
      const respostas = await Promise.all(['a', 'b', 'c'].map((s) => reservar(un, 3, { hora, ref: `${un.ref}-${s}` })));
      expect(respostas.filter((r) => r.data)).toHaveLength(1);
      const { data } = await db.from('ota_reservation_holds').select('status').eq('unit_id', un.id).eq('status', 'held');
      expect(data).toHaveLength(1);
    });

  test.each([['com saidas', {}], ['sem saidas', { uses_departures: false }]])('book repetido em paralelo e em sequencia (%s): uma so reserva', async (nome, extra) => {
    const un = await novaActividade(`repete-${nome.replace(' ', '-')}`, extra);
    const r = await reservar(un, 2);
    avisarNovaReserva.mockClear();
    const respostas = await Promise.all([1, 2, 3].map(() => confirmar(un, r.data.reservationReference, 2)));
    respostas.push(await confirmar(un, r.data.reservationReference, 2));
    expect(respostas[0].data).toBeDefined();
    respostas.forEach((x) => expect(x).toEqual(respostas[0]));
    expect(await reservas(un)).toHaveLength(1);
    expect(avisarNovaReserva).toHaveBeenCalledTimes(1);
  });

  test('mudar quantidade com o book repetido em paralelo: fica so a reserva nova', async () => {
    const un = await novaActividade('repete-muda');
    const antiga = await reservarEConfirmar(un, 3);
    const r = await reservar(un, 4);
    const respostas = await Promise.all([1, 2].map(() => confirmar(un, r.data.reservationReference, 4)));
    expect(respostas[0].data).toBeDefined();
    expect(respostas[1]).toEqual(respostas[0]);
    const lista = await activas(un);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ guests: 4, id: respostas[0].data.bookingReference });
    expect((await reservas(un)).find((x) => x.id === antiga).status).toBe('cancelled');
  });

  test.each(['held', 'expired'])('mudar quantidade com o retido antigo por confirmar (%s): fica so a reserva nova', async (status) => {
    const un = await novaActividade(`solto-${status}`);
    mockLigacao.falharRetido = true;
    const antiga = await reservarEConfirmar(un, 3).finally(() => { mockLigacao.falharRetido = false; });
    if (status === 'expired') {
      const { error } = await db.from('ota_reservation_holds').update({ status }).eq('unit_id', un.id);
      expect(error).toBeNull();
    }
    const { data: soltos } = await db.from('ota_reservation_holds').select('status, reservation_id').eq('unit_id', un.id);
    expect(soltos).toEqual([{ status, reservation_id: null }]);
    const nova = await reservarEConfirmar(un, 4); // saida de 4: o retido antigo nao pode contar
    const lista = await reservas(un);
    expect(lista.filter((r) => r.status === 'confirmed').map((r) => r.id)).toEqual([nova]);
    expect(lista.find((r) => r.id === antiga).status).toBe('cancelled');
    const { data: retidos } = await db.from('ota_reservation_holds').select('status').eq('unit_id', un.id).order('created_at');
    expect(retidos.map((h) => h.status)).toEqual(['cancelled', 'booked']);
  });

  test('uma referencia que nao e um id responde INVALID_RESERVATION', async () => {
    const un = await novaActividade('invalida');
    expect((await confirmar(un, 'nao-existe', 1)).errorCode).toBe('INVALID_RESERVATION');
  });

  test('quarto reservado por cinco noites: todas ocupadas, e a noite nova guarda o dia seguinte', async () => {
    const un = await novaActividade('quarto', { slots: [], uses_departures: false, tipo: 'hotel' });
    const { error } = await db.from('reservations').insert({
      operator_id: un.operator_id, unit_id: un.id, customer_name: 'Hospede', customer_email: 'hospede@saldesk.test',
      check_in: '2027-04-16', check_out: '2027-04-21', guests: 1, total_price: 200, status: 'confirmed',
    });
    expect(error).toBeNull();
    const { data } = await chamar(queryAvailability, {
      query: { productId: un.produto, fromDateTime: '2027-04-15T00:00:00-01:00', toDateTime: '2027-04-21T23:59:59-01:00' },
    });
    expect(data.availabilities.map((a) => a.vacancies)).toEqual([4, 0, 0, 0, 0, 0, 4]);
    expect((await reservar(un, 1, { hora: '00:00' })).errorCode).toBe('NO_AVAILABILITY'); // dia 20, ultima noite
    const { data: retidos } = await db.from('ota_reservation_holds').select('id').eq('unit_id', un.id);
    expect(retidos).toHaveLength(0);
  });

  test('saida fechada: anuncia 0 e recusa o reserve, mas o book do retido que ja la estava fica', async () => {
    const un = await novaActividade('fechada');
    const r = await reservar(un, 2);
    const { error } = await db.from('departures').update({ status: 'closed' }).eq('unit_id', un.id);
    expect(error).toBeNull();
    const { data } = await chamar(queryAvailability, {
      query: { productId: un.produto, fromDateTime: `${DATA}T00:00:00-01:00`, toDateTime: `${DATA}T23:59:59-01:00` },
    });
    expect(data.availabilities.map((a) => a.vacancies)).toEqual([0, 4]);
    expect((await reservar(un, 1, { ref: `${un.ref}-b` })).errorCode).toBe('NO_AVAILABILITY');
    expect((await confirmar(un, r.data.reservationReference, 2)).data).toBeDefined();
    const lista = await reservas(un);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ guests: 2, status: 'confirmed' });
  });

  test('saida cancelada: o book do retido responde NO_AVAILABILITY', async () => {
    const un = await novaActividade('cancelada');
    const r = await reservar(un, 2);
    const { error } = await db.from('departures').update({ status: 'cancelled' }).eq('unit_id', un.id);
    expect(error).toBeNull();
    expect((await confirmar(un, r.data.reservationReference, 2)).errorCode).toBe('NO_AVAILABILITY');
    expect(await reservas(un)).toHaveLength(0);
  });

  test('expirarRetidosGyg passa a expired so os vencidos', async () => {
    const un = await novaActividade('expira');
    const base = { operator_id: un.operator_id, unit_id: un.id, check_in: DATA, check_out: DATA, participants: 1 };
    const antes = new Date(Date.now() - 60000).toISOString();
    const depois = new Date(Date.now() + 3600000).toISOString();
    const { error } = await db.from('ota_reservation_holds').insert([
      { ...base, external_ref: 'vencido', status: 'held', expires_at: antes },
      { ...base, external_ref: 'valido', status: 'held', expires_at: depois },
      { ...base, external_ref: 'confirmado', status: 'booked', expires_at: antes },
      { ...base, external_ref: 'cancelado', status: 'cancelled', expires_at: antes },
    ]);
    expect(error).toBeNull();
    const registo = jest.spyOn(console, 'log').mockImplementation(() => {});
    expect(await expirarRetidosGyg()).toBeGreaterThanOrEqual(1);
    registo.mockRestore();
    const { data } = await db.from('ota_reservation_holds').select('external_ref, status').eq('unit_id', un.id);
    expect(Object.fromEntries(data.map((h) => [h.external_ref, h.status]))).toEqual({
      vencido: 'expired', valido: 'held', confirmado: 'booked', cancelado: 'cancelled',
    });
  });
});
