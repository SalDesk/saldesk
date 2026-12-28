/* Reserva de parceiro contra a BD de testes: o criar e a funcao criar_reserva_parceiro reais, com o
   gatilho da migracao 085. Corre so quando existe backend/.env.test (projecto Supabase saldesk-testes);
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
jest.mock('../../config/supabase', () => ({
  supabaseAdmin: { from: (t) => mockLigacao.db.from(t), rpc: (n, p) => mockLigacao.db.rpc(n, p) },
}));
jest.mock('../../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../../helpers/avisosParceiro', () => ({
  ...jest.requireActual('../../helpers/avisosParceiro'), avisarOperador: jest.fn(() => Promise.resolve()),
}));

const { chamar } = require('../apoio/bdMemoria');
const { criar } = require('../../controllers/partnerBookingsController');

jest.setTimeout(60000);

descrever('reservas de parceiro com saidas (BD de testes)', () => {
  let db;
  const criados = { users: [], operators: [] };
  const DATA = '2027-04-25';

  async function inserir(tabela, linha) {
    const { data, error } = await db.from(tabela).insert(linha).select('*').single();
    if (error) throw error;
    return data;
  }
  async function novoOperador(sufixo) {
    const marca = `${sufixo}-${Date.now()}`;
    const email = `teste-parceiro-${marca}@saldesk.test`;
    const { data: u, error } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (error) throw error;
    criados.users.push(u.user.id);
    const op = await inserir('operators', {
      user_id: u.user.id, name: `Teste Parceiro ${sufixo}`, slug: `teste-parceiro-${marca}`, operator_type: 'activity', email,
    });
    criados.operators.push(op.id);
    return op;
  }
  const actividade = (op, extra = {}) => inserir('units', {
    operator_id: op.id, name: 'Volta a ilha', unit_type: 'Tour', base_price: 40, capacity: 20, status: 'active',
    description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 4 }] }), ...extra,
  });

  beforeAll(() => {
    db = createClient(URL_TESTE, CHAVE, { auth: { persistSession: false } });
    mockLigacao.db = db;
  });

  afterAll(async () => {
    if (!db) return;
    const falhas = [];
    const apagar = async (consulta) => { const { error } = await consulta; if (error) falhas.push(error.message); };
    for (const id of criados.operators) await apagar(db.from('partner_bookings').delete().eq('seller_operator_id', id));
    for (const id of criados.operators) {
      await apagar(db.from('reservations').delete().eq('operator_id', id));
      await apagar(db.from('customers').delete().eq('operator_id', id));
    }
    for (const id of criados.operators) await apagar(db.from('operators').delete().eq('id', id));
    for (const id of criados.users) await apagar(db.auth.admin.deleteUser(id));
    expect(falhas).toEqual([]);
  });

  test('o ultimo lugar da saida: entra um parceiro, o seguinte e recusado, dois ao mesmo tempo dao um', async () => {
    const vendedor = await novoOperador('vende');
    const prestador = await novoOperador('presta');
    for (const [de, para] of [[vendedor, prestador], [prestador, vendedor]]) {
      await inserir('partners', { operator_id: de.id, partner_operator_id: para.id, name: para.name, status: 'accepted', active: true });
    }
    const unit = await actividade(prestador, { uses_departures: true });
    const oferta = await inserir('partner_offers', { operator_id: prestador.id, unit_id: unit.id, partner_price: 30 });
    const estadia = await actividade(vendedor);
    const reservaDe = (op, un, extra) => inserir('reservations', {
      operator_id: op.id, unit_id: un.id, customer_name: 'Cliente teste', customer_email: 'cliente@saldesk.test',
      check_in: DATA, check_out: DATA, total_price: 40, status: 'confirmed', guests: 1, ...extra,
    });
    const minha = await reservaDe(vendedor, estadia);
    /* Saida com 3 dos 4 lugares ocupados */
    const saida = await inserir('departures', { operator_id: prestador.id, unit_id: unit.id, date: DATA, start_time: '09:00', capacity: 4 });
    await reservaDe(prestador, unit, { start_time: '09:00', guests: 3, departure_id: saida.id });
    const pedir = () => chamar(criar, {
      operator: { id: vendedor.id },
      body: { seller_reservation_id: minha.id, offer_id: oferta.id, service_date: DATA, start_time: '09:00', guests: 1, sale_price: 50 },
    });
    const doParceiro = async () => {
      const { data, error } = await db.from('reservations').select('departure_id').eq('operator_id', prestador.id).eq('source', 'partner');
      if (error) throw error;
      return data;
    };

    expect((await pedir()).status).toBe(201);
    expect(await doParceiro()).toEqual([{ departure_id: saida.id }]);
    expect(await pedir()).toMatchObject({ status: 409, corpo: { code: 'PARTNER_UNAVAILABLE' } });

    /* Sem a reserva acima volta a haver um lugar */
    const limpar = async () => {
      const ligacoes = await db.from('partner_bookings').delete().eq('seller_operator_id', vendedor.id);
      if (ligacoes.error) throw ligacoes.error;
      const reservas = await db.from('reservations').delete().eq('operator_id', prestador.id).eq('source', 'partner');
      if (reservas.error) throw reservas.error;
    };
    await limpar();
    const dois = await Promise.all([pedir(), pedir()]);
    expect(dois.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await doParceiro()).toHaveLength(1);

    /* Se o backend trouxer uma capacidade velha (maior), o gatilho da saida decide */
    const directa = () => db.rpc('criar_reserva_parceiro', {
      p_provider_operator_id: prestador.id, p_unit_id: unit.id, p_customer_id: null, p_customer_name: vendedor.name,
      p_customer_email: vendedor.email, p_customer_phone: null, p_service_date: DATA, p_start_time: '09:00', p_guests: 1,
      p_capacity: 10, p_partner_total: 30, p_notes: null, p_seller_operator_id: vendedor.id, p_seller_reservation_id: minha.id,
      p_offer_id: oferta.id, p_unit_name: unit.name, p_sale_price: 50, p_currency: 'EUR',
      p_cancel_deadline: '2027-04-24T10:00:00Z', p_departure_id: saida.id,
    });
    expect((await directa()).error.message).toContain('DEPARTURE_FULL');
    const { error } = await db.from('departures').update({ status: 'closed' }).eq('id', saida.id);
    expect(error).toBeNull();
    await limpar();
    expect((await directa()).error.message).toContain('DEPARTURE_CLOSED');
    expect(await pedir()).toMatchObject({ status: 409, corpo: { code: 'PARTNER_UNAVAILABLE' } });
  });

  /* As duas provas seguintes chamam a funcao directamente com uma capacidade maior que a da saida,
     para a contagem da funcao passar sempre e decidir so o gatilho da saida. */
  async function cenario(sufixo) {
    const vendedor = await novoOperador(`vende-${sufixo}`);
    const prestador = await novoOperador(`presta-${sufixo}`);
    const unit = await actividade(prestador, { uses_departures: true });
    const oferta = await inserir('partner_offers', { operator_id: prestador.id, unit_id: unit.id, partner_price: 30 });
    const estadia = await actividade(vendedor);
    const linha = (op, un, extra) => ({
      operator_id: op.id, unit_id: un.id, customer_name: 'Cliente teste', customer_email: 'cliente@saldesk.test',
      check_in: DATA, check_out: DATA, total_price: 40, status: 'confirmed', guests: 1, ...extra,
    });
    const reservaDoVendedor = () => inserir('reservations', linha(vendedor, estadia));
    const novaSaida = (hora, capacity) => inserir('departures', {
      operator_id: prestador.id, unit_id: unit.id, date: DATA, start_time: hora, capacity,
    });
    const directa = (saida, extra = {}) => db.from('reservations')
      .insert(linha(prestador, unit, { start_time: saida.start_time, departure_id: saida.id, ...extra }));
    const parceiro = (saida, reserva) => db.rpc('criar_reserva_parceiro', {
      p_provider_operator_id: prestador.id, p_unit_id: unit.id, p_customer_id: null, p_customer_name: vendedor.name,
      p_customer_email: vendedor.email, p_customer_phone: null, p_service_date: DATA, p_start_time: saida.start_time, p_guests: 1,
      p_capacity: 1000, p_partner_total: 30, p_notes: null, p_seller_operator_id: vendedor.id, p_seller_reservation_id: reserva.id,
      p_offer_id: oferta.id, p_unit_name: unit.name, p_sale_price: 50, p_currency: 'EUR',
      p_cancel_deadline: '2027-04-24T10:00:00Z', p_departure_id: saida.id,
    });
    const pessoas = async (saida) => {
      const { data, error } = await db.from('reservations').select('guests').eq('departure_id', saida.id);
      if (error) throw error;
      return data.reduce((soma, r) => soma + r.guests, 0);
    };
    return { reservaDoVendedor, novaSaida, directa, parceiro, pessoas };
  }

  test('duas reservas diferentes do vendedor para o ultimo lugar: o gatilho da saida da um', async () => {
    const c = await cenario('ultimo');
    const reservas = [await c.reservaDoVendedor(), await c.reservaDoVendedor()];
    const saida = await c.novaSaida('09:00', 4);
    expect((await c.directa(saida, { guests: 3 })).error).toBeNull();
    const dois = await Promise.all(reservas.map((r) => c.parceiro(saida, r)));
    expect(dois.filter((r) => !r.error)).toHaveLength(1);
    expect(dois.find((r) => r.error).error.message).toContain('DEPARTURE_FULL');
    expect(await c.pessoas(saida)).toBe(4);
  });

  test('parceiros e reservas directas ao mesmo tempo na mesma saida: sem deadlock e todas entram', async () => {
    const PARES = 20;
    const c = await cenario('corrida');
    /* Uma reserva do vendedor por pedido: a funcao tranca-a, e partilhada poria os pedidos em fila */
    const reservas = await Promise.all(Array.from({ length: PARES }, () => c.reservaDoVendedor()));
    const falhas = [];
    const contagens = [];
    for (const hora of ['09:00', '11:00', '13:00']) {
      const saida = await c.novaSaida(hora, PARES * 2);
      const respostas = await Promise.all(reservas.flatMap((r) => [c.parceiro(saida, r), c.directa(saida)]));
      falhas.push(...respostas.filter((x) => x.error).map((x) => x.error.code));
      contagens.push(await c.pessoas(saida));
    }
    expect(falhas).toEqual([]);
    expect(contagens).toEqual([PARES * 2, PARES * 2, PARES * 2]);
  }, 90000);
});
