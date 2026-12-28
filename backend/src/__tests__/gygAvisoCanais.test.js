/* Todos os canais avisam a GYG quando mudam as vagas de uma actividade, e so depois de a escrita
   ficar feita. Os helpers sao os reais; a base de dados e uma lista em memoria que aplica os filtros
   e devolve so as colunas pedidas no select (assim um unit_id esquecido aparece aqui).
   mockBd.registo guarda, por ordem, as escritas aceites e os avisos. mockBd.gancho recebe cada
   escrita e pode devolver o erro da BD. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn((id) => { mockBd.registo.push(`aviso ${id}`); }) }));
jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('axios', () => ({ post: jest.fn(() => Promise.resolve({})) }));
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn(() => Promise.resolve()) }));
jest.mock('../messaging/service', () => ({ enfileirarAutomacao: jest.fn() }));
jest.mock('../messaging/context', () => ({ nomeDoGuia: jest.fn() }));
jest.mock('../services/pedidoAvaliacaoService', () => ({ enviarPedidosAutomaticos: jest.fn() }));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn(), notifyStaff: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../services/paypalService', () => ({ refundCapture: jest.fn(() => Promise.resolve()) }));
jest.mock('../utils/encrypt', () => ({ decrypt: (v) => v }));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../helpers/receiptPdf', () => ({ gerarReciboBuffer: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/avisosReserva', () => ({ avisarNovaReserva: jest.fn(() => Promise.resolve()), concluirReservaPaga: jest.fn() }));
jest.mock('../helpers/avisosParceiro', () => ({ ...jest.requireActual('../helpers/avisosParceiro'), avisarOperador: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })), actualizarStatsCheckout: jest.fn() }));

const mockBd = { tabelas: {}, registo: [], gancho: null, erroLer: null, seq: 0 };

jest.mock('../config/supabase', () => {
  const VAGAS = ['reservations', 'blocked_dates', 'units', 'ota_reservation_holds'];
  const linhasDe = (t) => (mockBd.tabelas[t] = mockBd.tabelas[t] || []);
  const juntar = (r, nome) => {
    if (r[nome] !== undefined) return r[nome];
    if (nome === 'units') return linhasDe('units').find((u) => u.id === r.unit_id) || null;
    if (nome === 'operators') return linhasDe('operators').find((o) => o.id === r.operator_id) || null;
    return null;
  };
  // 'id, units!inner(name), *' -> so essas colunas
  function projectar(r, colunas) {
    const saida = {};
    for (const parte of String(colunas || '*').split(/,(?![^(]*\))/).map((c) => c.trim())) {
      const embutida = parte.match(/^(\w+)[^(]*\(/);
      if (parte === '*') Object.assign(saida, r);
      else if (embutida) saida[embutida[1]] = juntar(r, embutida[1]);
      else saida[parte] = r[parte];
    }
    return saida;
  }
  function construir(tabela) {
    const filtros = [];
    let accao = 'ler';
    let payload = null;
    let colunas = null;
    const b = {};
    const f = (fn) => { filtros.push(fn); return b; };
    const valor = (r, k) => (k.includes('.') ? (juntar(r, k.split('.')[0]) || {})[k.split('.')[1]] : r[k]);
    b.select = (c) => { colunas = c; return b; };
    ['order', 'limit', 'range', 'ilike'].forEach((m) => { b[m] = () => b; });
    b.or = (texto) => f((r) => texto.split(',').some((c) => { const [k, , v] = c.split('.'); return r[k] === v; }));
    b.eq = (k, v) => f((r) => valor(r, k) === v);
    b.neq = (k, v) => f((r) => r[k] !== v);
    b.in = (k, v) => f((r) => v.includes(r[k]));
    b.gte = (k, v) => f((r) => r[k] >= v);
    b.gt = (k, v) => f((r) => r[k] > v);
    b.lte = (k, v) => f((r) => r[k] <= v);
    b.lt = (k, v) => f((r) => r[k] < v);
    b.contains = (k, v) => f((r) => Object.keys(v).every((c) => (r[k] || {})[c] === v[c]));
    b.not = (k, op, v) => f((r) => (op === 'is' ? r[k] != null : !String(v).replace(/[()]/g, '').split(',').includes(r[k])));
    b.insert = (l) => { accao = 'inserir'; payload = l; return b; };
    b.upsert = b.insert;
    b.update = (v) => { accao = 'mudar'; payload = v; return b; };
    b.delete = () => { accao = 'apagar'; return b; };
    const executar = () => {
      const linhas = linhasDe(tabela);
      if (accao === 'ler') {
        if (mockBd.erroLer && mockBd.erroLer(tabela)) return { data: null, error: { message: `falha em ${tabela}` } };
        return { data: linhas.filter((r) => filtros.every((fn) => fn(r))).map((r) => projectar(r, colunas)), error: null };
      }
      const erro = mockBd.gancho && mockBd.gancho({ tabela, accao, payload });
      if (erro) return { data: null, error: erro };
      let mexidas;
      if (accao === 'inserir') {
        mexidas = [].concat(payload).map((p) => {
          mockBd.seq += 1;
          return { id: `${tabela}-${mockBd.seq}`, created_at: new Date().toISOString(), ...(tabela === 'departures' ? { status: 'open' } : {}), ...p };
        });
        linhas.push(...mexidas);
      } else {
        mexidas = linhas.filter((r) => filtros.every((fn) => fn(r)));
        if (accao === 'mudar') mexidas.forEach((r) => Object.assign(r, payload));
        else mockBd.tabelas[tabela] = linhas.filter((r) => !mexidas.includes(r));
      }
      if (VAGAS.includes(tabela) && mexidas.length) mockBd.registo.push(`${accao} ${tabela}`);
      return { data: mexidas.map((r) => projectar(r, colunas)), error: null };
    };
    b.maybeSingle = async () => { const { data, error } = executar(); return { data: data ? data[0] || null : null, error }; };
    b.single = async () => {
      const r = await b.maybeSingle();
      return r.data || r.error ? r : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    };
    b.then = (ok, ko) => (async () => executar())().then(ok, ko);
    return b;
  }
  /* criar_reserva_parceiro e cancelar_reserva_parceiro (079) */
  async function rpc(nome, p) {
    const erro = mockBd.gancho && mockBd.gancho({ tabela: 'rpc', accao: nome, payload: p });
    if (erro) return { data: null, error: erro };
    if (nome === 'cancelar_reserva_parceiro') {
      const lig = linhasDe('partner_bookings').find((l) => l.id === p.p_id);
      if (lig.status !== 'active') return { data: null, error: { message: 'PARTNER_BOOKING_NOT_ACTIVE' } };
      lig.status = p.p_novo_estado;
      linhasDe('reservations').find((r) => r.id === lig.provider_reservation_id).status = 'cancelled';
    }
    mockBd.registo.push(`rpc ${nome}`);
    return { data: 'pb1', error: null };
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)), rpc: jest.fn(rpc) } };
});

const { supabaseAdmin } = require('../config/supabase');
const { avisarGyg } = require('../services/gygAviso');
const publico = require('../controllers/publicController');
const painel = require('../controllers/reservationsController');
const parceiros = require('../controllers/partnerBookingsController');
const calendario = require('../controllers/calendarController');
const unidades = require('../controllers/unitsController');
const pagamentos = require('../controllers/paymentController');
const gyg = require('../controllers/gygIntegratorController');
const cron = require('../services/cronService');
const { prepararPagamento, registarPagoSemLugar } = require('../helpers/lugarRetido');

const DIA = '2027-03-10';
const AGORA = '2027-03-01T10:00:00.000Z';
const FUTURO = '2027-03-01T10:20:00.000Z';
const PASSADO = '2027-03-01T09:50:00.000Z';
const SEM_LUGAR = { code: 'P0001', message: 'DEPARTURE_FULL' };

const unidade = (id = 'u1', extra = {}) => ({
  id, operator_id: 'op1', name: `Passeio ${id}`, status: 'active', base_price: 40, capacity: 10, unit_type: 'Passeio', uses_departures: false,
  pickup_mode: 'shared', pricing_rules: [], ota_product_ids: { getyourguide: `P-${id}` },
  description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 10 }] }), ...extra,
});
const reserva = (id = 'r1', extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', source: 'public', status: 'confirmed',
  check_in: DIA, check_out: DIA, start_time: '09:00', guests: 2, is_group_booking: false, total_price: 80, amount_paid: 0,
  payment_status: 'pending', payment_method: null, hold_expires_at: null, cancel_reason: null, notes: null, created_at: PASSADO, ...extra,
});
const retida = (id = 'r1', extra = {}) => reserva(id, { status: 'pending', payment_method: 'paypal', hold_expires_at: FUTURO, ...extra });
const retidoGyg = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', channel: 'getyourguide', external_ref: 'G1', check_in: DIA, check_out: DIA, start_time: '09:00',
  participants: 2, total_price: 80, is_group_booking: false, status: 'held', expires_at: FUTURO, reservation_id: null, departure_id: null, ...extra,
});

let erros;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(AGORA), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'] });
  jest.clearAllMocks();
  erros = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  Object.assign(mockBd, {
    registo: [], gancho: null, erroLer: null, seq: 0,
    tabelas: {
      operators: [
        { id: 'op1', slug: 'demo', name: 'Sal Aventura', email: 'op@exemplo.cv', currency: 'EUR', operator_type: 'activity', onboarding_complete: true, auto_confirm_bookings: true, plan_status: 'active' },
        { id: 'op2', slug: 'logan', name: 'Logan', email: 'logan@exemplo.cv', currency: 'EUR', operator_type: 'activity', plan_status: 'active' },
      ],
      units: [unidade(), unidade('u2')],
      reservations: [],
    },
  });
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

const bd = () => mockBd.tabelas;
const linha = (id) => bd().reservations.find((r) => r.id === id);
const avisos = () => [...new Set(mockBd.registo.filter((r) => r.startsWith('aviso ')).map((r) => r.slice(6)))].sort();
/* As unidades avisadas sao estas, e nenhuma escrita ficou por avisar */
function avisou(...ids) {
  expect(avisos()).toEqual(ids);
  expect(mockBd.registo[mockBd.registo.length - 1]).toMatch(/^aviso /);
}
const naoAvisou = () => expect(avisarGyg).not.toHaveBeenCalled();
const recusar = (tabela, accao, erro = { code: '08006', message: 'sem ligacao' }) => {
  mockBd.gancho = (e) => (e.tabela === tabela && e.accao === accao ? erro : null);
};

async function chamar(fn, pedido) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ operator: { id: 'op1', name: 'Sal Aventura' }, params: { slug: 'demo' }, query: {}, body: {}, ...pedido }, res, next);
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); // o que corre em fundo
  if (next.mock.calls.length) return { lancou: next.mock.calls[0][0] };
  return { status: res.status.mock.calls[0]?.[0] ?? 200, corpo: res.json.mock.calls[0][0] };
}

describe('pagina publica', () => {
  const reservar = (corpo = {}) => chamar(publico.criarReserva, {
    body: {
      unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', check_in: DIA, tour_time: '09:00',
      adults: 2, children: 0, payment_method: 'cash', ...corpo,
    },
  });

  it('reserva criada', async () => {
    expect((await reservar()).status).toBe(201);
    avisou('u1');
  });

  it('reserva recusada pela BD, ou sem vagas: nada mudou, nao avisa', async () => {
    recusar('reservations', 'inserir', SEM_LUGAR);
    expect((await reservar()).status).toBe(409);
    mockBd.gancho = null;
    bd().reservations = [reserva('cheia', { guests: 10, customer_email: 'x@exemplo.cv' })];
    expect((await reservar()).status).toBe(409);
    naoAvisou();
  });

  it('reserva desfeita por perder a corrida pelo lugar: avisa depois de a apagar', async () => {
    mockBd.gancho = ({ tabela, accao }) => {
      if (tabela === 'reservations' && accao === 'inserir') bd().reservations.push(reserva('outra', { guests: 10, customer_email: 'x@exemplo.cv', created_at: '2027-02-01T00:00:00Z' }));
      return null;
    };
    expect((await reservar()).status).toBe(409);
    expect(bd().reservations.map((r) => r.id)).toEqual(['outra']);
    expect(mockBd.registo).toEqual(expect.arrayContaining(['apagar reservations']));
    avisou('u1');
  });

  it('retida substituida e depois reposta: avisa depois de a repor', async () => {
    bd().reservations = [retida('antiga')];
    recusar('reservations', 'inserir', SEM_LUGAR);
    expect((await reservar()).status).toBe(409);
    expect(linha('antiga').status).toBe('pending');
    expect(mockBd.registo.filter((r) => !r.startsWith('aviso'))).toEqual(['mudar reservations', 'mudar reservations']);
    avisou('u1');
  });

  it('retida substituida que nao volta: avisa na mesma, os lugares dela ficaram livres', async () => {
    bd().reservations = [retida('antiga')];
    mockBd.gancho = ({ tabela, accao, payload }) => (tabela === 'reservations' && (accao === 'inserir' || payload.status === 'pending') ? SEM_LUGAR : null);
    expect((await reservar()).status).toBe(409);
    expect(linha('antiga').status).toBe('cancelled');
    avisou('u1');
  });
});

describe('painel', () => {
  const criar = (corpo = {}) => chamar(painel.criar, {
    body: { unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', check_in: DIA, check_out: DIA, start_time: '09:00', guests: 2, ...corpo },
  });
  const comId = (fn, body) => chamar(fn, { params: { id: 'r1' }, body });
  const editar = (body) => comId(painel.actualizar, body);
  const mudar = (status) => comId(painel.mudarStatus, { status });

  it('criar', async () => {
    expect((await criar()).status).toBe(201);
    avisou('u1');
  });

  it('criar recusado pela BD nao avisa', async () => {
    recusar('reservations', 'inserir', SEM_LUGAR);
    expect((await criar()).status).toBe(409);
    naoAvisou();
  });

  it('criar desfeito: avisa depois de apagar', async () => {
    mockBd.gancho = ({ tabela, accao }) => {
      if (tabela === 'reservations' && accao === 'inserir') bd().reservations.push(reserva('outra', { guests: 10, created_at: '2027-02-01T00:00:00Z' }));
      return null;
    };
    expect((await criar()).status).toBe(409);
    expect(mockBd.registo).toEqual(expect.arrayContaining(['apagar reservations']));
    avisou('u1');
  });

  describe('com uma reserva', () => {
    beforeEach(() => { bd().reservations = [reserva('r1', { source: 'admin' })]; });

    it('mudar de servico avisa o antigo e o novo', async () => {
      expect((await editar({ unit_id: 'u2' })).status).toBe(200);
      expect(linha('r1').unit_id).toBe('u2');
      avisou('u1', 'u2');
    });

    it.each([['pessoas', { guests: 5 }], ['data', { check_in: '2027-03-11' }]])('mudar %s avisa o servico', async (_n, body) => {
      expect((await editar(body)).status).toBe(200);
      avisou('u1');
    });

    it('mudar so o nome ou as notas nao avisa, mesmo com os campos de lugar iguais', async () => {
      expect((await editar({ customer_name: 'Rui', notes: 'x' })).status).toBe(200);
      expect((await editar({ customer_name: 'Rui', guests: 2, check_in: DIA, unit_id: 'u1' })).status).toBe(200);
      naoAvisou();
    });

    it('edicao recusada pela BD nao avisa', async () => {
      recusar('reservations', 'mudar', SEM_LUGAR);
      expect((await editar({ unit_id: 'u2' })).status).toBe(409);
      naoAvisou();
    });

    it.each(['cancelled', 'no_show'])('mudar o estado para %s', async (status) => {
      expect((await mudar(status)).status).toBe(200);
      avisou('u1');
    });

    it('mudanca de estado recusada ou falhada nao avisa', async () => {
      expect((await mudar('checked_out')).status).toBe(400);
      recusar('reservations', 'mudar');
      expect((await mudar('cancelled')).lancou).toBeDefined();
      naoAvisou();
    });

    it('eliminar', async () => {
      expect((await comId(painel.eliminar)).status).toBe(200);
      avisou('u1');
    });

    it('eliminar falhado nao avisa', async () => {
      recusar('reservations', 'apagar');
      expect((await comId(painel.eliminar)).lancou).toBeDefined();
      naoAvisou();
    });
  });
});

describe('parceiros', () => {
  const VENDA = 'r-venda';
  const PRESTADA = 'r-prestada';
  const LOGAN = { id: 'op2', name: 'Logan' };
  beforeEach(() => {
    // op2 vende a actividade u1, do op1
    bd().units.push(unidade('u-logan', { operator_id: 'op2' }));
    bd().reservations = [reserva(VENDA, { operator_id: 'op2', unit_id: 'u-logan', source: 'admin' })];
    bd().partner_offers = [{ id: 'of1', operator_id: 'op1', unit_id: 'u1', partner_price: 30, price_basis: 'per_person', cancel_hours: 24, active: true }];
    bd().partners = [['op1', 'op2'], ['op2', 'op1']].map(([a, b]) => ({ operator_id: a, partner_operator_id: b, status: 'accepted', active: true }));
  });
  const ligar = (extra = {}) => {
    bd().reservations.push(reserva(PRESTADA, { source: 'partner' }));
    bd().partner_bookings = [{
      id: 'pb1', seller_operator_id: 'op2', provider_operator_id: 'op1', seller_reservation_id: VENDA, provider_reservation_id: PRESTADA,
      unit_name: 'Passeio u1', service_date: DIA, start_time: '09:00', guests: 2, cancel_deadline: '2027-03-09T10:00:00Z', status: 'active', ...extra,
    }];
  };
  const criar = () => chamar(parceiros.criar, {
    operator: LOGAN, body: { seller_reservation_id: VENDA, offer_id: 'of1', service_date: DIA, start_time: '09:00', guests: 2, sale_price: 80 },
  });
  const cancelar = () => chamar(parceiros.cancelar, { operator: LOGAN, params: { id: 'pb1' } });
  const mudarEstado = (operator, id) => chamar(painel.mudarStatus, { operator, params: { id }, body: { status: 'cancelled' } });

  it('criar avisa a actividade do prestador', async () => {
    expect((await criar()).status).toBe(201);
    avisou('u1');
  });

  it('criar recusado pela BD nao avisa', async () => {
    recusar('rpc', 'criar_reserva_parceiro', { message: 'PARTNER_UNAVAILABLE' });
    expect((await criar()).status).toBe(409);
    naoAvisou();
  });

  it('o vendedor retira o servico: avisa a actividade do prestador', async () => {
    ligar();
    expect((await cancelar()).status).toBe(200);
    avisou('u1');
  });

  it('retirar recusado (prazo, ou ja cancelado) nao avisa', async () => {
    ligar({ cancel_deadline: PASSADO });
    expect((await cancelar()).status).toBe(409);
    bd().partner_bookings[0].cancel_deadline = '2027-03-09T10:00:00Z';
    recusar('rpc', 'cancelar_reserva_parceiro', { message: 'PARTNER_BOOKING_NOT_ACTIVE' });
    expect((await cancelar()).status).toBe(409);
    naoAvisou();
  });

  it('a venda cancelada cancela a do prestador: avisa os dois servicos', async () => {
    ligar();
    expect((await mudarEstado(LOGAN, VENDA)).status).toBe(200);
    expect(linha(PRESTADA).status).toBe('cancelled');
    avisou('u-logan', 'u1');
  });

  it('venda cancelada depois do prazo: a do prestador mantem-se, so avisa o servico da venda', async () => {
    ligar({ cancel_deadline: PASSADO });
    await mudarEstado(LOGAN, VENDA);
    expect(linha(PRESTADA).status).toBe('confirmed');
    avisou('u-logan');
  });

  it('se nao se conseguir ler a actividade do prestador, o cancelamento segue e fica no log', async () => {
    ligar();
    mockBd.erroLer = (tabela) => tabela === 'reservations' && mockBd.registo.includes('rpc cancelar_reserva_parceiro');
    expect((await cancelar()).status).toBe(200);
    naoAvisou();
    expect(erros.mock.calls.flat().join(' ')).toMatch(new RegExp(`GYG.*${PRESTADA}.*falha em reservations`));
  });

  it('o prestador cancela: avisa, mesmo que a releitura da reserva falhe', async () => {
    ligar();
    expect((await mudarEstado({ id: 'op1', name: 'Sal Aventura' }, PRESTADA)).status).toBe(200);
    avisou('u1');

    mockBd.registo = [];
    Object.assign(linha(PRESTADA), { status: 'confirmed' });
    bd().partner_bookings[0].status = 'active';
    mockBd.erroLer = (tabela) => tabela === 'reservations' && mockBd.registo.includes('rpc cancelar_reserva_parceiro');
    expect((await mudarEstado({ id: 'op1', name: 'Sal Aventura' }, PRESTADA)).lancou).toBeDefined();
    avisou('u1');
  });
});

describe('lugar retido e pagamentos', () => {
  const expirada = (id, extra) => retida(id, { hold_expires_at: PASSADO, ...extra });

  it('o cron avisa cada actividade uma so vez quando as retidas expiram', async () => {
    bd().reservations = [expirada('a'), expirada('b'), expirada('c', { unit_id: 'u2' }), retida('viva', { unit_id: 'u3' })];
    await cron.expirarRetencoes();
    expect(avisarGyg.mock.calls).toEqual([['u1'], ['u2']]);
    expect(mockBd.registo[0]).toBe('mudar reservations');
  });

  it('nada expirou, ou a BD falhou: nao avisa', async () => {
    await cron.expirarRetencoes();
    bd().reservations = [expirada('a')];
    recusar('reservations', 'mudar');
    await cron.expirarRetencoes();
    naoAvisou();
  });

  it('expirada reposta para pagar avisa; so renovar o prazo nao', async () => {
    bd().reservations = [retida('viva'), retida('volta', { status: 'cancelled', cancel_reason: 'payment_not_completed' })];
    expect(await prepararPagamento(supabaseAdmin, 'viva')).toEqual({ ok: true });
    naoAvisou();
    expect(await prepararPagamento(supabaseAdmin, 'volta')).toEqual({ ok: true });
    avisou('u1');
  });

  it('reposicao recusada pela BD nao avisa', async () => {
    bd().reservations = [retida('volta', { status: 'cancelled', cancel_reason: 'payment_not_completed' })];
    recusar('reservations', 'mudar', SEM_LUGAR);
    expect((await prepararPagamento(supabaseAdmin, 'volta')).ok).toBe(false);
    naoAvisou();
  });

  it('paga sem lugar: fica cancelada e avisa; uma ja reembolsada nao muda nem avisa', async () => {
    bd().reservations = [retida(), retida('r2', { payment_status: 'refunded' })];
    await registarPagoSemLugar(supabaseAdmin, 'r2', { metodo: 'paypal', valor: 80 });
    naoAvisou();
    await registarPagoSemLugar(supabaseAdmin, 'r1', { metodo: 'paypal', valor: 80 });
    expect(linha('r1').status).toBe('cancelled');
    avisou('u1');
  });

  it('pagamento manual e reembolso nao mexem nos lugares: nao avisam', async () => {
    bd().reservations = [reserva()];
    expect((await chamar(pagamentos.registerManualPayment, { body: { reservation_id: 'r1', amount: 80, method: 'cash' } })).status).toBe(200);
    expect((await chamar(pagamentos.refund, { body: { reservation_id: 'r1' } })).status).toBe(200);
    expect(linha('r1')).toMatchObject({ payment_status: 'refunded', status: 'confirmed' });
    naoAvisou();
  });
});

describe('calendario', () => {
  const bloquear = (extra = {}) => chamar(calendario.criarBloqueio, { body: { unit_id: 'u1', dates: [DIA], ...extra } });
  const desbloquear = (id) => chamar(calendario.eliminarBloqueio, { params: { id } });

  it('bloquear e desbloquear avisam', async () => {
    expect((await bloquear()).status).toBe(201);
    avisou('u1');
    mockBd.registo = [];
    expect((await desbloquear(bd().blocked_dates[0].id)).status).toBe(200);
    avisou('u1');
  });

  it('recusado (reservas no dia), falhado ou de outro operador: nao avisa', async () => {
    bd().reservations = [reserva()];
    expect((await bloquear()).status).toBe(409);
    recusar('blocked_dates', 'inserir');
    expect((await bloquear({ confirmar: true })).lancou).toBeDefined();
    bd().units.push(unidade('u9', { operator_id: 'op2' }));
    bd().blocked_dates = [{ id: 'b1', unit_id: 'u1', date: DIA }, { id: 'b9', unit_id: 'u9', date: DIA }];
    expect((await desbloquear('b9')).status).toBe(404);
    recusar('blocked_dates', 'apagar');
    expect((await desbloquear('b1')).lancou).toBeDefined();
    naoAvisou();
  });
});

describe('servicos', () => {
  const editar = (body, id = 'u1') => chamar(unidades.updateUnit, { params: { id }, body });

  it.each([
    ['capacidade', { capacity: 4 }], ['descricao (horarios)', { description: '{"time_slots":[]}' }],
    ['estado', { status: 'inactive' }], ['codigo da GYG', { ota_product_ids: { getyourguide: 'NOVO' } }],
  ])('mudar %s avisa', async (_n, body) => {
    expect((await editar(body)).status).toBe(200);
    avisou('u1');
  });

  it('nome, preco ou imagens nao avisam', async () => {
    expect((await editar({ name: 'Outro', base_price: 50, images: [] })).status).toBe(200);
    naoAvisou();
  });

  it('servico inexistente ou recusado nao avisa', async () => {
    expect((await editar({ capacity: 4 }, 'nao-existe')).status).toBe(404);
    expect((await editar({ capacity: 0 })).status).toBe(400);
    recusar('units', 'mudar', { code: '23514', message: 'check' });
    expect((await editar({ capacity: 4 })).status).toBe(400);
    naoAvisou();
  });

  it('servico novo (pode ja trazer o codigo da GYG) avisa', async () => {
    const r = await chamar(unidades.createUnit, { body: { name: 'Novo', unit_type: 'Passeio', base_price: 10, ota_product_ids: { getyourguide: 'P9' } } });
    expect(r.status).toBe(201);
    avisou(r.corpo.data.id);
  });
});

describe('GetYourGuide', () => {
  const pedir = (fn, data) => chamar(fn, { body: { data } });
  const reservar = () => pedir(gyg.createReservation, {
    productId: 'P-u1', dateTime: `${DIA}T09:00:00-01:00`, gygBookingReference: 'G1', bookingItems: [{ category: 'ADULT', count: 2 }],
  });
  const confirmar = (id = 'h1') => pedir(gyg.createBooking, {
    productId: 'P-u1', reservationReference: id, gygBookingReference: 'G1', comment: 'ola', dateTime: `${DIA}T09:00:00-01:00`,
    bookingItems: [{ category: 'ADULT', count: 2 }], travelers: [{ email: 'ana@exemplo.cv', firstName: 'Ana' }],
  });

  it('book avisa', async () => {
    bd().ota_reservation_holds = [retidoGyg('h1')];
    expect((await confirmar()).corpo.data).toBeDefined();
    avisou('u1');
  });

  it('book recusado pela BD nao avisa', async () => {
    bd().ota_reservation_holds = [retidoGyg('h1')];
    recusar('reservations', 'inserir', SEM_LUGAR);
    expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
    naoAvisou();
  });

  it('book gravado com o retido por confirmar avisa na mesma', async () => {
    bd().ota_reservation_holds = [retidoGyg('h1')];
    recusar('ota_reservation_holds', 'mudar');
    expect((await confirmar()).corpo.data).toBeDefined();
    avisou('u1');
  });

  it('book sem resposta e sem se conseguir reler avisa: a reserva pode ter ficado gravada', async () => {
    bd().ota_reservation_holds = [retidoGyg('h1')];
    let perdida = false;
    mockBd.gancho = ({ tabela, accao }) => {
      if (tabela !== 'reservations' || accao !== 'inserir') return null;
      perdida = true;
      return { code: '08006', message: 'sem ligacao' };
    };
    mockBd.erroLer = (tabela) => perdida && tabela === 'reservations';
    expect((await confirmar()).corpo?.data).toBeUndefined();
    expect(perdida).toBe(true);
    avisou('u1');
  });

  it('book repetido que confirma um retido esquecido avisa: esse retido deixou de contar', async () => {
    bd().ota_reservation_holds = [retidoGyg('h1')];
    bd().reservations = [reserva('r1', { source: 'getyourguide', ota_hold_id: 'h1' })];
    expect((await confirmar()).corpo.data.bookingReference).toBe('r1');
    avisou('u1');
  });

  it('book de um retido vencido, que o cron ja nao vai ver, avisa', async () => {
    bd().ota_reservation_holds = [retidoGyg('h1', { expires_at: PASSADO })];
    expect((await confirmar()).corpo.errorCode).toBe('INVALID_RESERVATION');
    avisou('u1');
  });

  describe('mudar a quantidade', () => {
    beforeEach(() => {
      // a referencia pode vir de outra actividade: avisam-se as duas
      bd().ota_reservation_holds = [retidoGyg('h0', { unit_id: 'u2', status: 'booked', reservation_id: 'r0' }), retidoGyg('h1')];
      bd().reservations = [reserva('r0', { unit_id: 'u2', source: 'getyourguide', ota_hold_id: 'h0' })];
    });

    it('avisa a actividade da reserva substituida e a da nova', async () => {
      expect((await confirmar()).corpo.data).toBeDefined();
      expect(linha('r0').status).toBe('cancelled');
      avisou('u1', 'u2');
    });

    it('nova recusada: avisa outra vez depois de repor a antiga', async () => {
      recusar('reservations', 'inserir', SEM_LUGAR);
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      expect(linha('r0').status).toBe('confirmed');
      avisou('u2');
    });
  });

  it('reserve e cancel-reservation mudam as vagas anunciadas: avisam', async () => {
    const r = await reservar();
    avisou('u1');
    mockBd.registo = [];
    await pedir(gyg.cancelReservation, { reservationReference: r.corpo.data.reservationReference, gygBookingReference: 'G1' });
    avisou('u1');
  });

  it('reserve que perde a corrida: avisa depois de cancelar o retido', async () => {
    mockBd.gancho = ({ tabela, accao }) => {
      if (tabela === 'ota_reservation_holds' && accao === 'inserir') bd().reservations.push(reserva('outra', { guests: 10 }));
      return null;
    };
    expect((await reservar()).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect(mockBd.registo).toEqual(expect.arrayContaining(['mudar ota_reservation_holds']));
    avisou('u1');
  });

  it('cancel-booking avisa; uma reserva desconhecida nao', async () => {
    bd().reservations = [reserva('r1', { source: 'getyourguide' })];
    const cancelar = (id) => pedir(gyg.cancelBooking, { bookingReference: id, gygBookingReference: 'G1', productId: 'P-u1' });
    expect((await cancelar('nada')).corpo.errorCode).toBe('INVALID_BOOKING');
    naoAvisou();
    await cancelar('r1');
    avisou('u1');
  });

  it('retidos que o cron expira: cada actividade uma so vez', async () => {
    bd().ota_reservation_holds = [
      retidoGyg('a', { expires_at: PASSADO }), retidoGyg('b', { expires_at: PASSADO }),
      retidoGyg('c', { expires_at: PASSADO, unit_id: 'u2' }), retidoGyg('vivo', { unit_id: 'u3' }),
    ];
    expect(await cron.expirarRetidosGyg()).toBe(3);
    expect(avisarGyg.mock.calls).toEqual([['u1'], ['u2']]);
  });

  it('cron falhado nao avisa', async () => {
    bd().ota_reservation_holds = [retidoGyg('a', { expires_at: PASSADO })];
    recusar('ota_reservation_holds', 'mudar');
    expect(await cron.expirarRetidosGyg()).toBe(0);
    naoAvisou();
  });
});
