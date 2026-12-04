/* ofertas de parceiro: guardar, listar disponiveis, helpers de prazo e total. */
const estado = { tabelas: {}, upserts: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    let linhas = (estado.tabelas[tabela] || []).slice();
    let upsertRow = null;
    const b = {};
    b.select = jest.fn(() => b);
    b.order = jest.fn(() => b);
    b.eq = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] === v); return b; });
    b.in = jest.fn((c, vs) => { linhas = linhas.filter((r) => vs.includes(r[c])); return b; });
    b.not = jest.fn((c, op, v) => { if (op === 'is' && v === null) linhas = linhas.filter((r) => r[c] != null); return b; });
    b.upsert = jest.fn((row) => { upsertRow = row; estado.upserts.push({ tabela, row }); return b; });
    b.maybeSingle = jest.fn(() => Promise.resolve({ data: upsertRow ? { id: 'o1', ...upsertRow } : (linhas[0] || null), error: null }));
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve({ data: upsertRow ? { id: 'o1', ...upsertRow } : linhas, error: null }).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

jest.mock('../helpers/bookingHelpers', () => ({
  ...jest.requireActual('../helpers/bookingHelpers'),
  listarSlotsComDisponibilidade: jest.fn((sb, unitId, date, slots) => Promise.resolve(
    slots.map((s) => ({ time: s.time, capacity: s.capacity, remaining: s.capacity - 1, privateAvailable: true })),
  )),
}));

const { guardarOferta, obterOferta, disponiveis } = require('../controllers/partnerOffersController');
const { prazoCancelamento, totalParceiro } = require('../helpers/parceiros');

const UNIDADE = { id: 'u1', operator_id: 'op1', name: 'Tour', status: 'active', description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 10 }, { time: '14:00', capacity: 8 }] }) };

function resposta() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
}

async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn({ operator: { id: 'op1' }, params: {}, query: {}, body: {}, ...req }, res, next);
  return { res, next };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-03T12:00:00Z') });
  estado.upserts.length = 0;
  estado.tabelas = {
    units: [UNIDADE, { id: 'u9', operator_id: 'op9', status: 'active', description: '{}' }],
    operators: [
      { id: 'op1', name: 'Eu', currency: 'EUR' },
      { id: 'op2', name: 'Parceiro Dois', currency: 'EUR' },
      { id: 'op3', name: 'Parceiro Tres', currency: 'CVE' },
    ],
    partners: [],
    partner_offers: [],
  };
});
afterEach(() => { jest.useRealTimers(); });

describe('guardar oferta', () => {
  const corpo = { active: true, partner_price: 30, price_basis: 'per_person', cancel_hours: 24 };

  it('guardar oferta valida faz upsert e devolve a oferta', async () => {
    const { res } = await chamar(guardarOferta, { params: { unitId: 'u1' }, body: corpo });
    expect(estado.upserts).toHaveLength(1);
    expect(estado.upserts[0].tabela).toBe('partner_offers');
    expect(estado.upserts[0].row).toMatchObject({ operator_id: 'op1', unit_id: 'u1', partner_price: 30, price_basis: 'per_person', cancel_hours: 24, active: true });
    expect(res.json).toHaveBeenCalledWith({ data: expect.objectContaining({ unit_id: 'u1', partner_price: 30 }) });
  });

  it('oferta sem horarios da PARTNER_OFFER_NEEDS_SLOTS', async () => {
    estado.tabelas.units[0] = { ...UNIDADE, description: JSON.stringify({ time_slots: [] }) };
    const { res } = await chamar(guardarOferta, { params: { unitId: 'u1' }, body: corpo });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_OFFER_NEEDS_SLOTS' }));
    expect(estado.upserts).toHaveLength(0);
  });

  it('preco negativo da PARTNER_OFFER_INVALID', async () => {
    const { res } = await chamar(guardarOferta, { params: { unitId: 'u1' }, body: { ...corpo, partner_price: -1 } });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_OFFER_INVALID' }));
  });

  it('base ou prazo invalidos dao PARTNER_OFFER_INVALID', async () => {
    const a = await chamar(guardarOferta, { params: { unitId: 'u1' }, body: { ...corpo, price_basis: 'x' } });
    const b = await chamar(guardarOferta, { params: { unitId: 'u1' }, body: { ...corpo, cancel_hours: 721 } });
    expect(a.res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_OFFER_INVALID' }));
    expect(b.res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_OFFER_INVALID' }));
  });

  it('unidade de outro operador da 404', async () => {
    const { res } = await chamar(guardarOferta, { params: { unitId: 'u9' }, body: corpo });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  it('obter oferta de unidade alheia da 404 e sem oferta devolve null', async () => {
    const a = await chamar(obterOferta, { params: { unitId: 'u9' } });
    expect(a.res.status).toHaveBeenCalledWith(404);
    const b = await chamar(obterOferta, { params: { unitId: 'u1' } });
    expect(b.res.json).toHaveBeenCalledWith({ data: null });
  });
});

describe('ofertas disponiveis', () => {
  const parceria = (extra = {}) => ({ operator_id: 'op1', partner_operator_id: 'op2', status: 'accepted', active: true, name: 'Parceiro Dois', ...extra });
  // A linha do outro lado: o parceiro tambem aceitou e mantem a parceria activa
  const inversa = (extra = {}) => ({ operator_id: 'op2', partner_operator_id: 'op1', status: 'accepted', active: true, name: 'Eu', ...extra });
  const oferta = (extra = {}) => ({ id: 'o1', operator_id: 'op2', unit_id: 'u2', partner_price: 25, price_basis: 'per_person', cancel_hours: 24, active: true, ...extra });
  const unidade2 = { id: 'u2', operator_id: 'op2', name: 'Passeio Dois', status: 'active', description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 10 }] }) };

  beforeEach(() => {
    estado.tabelas.units.push(unidade2);
    estado.tabelas.partner_offers = [oferta()];
  });

  it('disponiveis so de parceiros aceites e activos', async () => {
    estado.tabelas.partners = [parceria(), inversa()];
    const ok = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    const dados = ok.res.json.mock.calls[0][0].data;
    expect(dados.offers).toHaveLength(1);
    expect(dados.offers[0]).toMatchObject({ id: 'o1', unit_id: 'u2', unit_name: 'Passeio Dois', partner_operator_id: 'op2', partner_name: 'Parceiro Dois', partner_price: 25, price_basis: 'per_person', cancel_hours: 24 });
    expect(dados.offers[0].slots).toEqual([{ time: '09:00', capacity: 10, remaining: 9 }]);

    estado.tabelas.partners = [parceria({ status: 'rejected' }), inversa()];
    const rec = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(rec.res.json.mock.calls[0][0].data.offers).toEqual([]);

    estado.tabelas.partners = [parceria({ active: false }), inversa()];
    const inat = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(inat.res.json.mock.calls[0][0].data.offers).toEqual([]);
  });

  it('parceiro que desactivou a parceria do seu lado deixa de aparecer', async () => {
    estado.tabelas.partners = [parceria(), inversa({ active: false })];
    const desactivou = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(desactivou.res.json.mock.calls[0][0].data).toEqual({ offers: [], other_currency_partners: [] });

    estado.tabelas.partners = [parceria(), inversa({ status: 'pending' })];
    const pendente = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(pendente.res.json.mock.calls[0][0].data.offers).toEqual([]);

    estado.tabelas.partners = [parceria()];
    const semLinha = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(semLinha.res.json.mock.calls[0][0].data.offers).toEqual([]);
  });

  it('ofertas de ex-parceiro nao aparecem', async () => {
    estado.tabelas.partners = [];
    const { res } = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(res.json.mock.calls[0][0].data).toEqual({ offers: [], other_currency_partners: [] });
  });

  it('parceiro com outra moeda vai para other_currency_partners', async () => {
    estado.tabelas.partners = [parceria({ partner_operator_id: 'op3', name: 'Parceiro Tres' }), inversa({ operator_id: 'op3' })];
    estado.tabelas.partner_offers = [oferta({ operator_id: 'op3' })];
    const { res } = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(res.json.mock.calls[0][0].data).toEqual({ offers: [], other_currency_partners: ['Parceiro Tres'] });
  });

  it('slots ja iniciados hoje vem com remaining 0', async () => {
    estado.tabelas.partners = [parceria(), inversa()];
    // 12:00 UTC = 11:00 em Cabo Verde; o slot das 09:00 ja comecou
    const { res } = await chamar(disponiveis, { query: { date: '2026-12-03' } });
    expect(res.json.mock.calls[0][0].data.offers[0].slots[0].remaining).toBe(0);
  });

  it('unidade inactiva nao conta', async () => {
    estado.tabelas.partners = [parceria(), inversa()];
    estado.tabelas.units[2] = { ...unidade2, status: 'inactive' };
    const { res } = await chamar(disponiveis, { query: { date: '2026-12-10' } });
    expect(res.json.mock.calls[0][0].data.offers).toEqual([]);
  });

  it('data invalida da 400 INVALID_DATE', async () => {
    const { res } = await chamar(disponiveis, { query: { date: '2026-02-30' } });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_DATE' }));
  });
});

describe('helpers de parceiros', () => {
  it("prazoCancelamento('2026-12-20','09:00',24)", () => {
    expect(prazoCancelamento('2026-12-20', '09:00', 24)).toEqual(new Date('2026-12-19T10:00:00Z'));
    expect(prazoCancelamento('2026-12-20', '09:00:00', 0)).toEqual(new Date('2026-12-20T10:00:00Z'));
  });

  it('totalParceiro por pessoa e por reserva', () => {
    expect(totalParceiro({ partner_price: 30, price_basis: 'per_person' }, 4)).toBe(120);
    expect(totalParceiro({ partner_price: 30, price_basis: 'per_booking' }, 4)).toBe(30);
    expect(totalParceiro({ partner_price: 10.005, price_basis: 'per_person' }, 3)).toBe(30.02);
  });
});
