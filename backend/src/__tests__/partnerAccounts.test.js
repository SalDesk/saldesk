/* Contas com parceiros (a receber / a pagar), marcar como pagas e contadores reais da lista de parceiros. */
const estado = { tabelas: {}, rpcs: [], consultas: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    let linhas = (estado.tabelas[tabela] || []).slice();
    const b = {};
    b.select = jest.fn(() => b);
    b.order = jest.fn(() => b);
    b.eq = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] === v); return b; });
    b.in = jest.fn((c, vs) => { linhas = linhas.filter((r) => vs.includes(r[c])); return b; });
    b.gte = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] >= v); return b; });
    b.lte = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] <= v); return b; });
    b.or = jest.fn((expr) => {
      const regras = String(expr).split(',').map((p) => p.split('.eq.'));
      linhas = linhas.filter((r) => regras.some(([c, v]) => r[c] === v));
      return b;
    });
    b.maybeSingle = jest.fn(() => Promise.resolve({ data: linhas[0] || null, error: null }));
    b.then = (ok, ko) => { estado.consultas.push(tabela); return Promise.resolve({ data: linhas, error: null }).then(ok, ko); };
    return b;
  }
  const rpc = jest.fn((nome, params) => {
    estado.rpcs.push({ nome, params });
    return Promise.resolve({ data: 2, error: null });
  });
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)), rpc } };
});

jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn(() => Promise.resolve()) }));

const { contas, marcarPagas } = require('../controllers/partnerBookingsController');
const { listar, registarReserva } = require('../controllers/partnersController');

const EU = { id: 'op1', name: 'Logan' };
const AGORA = new Date('2026-12-03T12:00:00Z');

function resposta() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
}
async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn({ operator: EU, params: {}, query: {}, body: {}, ...req }, res, next);
  return { res, next };
}

const pb = (id, extra) => ({
  id, seller_operator_id: 'op1', provider_operator_id: 'op2', unit_name: 'Buggy',
  service_date: '2026-12-10', start_time: '09:00:00', guests: 2, partner_price: 50,
  status: 'active', paid_at: null, paid_method: null, ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: AGORA, doNotFake: ['setImmediate'] });
  estado.rpcs = [];
  estado.consultas = [];
  estado.tabelas = {
    operators: [EU, { id: 'op2', name: 'Sal Buggy' }, { id: 'op3', name: 'Ana Tours' }],
    partner_bookings: [],
    partners: [],
  };
});
afterEach(() => jest.useRealTimers());

describe('GET /partner-bookings/accounts', () => {
  it('contas agrupa a receber e a pagar por parceiro no mes', async () => {
    estado.tabelas.partner_bookings = [
      pb('a', { service_date: '2026-12-12', start_time: '10:00:00', partner_price: 30 }),
      pb('b', { service_date: '2026-12-05', paid_at: '2026-12-02', paid_method: 'cash', partner_price: 70 }),
      pb('c', { seller_operator_id: 'op3', provider_operator_id: 'op1', partner_price: 40 }),
      pb('d', { seller_operator_id: 'op3', provider_operator_id: 'op2', partner_price: 99 }),
    ];
    const { res, next } = await chamar(contas, { query: { month: '2026-12' } });
    expect(next).not.toHaveBeenCalled();
    const { data } = res.json.mock.calls[0][0];
    expect(data.month).toBe('2026-12');
    expect(data.pagar).toHaveLength(1);
    expect(data.pagar[0]).toMatchObject({ partner_operator_id: 'op2', partner_name: 'Sal Buggy', total: 100, pendente: 30 });
    expect(data.pagar[0].linhas.map((l) => l.id)).toEqual(['b', 'a']);
    expect(data.pagar[0].linhas[0]).toEqual({
      id: 'b', service_date: '2026-12-05', start_time: '09:00:00', unit_name: 'Buggy',
      guests: 2, partner_price: 70, paid_at: '2026-12-02', paid_method: 'cash',
    });
    expect(data.receber).toHaveLength(1);
    expect(data.receber[0]).toMatchObject({ partner_operator_id: 'op3', partner_name: 'Ana Tours', total: 40, pendente: 40 });
  });

  it('contas ignora canceladas e outros meses', async () => {
    estado.tabelas.partner_bookings = [
      pb('a'),
      pb('x', { status: 'cancelled_by_seller' }),
      pb('y', { status: 'cancelled_by_provider' }),
      pb('z', { service_date: '2026-11-30' }),
      pb('w', { service_date: '2027-01-01' }),
    ];
    const { res } = await chamar(contas, { query: { month: '2026-12' } });
    const { data } = res.json.mock.calls[0][0];
    expect(data.pagar[0].linhas.map((l) => l.id)).toEqual(['a']);
    expect(data.receber).toEqual([]);
  });

  it('mes invalido da 400 INVALID_MONTH', async () => {
    for (const month of [undefined, '2026-13', '2026-1', 'abc']) {
      const { res } = await chamar(contas, { query: { month } });
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Mês inválido (YYYY-MM)', code: 'INVALID_MONTH' });
    }
  });
});

describe('POST /partner-bookings/mark-paid', () => {
  it('marcar pagas chama rpc com data de hoje em Cabo Verde', async () => {
    jest.setSystemTime(new Date('2026-12-04T00:30:00Z')); // 23:30 de 3 dez em Cabo Verde
    const { res, next } = await chamar(marcarPagas, { body: { ids: ['a', 'b'], method: 'transfer' } });
    expect(next).not.toHaveBeenCalled();
    expect(estado.rpcs).toEqual([{
      nome: 'marcar_reservas_parceiro_pagas',
      params: { p_provider_operator_id: 'op1', p_ids: ['a', 'b'], p_method: 'transfer', p_date: '2026-12-03' },
    }]);
    expect(res.json).toHaveBeenCalledWith({ data: { marked: 2 } });
  });

  it('marcar pagas sem ids da 400 PARTNER_PAY_INVALID', async () => {
    const texto = 'Escolha os serviços e o método de pagamento (transferência ou numerário)';
    for (const body of [{ ids: [], method: 'cash' }, { method: 'cash' }, { ids: ['a'], method: 'card' }, { ids: ['a'] }]) {
      const { res } = await chamar(marcarPagas, { body });
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenLastCalledWith({ error: texto, code: 'PARTNER_PAY_INVALID' });
    }
    expect(estado.rpcs).toHaveLength(0);
  });
});

describe('Lista de parceiros', () => {
  const linhaParceiro = (id, extra) => ({
    id, operator_id: 'op1', name: 'X', status: 'accepted', bookings_sent: 7, bookings_received: 8,
    partner_operator_id: null, ...extra,
  });

  it('listar parceiros SalDesk traz contagens reais e counts_automatic', async () => {
    estado.tabelas.partners = [linhaParceiro('p1', { partner_operator_id: 'op2' })];
    estado.tabelas.partner_bookings = [
      pb('a', { partner_price: 30, paid_at: '2026-12-01' }),
      pb('b', { partner_price: 20 }),
      pb('c', { seller_operator_id: 'op2', provider_operator_id: 'op1', partner_price: 45 }),
      pb('d', { status: 'cancelled_by_seller' }),
      pb('e', { seller_operator_id: 'op3', provider_operator_id: 'op1', partner_price: 500 }),
    ];
    const { res, next } = await chamar(listar);
    expect(next).not.toHaveBeenCalled();
    const [linha] = res.json.mock.calls[0][0].data;
    expect(linha).toMatchObject({
      bookings_sent: 2, bookings_received: 1, to_receive: 45, to_pay: 20, counts_automatic: true,
    });
    expect(estado.consultas.filter((t) => t === 'partner_bookings')).toHaveLength(1);
  });

  it('parceiro externo mantem contadores manuais', async () => {
    estado.tabelas.partners = [
      linhaParceiro('p2'),
      linhaParceiro('p3', { partner_operator_id: 'op2', status: 'pending' }),
    ];
    estado.tabelas.partner_bookings = [pb('a')];
    const { res } = await chamar(listar);
    const dados = res.json.mock.calls[0][0].data;
    for (const linha of dados) {
      expect(linha.bookings_sent).toBe(7);
      expect(linha.bookings_received).toBe(8);
      expect(linha.counts_automatic).toBeUndefined();
      expect(linha.to_receive).toBeUndefined();
    }
  });

  it('registarReserva em parceiro SalDesk da 409 PARTNER_COUNTS_AUTOMATIC', async () => {
    estado.tabelas.partners = [linhaParceiro('p1', { partner_operator_id: 'op2' })];
    const { res } = await chamar(registarReserva, { params: { id: 'p1' }, body: { direction: 'sent' } });
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Com operadores SalDesk, as reservas são contadas automaticamente', code: 'PARTNER_COUNTS_AUTOMATIC',
    });
  });
});
