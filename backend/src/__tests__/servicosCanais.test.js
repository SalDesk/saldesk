/* Servicos (units) e Canais: correccoes da verificacao de 2026-12-17.
   Supabase simulado: cada consulta regista tabela, operacao, linha e filtros; a resposta vem de
   estado.responder(consulta). */
const estado = { consultas: [], responder: () => undefined };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela, op: 'select', filtros: [] };
    ['select', 'eq', 'neq', 'like', 'ilike', 'not', 'in', 'is', 'or', 'order', 'limit', 'gte', 'lte', 'gt', 'lt', 'contains', 'range'].forEach((m) => {
      b[m] = jest.fn((...a) => { if (m !== 'select') b.filtros.push([m, ...a]); else b.colunas = a[0]; return b; });
    });
    ['update', 'insert', 'delete'].forEach((m) => { b[m] = jest.fn((row) => { b.op = m; b.row = row; return b; }); });
    const resolver = () => {
      estado.consultas.push(b);
      const r = estado.responder(b);
      return r === undefined ? { data: null, error: null } : r;
    };
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});
jest.mock('../queues/queueManager', () => ({ addWebhookJob: jest.fn(() => Promise.resolve()), addSyncJob: jest.fn(() => Promise.resolve()) }));
jest.mock('../utils/webhookVerify', () => ({ verifyViatorSignature: () => true, verifyGygSignature: () => true }));
jest.mock('../utils/encrypt', () => ({ encrypt: (v) => v, decrypt: () => 'chave' }));
jest.mock('axios', () => ({ post: jest.fn(() => Promise.resolve({})), put: jest.fn(() => Promise.resolve({})) }));
jest.mock('../helpers/cancelamentoParceiro', () => ({ aoCancelarReservaDoVendedor: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));

const axios = require('axios');
const { enviarEmail } = require('../helpers/emailHelper');
const { addSyncJob, addWebhookJob } = require('../queues/queueManager');
const units = require('../controllers/unitsController');
const canais = require('../controllers/integrationController');
const { createBooking, cancelBooking } = require('../controllers/gygIntegratorController');
const { processSyncJob } = require('../queues/syncWorker');
const { processWebhookJob } = require('../queues/webhookWorker');
const { calcularPreco, calcularPrecoPrivado } = require('../helpers/bookingHelpers');

const esvaziar = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
const filtro = (c, m, campo) => c.filtros.find((f) => f[0] === m && f[1] === campo)?.[2];

async function chamar(fn, { body = {}, params = {}, query = {} } = {}) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await fn({ params, body, query, operator: { id: 'op1' } }, res, next);
  await esvaziar();
  return { res, next, codigo: res.status.mock.calls[0]?.[0] ?? 200, corpo: res.json.mock.calls[0]?.[0] };
}

const envAntes = { ...process.env };
beforeEach(() => {
  jest.clearAllMocks();
  estado.consultas = [];
  estado.responder = () => undefined;
  ['error', 'warn', 'log'].forEach((m) => jest.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => { jest.restoreAllMocks(); process.env = { ...envAntes }; });

describe('regras de preco: so as da propria unidade do operador', () => {
  test.each([['updatePricingRule', 'update'], ['deletePricingRule', 'delete']])('%s de uma unidade de outro operador da 404 e nao toca na regra', async (fn, op) => {
    const { codigo } = await chamar(units[fn], { params: { id: 'alheia', ruleId: 'r1' }, body: { price_modifier: -90 } });
    expect(codigo).toBe(404);
    expect(estado.consultas.some((c) => c.tabela === 'pricing_rules' && c.op === op)).toBe(false);
    expect(filtro(estado.consultas[0], 'eq', 'operator_id')).toBe('op1');
  });
  test('da propria unidade altera a regra', async () => {
    estado.responder = (c) => (c.tabela === 'units' ? { data: { id: 'u1' }, error: null } : { data: { id: 'r1' }, error: null });
    const { codigo } = await chamar(units.updatePricingRule, { params: { id: 'u1', ruleId: 'r1' }, body: { price_modifier: 5 } });
    expect(codigo).toBe(200);
  });
});

describe('eliminar um servico', () => {
  test('com reservas ou pedidos: 409 com uma razao clara, nunca 500', async () => {
    estado.responder = () => ({ data: null, error: { code: '23503', message: 'fk' } });
    const { codigo, corpo, next } = await chamar(units.deleteUnit, { params: { id: 'u1' } });
    expect(next).not.toHaveBeenCalled();
    expect(codigo).toBe(409);
    expect(corpo.code).toBe('UNIT_IN_USE');
    expect(corpo.error).toMatch(/Desactive/);
  });
});

describe('gravar um servico', () => {
  const base = { name: 'Tour', unit_type: 'Tour', base_price: 10, capacity: 4 };

  test('codigo da GetYourGuide ja usado noutro servico (de qualquer operador): 409', async () => {
    estado.responder = (c) => (c.filtros.some((f) => f[0] === 'contains') ? { data: [{ id: 'outra' }], error: null } : undefined);
    const criar = await chamar(units.createUnit, { body: { ...base, ota_product_ids: { getyourguide: ' G1 ' } } });
    expect(criar.codigo).toBe(409);
    expect(criar.corpo.code).toBe('OTA_PRODUCT_IN_USE');
    const c = estado.consultas.find((q) => q.filtros.some((f) => f[0] === 'contains'));
    expect(c.filtros).toContainEqual(['contains', 'ota_product_ids', { getyourguide: 'G1' }]);
    expect(c.filtros.some((f) => f[1] === 'operator_id')).toBe(false);

    estado.consultas = [];
    const editar = await chamar(units.updateUnit, { params: { id: 'u1' }, body: { ota_product_ids: { getyourguide: 'G1' } } });
    expect(editar.codigo).toBe(409);
    expect(estado.consultas[0].filtros).toContainEqual(['neq', 'id', 'u1']);
    expect(estado.consultas.some((q) => q.op === 'update')).toBe(false);
  });

  test('grava os codigos sem espacos e sem chaves estranhas', async () => {
    estado.responder = (c) => (c.op === 'insert' ? { data: { id: 'n1' }, error: null } : undefined);
    await chamar(units.createUnit, { body: { ...base, ota_product_ids: { viator: ' V1 ', getyourguide: '  ', x: 1 } } });
    expect(estado.consultas.find((c) => c.op === 'insert').row.ota_product_ids).toEqual({ viator: 'V1', getyourguide: null });
  });

  test.each([['base_price', 'abc', 'INVALID_PRICE'], ['base_price', -1, 'INVALID_PRICE'], ['capacity', 0, 'INVALID_CAPACITY'], ['capacity', 2.5, 'INVALID_CAPACITY'], ['name', '  ', 'MISSING_FIELDS']])('%s = %s e recusado ao criar e ao editar', async (campo, valor, code) => {
    for (const [fn, args] of [[units.createUnit, { body: { ...base, [campo]: valor } }], [units.updateUnit, { params: { id: 'u1' }, body: { [campo]: valor } }]]) {
      estado.consultas = [];
      const r = await chamar(fn, args);
      expect(r.codigo).toBe(400);
      expect(r.corpo.code).toBe(code);
      expect(estado.consultas.some((c) => ['insert', 'update'].includes(c.op))).toBe(false);
    }
  });

  test('editar devolve tambem as regras de preco', async () => {
    estado.responder = () => ({ data: { id: 'u1' }, error: null });
    await chamar(units.updateUnit, { params: { id: 'u1' }, body: { name: 'X' } });
    expect(estado.consultas.find((c) => c.op === 'update').colunas).toContain('pricing_rules');
  });

  test.each([['Double', 'Quarto Double'], ['Twin', 'Quarto Standard'], ['Single', 'Quarto Standard'], ['Suite', 'Suite']])('o quarto %s fica na categoria %s', async (tipo, categoria) => {
    estado.responder = (c) => (c.op === 'insert' ? { data: { id: 'n1' }, error: null } : { data: { id: 'cat' }, error: null });
    await chamar(units.createUnit, { body: { ...base, unit_type: tipo } });
    expect(filtro(estado.consultas.find((c) => c.tabela === 'experience_categories'), 'eq', 'label_pt')).toBe(categoria);
  });
});

describe('reserva recebida da GetYourGuide', () => {
  const hold = { id: 'h1', operator_id: 'op1', unit_id: 'u1', check_in: '2027-01-10', check_out: '2027-01-11', start_time: null, participants: 2, total_price: 80, expires_at: '2999-01-01T00:00:00Z', is_group_booking: false };
  const pedido = { body: { data: { reservationReference: 'h1', gygBookingReference: 'G1', comment: 'ola', bookingItems: [{ category: 'ADULT', count: 2 }], travelers: [{ email: 'ana@x.cv', firstName: 'Ana', lastName: 'Lima', phoneNumber: '1' }] } } };

  beforeEach(() => {
    let vez = 0;
    estado.responder = (c) => {
      if (c.tabela === 'ota_reservation_holds' && c.op === 'select') { vez += 1; return { data: vez === 1 ? hold : null, error: null }; }
      if (c.tabela === 'reservations' && c.op === 'insert') return { data: { id: 'r1', ...c.row }, error: null };
      if (c.tabela === 'reservations' && c.op === 'update') return { data: { id: 'r1', operator_id: 'op1', unit_id: 'u1', customer_name: 'Ana Lima', check_in: '2027-01-10' }, error: null };
      if (c.tabela === 'operators') return { data: { id: 'op1', name: 'Logan', email: 'op@x.cv', currency: 'EUR' }, error: null };
      if (c.tabela === 'units') return { data: { id: 'u1', name: 'Tour Sal' }, error: null };
      return undefined;
    };
  });

  test('o operador recebe notificacao e email; o cliente nao recebe email do SalDesk', async () => {
    const { corpo } = await chamar(createBooking, pedido);
    expect(corpo.data.bookingReference).toBe('r1');
    const aviso = estado.consultas.find((c) => c.tabela === 'notifications');
    expect(aviso.row).toMatchObject({ operator_id: 'op1', notification_type: 'new_booking', link: '/reservas/r1' });
    expect(aviso.row.content).toContain('Ana Lima');
    expect(aviso.row.content).toContain('GetYourGuide');
    expect(enviarEmail.mock.calls.map((c) => c[0].to)).toEqual(['op@x.cv']);
  });

  test('um cancelamento da GetYourGuide avisa o operador', async () => {
    await chamar(cancelBooking, { body: { data: { bookingReference: 'r1', gygBookingReference: 'G1', productId: 'p' } } });
    expect(estado.consultas.find((c) => c.tabela === 'notifications').row).toMatchObject({ operator_id: 'op1', notification_type: 'cancellation', content: expect.stringContaining('GetYourGuide') });
  });

  test('os avisos ao operador vem na lingua dele', async () => {
    const antes = estado.responder;
    estado.responder = (c) => (c.tabela === 'operators'
      ? { data: { id: 'op1', name: 'Logan', email: 'op@x.cv', currency: 'EUR', language: 'de' }, error: null }
      : antes(c));
    await chamar(cancelBooking, { body: { data: { bookingReference: 'r1', gygBookingReference: 'G1', productId: 'p' } } });
    expect(estado.consultas.find((c) => c.tabela === 'notifications').row.content)
      .toBe('Buchung von Ana Lima für 2027-01-10 auf GetYourGuide storniert');
    estado.consultas = [];
    await chamar(createBooking, pedido);
    expect(estado.consultas.find((c) => c.tabela === 'notifications').row.content).toBe('Neue Buchung von Ana Lima über GetYourGuide — Tour Sal (bereits bestätigt)');
  });
});

describe('canais: sincronizar', () => {
  test('o botao Sincronizar poe o canal pedido na fila', async () => {
    estado.responder = () => ({ data: [{ id: 'c1', channel: 'viator' }], error: null });
    const { codigo, next } = await chamar(canais.syncManual, { body: { channel: 'viator' } });
    expect(next).not.toHaveBeenCalled();
    expect(codigo).toBe(200);
    expect(addSyncJob).toHaveBeenCalledWith({ channelId: 'c1', operatorId: 'op1', channel: 'viator' });
    expect(filtro(estado.consultas[0], 'eq', 'channel')).toBe('viator');
  });

  function prepararSync(unidades) {
    estado.responder = (c) => {
      if (c.tabela === 'operator_channels' && c.op === 'select') return { data: { id: 'c1', is_active: true, supplier_id: 'S1', api_key_enc: 'x' }, error: null };
      if (c.tabela === 'units') return { data: unidades, error: null };
      if (c.op === 'select') return { data: [], error: null };
      return undefined;
    };
  }
  const job = { data: { channelId: 'c1', operatorId: 'op1', channel: 'viator' } };
  const ultimoEstado = () => estado.consultas.filter((c) => c.tabela === 'operator_channels' && c.op === 'update').pop().row;

  test('sem nada enviado nao regista sucesso nem data de sincronizacao', async () => {
    process.env.VIATOR_API_BASE_URL = 'https://v';
    prepararSync([{ id: 'u1', name: 'A', ota_product_ids: {} }]);
    await processSyncJob(job);
    expect(axios.post).not.toHaveBeenCalled();
    expect(ultimoEstado().sync_error).toMatch(/código/);
    expect(ultimoEstado()).not.toHaveProperty('last_sync_at');
    expect(estado.consultas.some((c) => c.tabela === 'integration_logs' && c.row?.status === 'processed')).toBe(false);
  });

  test('envia so os servicos ligados, com o codigo do produto, mesmo sem dias ocupados', async () => {
    process.env.VIATOR_API_BASE_URL = 'https://v';
    prepararSync([{ id: 'u1', name: 'A', ota_product_ids: { viator: 'V1' } }, { id: 'u2', name: 'B', ota_product_ids: {} }]);
    await processSyncJob(job);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(axios.post.mock.calls[0][1]).toEqual({ supplierId: 'S1', productCode: 'V1', blocked: [] });
    expect(ultimoEstado()).toMatchObject({ sync_error: null, last_sync_at: expect.any(String) });
  });
});

describe('canais: webhook', () => {
  const pedir = (payload) => chamar(canais.viatorWebhook, { body: payload });

  test('com varios operadores ligados entrega ao dono do produto, nunca a outro', async () => {
    estado.responder = (c) => {
      if (c.tabela === 'integration_logs') return { data: null, error: null };
      if (c.tabela === 'units') return { data: [{ operator_id: 'op2' }], error: null };
      if (c.tabela === 'operator_channels') return { data: [{ operator_id: 'op1' }, { operator_id: 'op2' }], error: null };
      return undefined;
    };
    await pedir({ event: 'BOOKING_CONFIRMED', booking: { bookingRef: 'B1', productCode: 'V1' } });
    expect(addWebhookJob).toHaveBeenCalledWith(expect.objectContaining({ operatorId: 'op2', externalRef: 'B1' }));
  });

  test('sem forma de saber de quem e, nao entrega a ninguem', async () => {
    estado.responder = (c) => {
      if (c.tabela === 'operator_channels') return { data: [{ operator_id: 'op1' }, { operator_id: 'op2' }], error: null };
      if (c.tabela === 'units') return { data: [], error: null };
      return undefined;
    };
    await pedir({ event: 'BOOKING_CONFIRMED', booking: { bookingRef: 'B1', productCode: 'V1' } });
    expect(addWebhookJob).not.toHaveBeenCalled();
  });

  test('um cancelamento nao e tomado por repeticao da reserva ja importada', async () => {
    estado.responder = (c) => {
      if (c.tabela === 'integration_logs' && c.op === 'select') {
        return { data: filtro(c, 'eq', 'event_type') === 'BOOKING_CANCELLED' ? null : { id: 'l1' }, error: null };
      }
      if (c.tabela === 'operator_channels') return { data: [{ operator_id: 'op1' }], error: null };
      if (c.tabela === 'units') return { data: [], error: null };
      return undefined;
    };
    await pedir({ event: 'BOOKING_CANCELLED', booking: { bookingRef: 'B1' } });
    expect(addWebhookJob).toHaveBeenCalledTimes(1);
  });

  test('se a BD recusar a reserva, fica falhada e o operador e avisado', async () => {
    estado.responder = (c) => {
      if (c.tabela === 'units') return { data: [{ id: 'u1', ota_product_ids: { viator: 'V1' } }], error: null };
      if (c.tabela === 'reservations' && c.op === 'insert') return { data: null, error: { message: 'sobreposicao' } };
      if (c.tabela === 'operators') return { data: { name: 'Logan' }, error: null };
      return undefined;
    };
    await processWebhookJob({ data: { channel: 'viator', operatorId: 'op1', externalRef: 'B1', payload: { event: 'BOOKING_CONFIRMED', booking: { bookingRef: 'B1', productCode: 'V1', travelDate: '2027-01-10', leadTraveller: { name: 'Ana', email: 'a@x.cv' } } } } });
    expect(estado.consultas.find((c) => c.tabela === 'integration_logs').row.status).toBe('failed');
    expect(estado.consultas.find((c) => c.tabela === 'notifications').row.notification_type).toBe('ota_import_failed');
  });

  test('o aviso de importacao falhada vem na lingua do operador', async () => {
    estado.responder = (c) => {
      if (c.tabela === 'units') return { data: [{ id: 'u1', ota_product_ids: { viator: 'V1' } }], error: null };
      if (c.tabela === 'reservations' && c.op === 'insert') return { data: null, error: { message: 'sobreposicao' } };
      if (c.tabela === 'operators') return { data: { name: 'Logan', language: 'en' }, error: null };
      return undefined;
    };
    await processWebhookJob({ data: { channel: 'viator', operatorId: 'op1', externalRef: 'B1', payload: { event: 'BOOKING_CONFIRMED', booking: { bookingRef: 'B1', productCode: 'V1', travelDate: '2027-01-10', leadTraveller: { name: 'Ana', email: 'a@x.cv' } } } } });
    expect(estado.consultas.find((c) => c.tabela === 'notifications').row.content)
      .toBe('Booking from Ana via Viator failed to import: Erro ao criar reserva: sobreposicao');
  });
});

describe('canais: reserva que ja existe', () => {
  const reserva = (over) => ({ id: 'r1', customer_name: 'Ana', status: 'confirmed', notes: 'Ref. OTA: B1 | janela', ...over });
  const correr = async (evento, existentes, channel = 'viator', booking = { bookingRef: 'B1', travelDate: '2027-02-02', numTravellers: 3 }, lingua = undefined) => {
    estado.responder = (c) => {
      if (c.tabela === 'reservations' && c.op === 'select') return { data: existentes, error: null };
      if (c.tabela === 'reservations' && c.op === 'update') return { data: { id: 'r1', customer_name: 'Ana' }, error: null };
      if (c.tabela === 'operators') return { data: { name: 'Logan', language: lingua }, error: null };
      return undefined;
    };
    await processWebhookJob({ data: { channel, operatorId: 'op1', externalRef: 'B1', payload: { event: evento, booking } } });
    await esvaziar();
    return estado.consultas.filter((c) => c.tabela === 'reservations' && c.op !== 'select');
  };

  test('uma alteracao muda a reserva e nunca cria outra', async () => {
    const escritas = await correr('BOOKING_AMENDED', [reserva()]);
    expect(escritas).toHaveLength(1);
    expect(escritas[0].op).toBe('update');
    expect(escritas[0].row).toMatchObject({ check_in: '2027-02-02', check_out: '2027-02-02', guests: 3 });
    expect(escritas[0].row).not.toHaveProperty('total_price');
    expect(filtro(escritas[0], 'eq', 'id')).toBe('r1');
  });

  test('os avisos de alteracao e cancelamento vem na lingua do operador', async () => {
    await correr('BOOKING_AMENDED', [reserva()], 'viator', undefined, 'en');
    expect(estado.consultas.find((c) => c.tabela === 'notifications').row.content).toBe('Booking from Ana changed via Viator');
    estado.consultas = [];
    await correr('BOOKING_CANCELLED', [reserva()], 'viator', undefined, 'nl');
    expect(estado.consultas.find((c) => c.tabela === 'notifications').row.content).toBe('Boeking van Ana geannuleerd via Viator');
  });

  test('a mesma reserva enviada outra vez nao cria nada', async () => {
    expect(await correr('BOOKING_CONFIRMED', [reserva()])).toEqual([]);
  });

  test('cancelar B1 nunca cancela B12', async () => {
    expect(await correr('BOOKING_CANCELLED', [reserva({ notes: 'Ref. OTA: B12' })])).toEqual([]);
  });

  test('um cancelamento da GetYourGuide sem estado cancela em vez de criar', async () => {
    const escritas = await correr('booking_cancelled', [reserva()], 'getyourguide', { id: 'B1' });
    expect(escritas.map((c) => [c.op, c.row.status])).toEqual([['update', 'cancelled']]);
  });
});

describe('precos', () => {
  const viatura = (meta) => ({ base_price: 50, pricing_rules: [], description: JSON.stringify(meta) });
  test.each([
    ['6 dias: sem desconto', '2027-01-07', 300],
    ['7 dias: desconto da semana', '2027-01-08', 315],
    ['30 dias: desconto do mes', '2027-01-31', 1200],
  ])('viatura, %s', (_, ate, total) => {
    expect(calcularPreco(viatura({ discount_week: 10, discount_month: 20 }), '2027-01-01', ate).total).toBe(total);
  });
  test('30 dias so com desconto de semana usa o da semana; valores absurdos sao ignorados', () => {
    expect(calcularPreco(viatura({ discount_week: 10 }), '2027-01-01', '2027-01-31').total).toBe(1350);
    expect(calcularPreco(viatura({ discount_week: 150 }), '2027-01-01', '2027-01-08').total).toBe(350);
    expect(calcularPreco(viatura({}), '2027-01-01', '2027-01-08').total).toBe(350);
  });

  test('escaloes sobrepostos: ganha o mais apertado para o numero de pessoas', () => {
    const meta = { price_tiers: [{ pax_min: 1, pax_max: 4, price: 20 }, { pax_min: 1, pax_max: 6, price: 30 }, { pax_min: 1, pax_max: 5, price: 25 }] };
    expect([1, 4, 5, 6].map((n) => calcularPrecoPrivado(meta, n))).toEqual([20, 20, 25, 30]);
  });
});
