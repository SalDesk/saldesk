/* Testes dos helpers de saidas contra a BD de testes (saldesk-testes).
   Saltados sem backend/.env.test; nunca apontam para producao. */
const path = require('path');
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');
const {
  obterOuCriarSaida, pickupsDaActividade, resolverPickup, saidasEmLote,
} = require('../../helpers/saidas');

const ficheiro = path.join(__dirname, '..', '..', '..', '.env.test');
const env = fs.existsSync(ficheiro) ? require('dotenv').parse(fs.readFileSync(ficheiro)) : {};
const URL_TESTE = env.TEST_SUPABASE_URL;
const CHAVE = env.TEST_SUPABASE_SERVICE_KEY;
const PRODUCAO = 'qicqyqcnmlpynkuwkbpw';
const temBd = Boolean(URL_TESTE && CHAVE) && !URL_TESTE.includes(PRODUCAO);
const descrever = temBd ? describe : describe.skip;

jest.setTimeout(60000);

descrever('helpers de saidas (BD de testes)', () => {
  let db;
  const criados = { users: [], operators: [] };
  const DATA = '2027-04-10';
  const META = { time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 4 }] };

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

  async function novaActividade(operatorId, extra = {}) {
    const { data, error } = await db.from('units').insert({
      operator_id: operatorId, name: 'Volta a ilha', unit_type: 'Tour', base_price: 40,
      capacity: 20, uses_departures: true, description: JSON.stringify(META), ...extra,
    }).select('*').single();
    if (error) throw error;
    return data;
  }

  beforeAll(() => {
    db = createClient(URL_TESTE, CHAVE, { auth: { persistSession: false } });
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of criados.operators) {
      await db.from('reservations').delete().eq('operator_id', id);
      await db.from('operators').delete().eq('id', id);
    }
    for (const id of criados.users) await db.auth.admin.deleteUser(id);
  });

  test('obterOuCriarSaida: dois pedidos em paralelo devolvem o mesmo id', async () => {
    const op = await novoOperador('par');
    const un = await novaActividade(op);
    const [a, b] = await Promise.all([
      obterOuCriarSaida(db, un, META, DATA, '09:00'),
      obterOuCriarSaida(db, un, META, DATA, '09:00:00'),
    ]);
    expect(a.id).toBeTruthy();
    expect(a.id).toBe(b.id);
    expect(a.capacity).toBe(8);
    expect(a.pickup_mode).toBe('shared');
    const { count } = await db.from('departures').select('id', { count: 'exact', head: true })
      .eq('unit_id', un.id);
    expect(count).toBe(1);

    const lote = await saidasEmLote(db, un.id, '2027-04-10', '2027-04-11');
    expect(lote[DATA]['09:00'].id).toBe(a.id);
  });

  test('sem uses_departures devolve null', async () => {
    const op = await novoOperador('off');
    const un = await novaActividade(op, { uses_departures: false });
    expect(await obterOuCriarSaida(db, un, META, DATA, '09:00')).toBeNull();
  });

  test('hora fora dos horarios lanca INVALID_TIME_SLOT', async () => {
    const op = await novoOperador('hora');
    const un = await novaActividade(op);
    await expect(obterOuCriarSaida(db, un, META, DATA, '11:30'))
      .rejects.toMatchObject({ code: 'INVALID_TIME_SLOT' });
  });

  test('pickupsDaActividade: modo quota devolve lugares restantes', async () => {
    const op = await novoOperador('quota');
    const un = await novaActividade(op, { pickup_mode: 'quota' });
    const { data: hotelA } = await db.from('pickup_points')
      .insert({ operator_id: op, name_pt: 'Hotel A', name_en: 'Hotel A EN' }).select('id').single();
    const { data: hotelB } = await db.from('pickup_points')
      .insert({ operator_id: op, name_pt: 'Hotel B', active: false }).select('id').single();
    const { error: eIns } = await db.from('unit_pickups').insert([
      { operator_id: op, unit_id: un.id, pickup_point_id: hotelA.id, quota: 3, minutes_before: 30, price: 5, sort: 1 },
      { operator_id: op, unit_id: un.id, pickup_point_id: hotelB.id, quota: 3, minutes_before: 0, price: 0, sort: 2 },
    ]);
    expect(eIns).toBeNull();

    const semSaida = await pickupsDaActividade(db, un.id, { startTime: '09:00' });
    expect(semSaida).toHaveLength(1); // ponto inactivo fora
    expect(semSaida[0]).toMatchObject({ name: 'Hotel A', remaining: 3, pickup_time: '08:30', price: 5 });

    const saida = await obterOuCriarSaida(db, un, META, DATA, '09:00');
    expect(saida.pickup_mode).toBe('quota');
    const { error } = await db.from('reservations').insert({
      operator_id: op, unit_id: un.id, departure_id: saida.id,
      customer_name: 'Cliente teste', customer_email: 'cliente@saldesk.test',
      check_in: DATA, check_out: DATA, start_time: '09:00', guests: 2,
      total_price: 80, status: 'pending', pickup_point_id: hotelA.id,
    });
    expect(error).toBeNull();

    const lista = await pickupsDaActividade(db, un.id, { saida, startTime: '09:00', lang: 'en' });
    expect(lista[0].remaining).toBe(1);
    expect(lista[0].name).toBe('Hotel A EN');
  });

  test('resolverPickup: ponto de outro operador e INVALID_PICKUP; obrigatorio sem ponto de encontro', async () => {
    const opA = await novoOperador('rpA');
    const opB = await novoOperador('rpB');
    const unA = await novaActividade(opA);
    const { data: pontoB } = await db.from('pickup_points')
      .insert({ operator_id: opB, name_pt: 'Hotel B' }).select('id').single();
    const r = await resolverPickup(db, unA, META, {
      pickupPointId: pontoB.id, startTime: '09:00', pessoas: 2, privado: false,
    });
    expect(r.pickup).toBeNull();
    expect(r.error.code).toBe('INVALID_PICKUP');

    const { data: pontoA } = await db.from('pickup_points')
      .insert({ operator_id: opA, name_pt: 'Hotel A' }).select('id').single();
    await db.from('unit_pickups').insert({
      operator_id: opA, unit_id: unA.id, pickup_point_id: pontoA.id, minutes_before: 45, price: 5,
    });
    const falta = await resolverPickup(db, unA, META, { startTime: '09:00', pessoas: 2, privado: false });
    expect(falta.error.code).toBe('PICKUP_REQUIRED');
    const ok = await resolverPickup(db, unA, META, {
      pickupPointId: pontoA.id, startTime: '09:00', pessoas: 2, privado: false,
    });
    expect(ok.pickup).toMatchObject({
      pickup_point_id: pontoA.id, pickup_name: 'Hotel A', pickup_time: '08:15',
      pickup_price: 5, pickup_total: 10,
    });
    const comEncontro = await resolverPickup(db, unA, { ...META, meeting_point: 'Cais' }, {
      startTime: '09:00', pessoas: 2, privado: false,
    });
    expect(comEncontro.pickup).toBeNull();
    expect(comEncontro.error).toBeUndefined();
  });
});
