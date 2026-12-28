/* reservas entre parceiros: o vendedor reserva um servico do parceiro a partir da sua reserva.
   O prestador recebe uma reserva confirmada; o turista nunca e contactado nem exposto. */
const estado = { tabelas: {}, inseridos: [], rpcs: [], rpcResposta: null };

jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    let linhas = (estado.tabelas[tabela] || []).slice();
    const b = {};
    b.select = jest.fn(() => b);
    b.order = jest.fn(() => b);
    b.limit = jest.fn((n) => { linhas = linhas.slice(0, n); return b; });
    b.range = jest.fn((de, ate) => { linhas = linhas.slice(de, ate + 1); return b; });
    b.eq = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] === v); return b; });
    b.in = jest.fn((c, vs) => { linhas = linhas.filter((r) => vs.includes(r[c])); return b; });
    b.gt = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] > v); return b; });
    b.gte = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] >= v); return b; });
    b.lt = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] < v); return b; });
    b.not = jest.fn((c, op, v) => { if (op === 'is' && v === null) linhas = linhas.filter((r) => r[c] != null); return b; });
    b.insert = jest.fn((row) => { estado.inseridos.push({ tabela, row }); linhas = []; return b; });
    b.upsert = jest.fn((row) => {
      const linha = { id: 'dep-novo', status: 'open', ...row };
      estado.inseridos.push({ tabela, row: linha });
      estado.tabelas[tabela] = [...(estado.tabelas[tabela] || []), linha];
      return b;
    });
    b.maybeSingle = jest.fn(() => Promise.resolve({ data: linhas[0] || null, error: null }));
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve({ data: linhas, error: null }).then(ok, ko);
    return b;
  }
  return {
    supabaseAdmin: {
      from: jest.fn((t) => construir(t)),
      rpc: jest.fn((nome, params) => {
        estado.rpcs.push({ nome, params });
        return Promise.resolve(estado.rpcResposta);
      }),
    },
  };
});

jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));

const { criar, listarDaReserva } = require('../controllers/partnerBookingsController');
const { enviarEmail } = require('../helpers/emailHelper');
const { obterOuCriarCliente } = require('../helpers/customerHelper');
const { dataCurta, horaCurta } = require('../helpers/avisosParceiro');

const VENDEDOR = { id: 'op1', name: 'Logan', email: 'logan@exemplo.cv', phone: '+2389991111', currency: 'EUR' };
const PRESTADOR = { id: 'op2', name: 'Sal Buggy', email: 'buggy@exemplo.cv', phone: '+2389992222', currency: 'EUR' };
const RESERVA = {
  id: 'r1', operator_id: 'op1', status: 'confirmed', check_in: '2026-12-18', check_out: '2026-12-22',
  customer_name: 'Ana Ferreira', customer_email: 'ana@turista.cv', customer_phone: '+351910000000',
  notes_guest: '{"hotel":"Hotel Morabeza","room":"12"}',
};
const OFERTA = { id: 'of1', operator_id: 'op2', unit_id: 'u2', partner_price: 30, price_basis: 'per_person', cancel_hours: 24, active: true };
const UNIDADE = { id: 'u2', operator_id: 'op2', name: 'Buggy', status: 'active', description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 6 }] }) };
const CORPO = { seller_reservation_id: 'r1', offer_id: 'of1', service_date: '2026-12-20', start_time: '09:00', guests: 4, sale_price: 180 };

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

const reservar = (extra = {}) => chamar(criar, { body: { ...CORPO, ...extra } });
/* O aviso ao prestador nao e esperado antes da resposta: deixa correr o que ficou pendente */
const esvaziar = () => new Promise((r) => setImmediate(r));
const notificacoes = () => estado.inseridos.filter((i) => i.tabela === 'notifications').map((i) => i.row);

function esperarRecusa(res, http, code) {
  expect(res.status).toHaveBeenCalledWith(http);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code }));
  expect(estado.rpcs).toHaveLength(0);
  expect(notificacoes()).toHaveLength(0);
  expect(enviarEmail).not.toHaveBeenCalled();
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date('2026-12-03T12:00:00Z'), doNotFake: ['setImmediate'] });
  estado.inseridos = [];
  estado.rpcs = [];
  estado.rpcResposta = { data: 'pb1', error: null };
  estado.tabelas = {
    operators: [VENDEDOR, PRESTADOR, { id: 'op3', name: 'Outra Moeda', email: 'cve@exemplo.cv', currency: 'CVE' }],
    reservations: [RESERVA],
    partner_offers: [OFERTA],
    units: [UNIDADE],
    partners: [
      { operator_id: 'op1', partner_operator_id: 'op2', status: 'accepted', active: true },
      { operator_id: 'op2', partner_operator_id: 'op1', status: 'accepted', active: true },
    ],
    blocked_dates: [],
    partner_bookings: [],
  };
});
afterEach(() => { jest.useRealTimers(); });

describe('criar reserva de parceiro', () => {
  it('cria via rpc com preco de parceiro, prazo e notas sem dados do turista', async () => {
    const { res, next } = await reservar();
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ data: { id: 'pb1' } });

    expect(estado.rpcs).toHaveLength(1);
    expect(estado.rpcs[0].nome).toBe('criar_reserva_parceiro');
    expect(estado.rpcs[0].params).toEqual({
      p_provider_operator_id: 'op2',
      p_unit_id: 'u2',
      p_customer_id: 'cli1',
      p_customer_name: 'Logan',
      p_customer_email: 'logan@exemplo.cv',
      p_customer_phone: '+2389991111',
      p_service_date: '2026-12-20',
      p_start_time: '09:00',
      p_guests: 4,
      p_capacity: 6,
      p_partner_total: 120,
      p_notes: 'Cliente: Ana | 4 pessoas | Recolha: Hotel Morabeza — Quarto/Apto 12',
      p_seller_operator_id: 'op1',
      p_seller_reservation_id: 'r1',
      p_offer_id: 'of1',
      p_unit_name: 'Buggy',
      p_sale_price: 180,
      p_currency: 'EUR',
      p_cancel_deadline: '2026-12-19T10:00:00.000Z',
    });
    // o cliente do prestador e o vendedor, nunca o turista
    expect(obterOuCriarCliente).toHaveBeenCalledWith('op2', { name: 'Logan', email: 'logan@exemplo.cv', phone: '+2389991111' });
    expect(JSON.stringify(estado.rpcs[0].params)).not.toMatch(/turista|Ferreira|\+351/);
  });

  it('notas sem recolha quando a reserva nao tem hotel', async () => {
    estado.tabelas.reservations = [{ ...RESERVA, notes_guest: null }];
    await reservar();
    expect(estado.rpcs[0].params.p_notes).toBe('Cliente: Ana | 4 pessoas');
  });

  it('avisa o prestador com o texto certo', async () => {
    await reservar();
    await esvaziar();
    expect(notificacoes()).toEqual([{
      operator_id: 'op2',
      notification_type: 'partner_booking_new',
      content: 'Logan reservou Buggy para 4 pessoas a 20/12 às 09:00',
      link: '/reservas',
    }]);
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'buggy@exemplo.cv',
      subject: 'Nova reserva de parceiro: Buggy, 20/12',
    }));
    const { html, text } = enviarEmail.mock.calls[0][0];
    expect(html).toContain('Logan reservou Buggy para 4 pessoas a 20/12 às 09:00');
    expect(html).toContain('Abrir no SalDesk');
    expect(text).toContain('Logan reservou Buggy para 4 pessoas a 20/12 às 09:00');
  });

  it('servico com quebra de linha no nome: o assunto do email sai numa linha so', async () => {
    estado.tabelas.units = [{ ...UNIDADE, name: 'Buggy\r\nSal' }];
    await reservar();
    await esvaziar();
    expect(enviarEmail.mock.calls[0][0].subject).toBe('Nova reserva de parceiro: Buggy Sal, 20/12');
  });

  it('a notificacao vem na lingua do prestador; o email fica como estava', async () => {
    estado.tabelas.operators[1] = { ...PRESTADOR, language: 'en' };
    await reservar();
    await esvaziar();
    expect(notificacoes()[0].content).toBe('Logan booked Buggy for 4 people on 20/12 at 09:00');
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'buggy@exemplo.cv', subject: 'Nova reserva de parceiro: Buggy, 20/12',
    }));
    expect(enviarEmail.mock.calls[0][0].text).toContain('Logan reservou Buggy para 4 pessoas a 20/12 às 09:00');
  });

  it('nao contacta o turista', async () => {
    await reservar();
    await esvaziar();
    expect(enviarEmail).toHaveBeenCalledTimes(1);
    for (const [args] of enviarEmail.mock.calls) {
      expect(args.to).toBe('buggy@exemplo.cv');
      expect(`${args.html}${args.text}`).not.toMatch(/ana@turista|Ferreira|\+351/);
    }
    expect(notificacoes().every((n) => n.operator_id === 'op2')).toBe(true);
  });

  it('sem vagas da 409 PARTNER_UNAVAILABLE e nao chama rpc', async () => {
    estado.tabelas.reservations.push({ id: 'rx', unit_id: 'u2', check_in: '2026-12-20', start_time: '09:00:00', guests: 3, status: 'confirmed' });
    const { res } = await reservar();
    esperarRecusa(res, 409, 'PARTNER_UNAVAILABLE');
  });

  it('horario ja comecado da 409 PARTNER_UNAVAILABLE', async () => {
    // 12:00 UTC = 11:00 em Cabo Verde; o horario das 09:00 de hoje ja arrancou
    estado.tabelas.reservations = [{ ...RESERVA, check_in: '2026-12-01' }];
    const { res } = await reservar({ service_date: '2026-12-03' });
    esperarRecusa(res, 409, 'PARTNER_UNAVAILABLE');
  });

  it('rpc a dizer PARTNER_UNAVAILABLE da 409', async () => {
    estado.rpcResposta = { data: null, error: { message: 'PARTNER_UNAVAILABLE', code: 'P0001' } };
    const { res, next } = await reservar();
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'O parceiro não tem vagas suficientes neste horário', code: 'PARTNER_UNAVAILABLE' });
    expect(notificacoes()).toHaveLength(0);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('rpc a dizer PARTNER_RESERVATION_NOT_ELIGIBLE da 409', async () => {
    estado.rpcResposta = { data: null, error: { message: 'PARTNER_RESERVATION_NOT_ELIGIBLE' } };
    const { res } = await reservar();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_RESERVATION_NOT_ELIGIBLE' }));
  });

  it('outro erro da rpc vai para next', async () => {
    estado.rpcResposta = { data: null, error: { message: 'deadlock detected' } };
    const { res, next } = await reservar();
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(notificacoes()).toHaveLength(0);
  });

  it('reserva do vendedor cancelada da 409 PARTNER_RESERVATION_NOT_ELIGIBLE', async () => {
    estado.tabelas.reservations = [{ ...RESERVA, status: 'cancelled' }];
    const { res } = await reservar();
    esperarRecusa(res, 409, 'PARTNER_RESERVATION_NOT_ELIGIBLE');
    expect(res.json).toHaveBeenCalledWith({ error: 'Só pode juntar serviços de parceiros a reservas pendentes ou confirmadas, de hoje em diante', code: 'PARTNER_RESERVATION_NOT_ELIGIBLE' });
  });

  it('reserva do vendedor ja terminada da 409 PARTNER_RESERVATION_NOT_ELIGIBLE', async () => {
    estado.tabelas.reservations = [{ ...RESERVA, check_in: '2026-11-28', check_out: '2026-12-02' }];
    const { res } = await reservar({ service_date: '2026-12-01' });
    esperarRecusa(res, 409, 'PARTNER_RESERVATION_NOT_ELIGIBLE');
  });

  it('reserva de outro operador da 404 NOT_FOUND', async () => {
    estado.tabelas.reservations = [{ ...RESERVA, operator_id: 'op9' }];
    const { res } = await reservar();
    esperarRecusa(res, 404, 'NOT_FOUND');
  });

  it('data fora da estadia da 400', async () => {
    const depois = await reservar({ service_date: '2026-12-23' });
    esperarRecusa(depois.res, 400, 'PARTNER_DATE_OUT_OF_STAY');
    const antes = await reservar({ service_date: '2026-12-17' });
    esperarRecusa(antes.res, 400, 'PARTNER_DATE_OUT_OF_STAY');
    // estadia que comecou ontem: so de hoje em diante
    estado.tabelas.reservations = [{ ...RESERVA, check_in: '2026-12-01' }];
    const passado = await reservar({ service_date: '2026-12-02' });
    esperarRecusa(passado.res, 400, 'PARTNER_DATE_OUT_OF_STAY');
    expect(passado.res.json).toHaveBeenCalledWith({ error: 'A data do serviço tem de estar dentro das datas da reserva', code: 'PARTNER_DATE_OUT_OF_STAY' });
  });

  it('nao parceiros da 403', async () => {
    estado.tabelas.partners = [{ operator_id: 'op1', partner_operator_id: 'op2', status: 'pending', active: true }];
    const { res } = await reservar();
    esperarRecusa(res, 403, 'PARTNER_NOT_PARTNER');
  });

  it('prestador que desactivou a parceria do seu lado da 403 PARTNER_NOT_PARTNER', async () => {
    estado.tabelas.partners[1] = { ...estado.tabelas.partners[1], active: false };
    const desactivou = await reservar();
    esperarRecusa(desactivou.res, 403, 'PARTNER_NOT_PARTNER');

    // sem a linha do prestador tambem nao ha parceria
    estado.tabelas.partners = [estado.tabelas.partners[0]];
    const semLinha = await reservar();
    esperarRecusa(semLinha.res, 403, 'PARTNER_NOT_PARTNER');
  });

  it('reserva de parceiro nao se revende: 409 PARTNER_RESERVATION_NOT_ELIGIBLE', async () => {
    estado.tabelas.reservations = [{ ...RESERVA, source: 'partner' }];
    const { res } = await reservar();
    esperarRecusa(res, 409, 'PARTNER_RESERVATION_NOT_ELIGIBLE');
  });

  it('reserva com lugar retido por pagar com cartao da 409 PARTNER_RESERVATION_NOT_ELIGIBLE', async () => {
    const retida = {
      ...RESERVA, source: 'public', status: 'pending', payment_status: 'pending', payment_method: 'sisp',
      hold_expires_at: '2026-12-03T12:20:00Z',
    };
    estado.tabelas.reservations = [retida];
    const { res } = await reservar();
    esperarRecusa(res, 409, 'PARTNER_RESERVATION_NOT_ELIGIBLE');
  });

  it('reserva com retencao vencida ou ja paga pode receber servicos', async () => {
    const base = {
      ...RESERVA, source: 'public', status: 'pending', payment_status: 'pending', payment_method: 'paypal',
      hold_expires_at: '2026-12-03T11:50:00Z',
    };
    estado.tabelas.reservations = [base];
    const vencida = await reservar();
    expect(vencida.res.status).toHaveBeenCalledWith(201);

    estado.tabelas.reservations = [{ ...base, status: 'confirmed', payment_status: 'paid', hold_expires_at: '2026-12-03T12:20:00Z' }];
    const paga = await reservar();
    expect(paga.res.status).toHaveBeenCalledWith(201);
  });

  it('email lento ao prestador nao atrasa a resposta 201', async () => {
    enviarEmail.mockImplementationOnce(() => new Promise(() => {}));
    const { res, next } = await reservar();
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ data: { id: 'pb1' } });
  }, 2000);

  it('moedas diferentes da 409', async () => {
    estado.tabelas.operators[1] = { ...PRESTADOR, currency: 'CVE' };
    const { res } = await reservar();
    esperarRecusa(res, 409, 'PARTNER_CURRENCY_MISMATCH');
  });

  it('oferta inactiva da 404 PARTNER_OFFER_UNAVAILABLE', async () => {
    estado.tabelas.partner_offers = [{ ...OFERTA, active: false }];
    const inactiva = await reservar();
    esperarRecusa(inactiva.res, 404, 'PARTNER_OFFER_UNAVAILABLE');

    estado.tabelas.partner_offers = [OFERTA];
    estado.tabelas.units = [{ ...UNIDADE, status: 'inactive' }];
    const unidadeInactiva = await reservar();
    esperarRecusa(unidadeInactiva.res, 404, 'PARTNER_OFFER_UNAVAILABLE');

    const inexistente = await reservar({ offer_id: 'nao-existe' });
    esperarRecusa(inexistente.res, 404, 'PARTNER_OFFER_UNAVAILABLE');
  });

  it('horario que nao existe da 400 INVALID_TIME_SLOT', async () => {
    const { res } = await reservar({ start_time: '10:30' });
    esperarRecusa(res, 400, 'INVALID_TIME_SLOT');
  });

  it('campos em falta ou invalidos dao 400 MISSING_FIELDS', async () => {
    for (const extra of [{ offer_id: undefined }, { guests: 0 }, { guests: 1.5 }, { sale_price: -1 }, { sale_price: 'abc' }, { service_date: '' }]) {
      const { res } = await reservar(extra);
      esperarRecusa(res, 400, 'MISSING_FIELDS');
    }
  });
});

describe('prestador com saidas', () => {
  const comSaidas = { ...UNIDADE, uses_departures: true, pickup_mode: 'shared' };
  const saida = (extra) => ({
    id: 'dep1', operator_id: 'op2', unit_id: 'u2', date: '2026-12-20', start_time: '09:00',
    capacity: 6, status: 'open', pickup_mode: 'shared', capacity_custom: false, ...extra,
  });
  const criadas = () => estado.inseridos.filter((i) => i.tabela === 'departures').map((i) => i.row);

  beforeEach(() => {
    estado.tabelas.units = [comSaidas];
    estado.tabelas.departures = [];
  });

  function esperarSemVagas(res) {
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'O parceiro não tem vagas suficientes neste horário', code: 'PARTNER_UNAVAILABLE' });
    expect(notificacoes()).toHaveLength(0);
    expect(enviarEmail).not.toHaveBeenCalled();
  }

  it('prestador com saidas passa p_departure_id', async () => {
    const { res, next } = await reservar();
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(criadas()).toEqual([expect.objectContaining({ operator_id: 'op2', unit_id: 'u2', date: '2026-12-20', start_time: '09:00', capacity: 6 })]);
    expect(estado.rpcs[0].params).toMatchObject({ p_departure_id: 'dep-novo', p_capacity: 6 });
  });

  it('a capacidade e a da saida, nao a do horario', async () => {
    estado.tabelas.departures = [saida({ capacity: 10 })];
    const { res } = await reservar({ guests: 8 });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(estado.rpcs[0].params).toMatchObject({ p_departure_id: 'dep1', p_capacity: 10 });
    expect(criadas()).toHaveLength(0);
  });

  it('saida fechada da PARTNER_UNAVAILABLE sem chamar a funcao', async () => {
    estado.tabelas.departures = [saida({ status: 'closed' })];
    const { res } = await reservar();
    esperarSemVagas(res);
    expect(estado.rpcs).toHaveLength(0);
    expect(obterOuCriarCliente).not.toHaveBeenCalled();
  });

  it('saida fechada depois de contadas as vagas tambem nao chama a funcao nem cria cliente', async () => {
    let leituras = 0;
    const linha = saida();
    // a primeira leitura do estado e a da contagem de vagas; a seguinte ja a ve fechada
    Object.defineProperty(linha, 'status', { get: () => (leituras++ === 0 ? 'open' : 'closed') });
    estado.tabelas.departures = [linha];
    const { res } = await reservar();
    esperarSemVagas(res);
    expect(estado.rpcs).toHaveLength(0);
    expect(obterOuCriarCliente).not.toHaveBeenCalled();
  });

  it('pedido recusado antes das vagas nao cria a saida', async () => {
    const semVagas = await reservar({ guests: 7 });
    esperarSemVagas(semVagas.res);
    estado.tabelas.partners = [];
    await reservar();
    expect(criadas()).toHaveLength(0);
  });

  it('recusa do gatilho (saida cheia ou fechada) da PARTNER_UNAVAILABLE', async () => {
    for (const message of ['DEPARTURE_FULL', 'DEPARTURE_CLOSED']) {
      estado.rpcResposta = { data: null, error: { message, code: 'P0001' } };
      const { res, next } = await reservar();
      expect(next).not.toHaveBeenCalled();
      esperarSemVagas(res);
    }
  });

  it('outra recusa da base de dados continua a ir para next', async () => {
    estado.rpcResposta = { data: null, error: { message: 'DEPARTURE_MISMATCH', code: 'P0001' } };
    const { res, next } = await reservar();
    expect(next).toHaveBeenCalledWith(estado.rpcResposta.error);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('com as saidas desligadas nao cria saida nem envia p_departure_id', async () => {
    estado.tabelas.units = [{ ...comSaidas, uses_departures: false }];
    const { res } = await reservar();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(criadas()).toHaveLength(0);
    expect(estado.rpcs[0].params).not.toHaveProperty('p_departure_id');
    expect(estado.rpcs[0].params.p_capacity).toBe(6);
  });
});

describe('listar reservas de parceiro de uma reserva', () => {
  const linha = (extra) => ({
    seller_operator_id: 'op1', provider_operator_id: 'op2', seller_reservation_id: 'r1', provider_reservation_id: 'rp',
    unit_name: 'Buggy', service_date: '2026-12-20', start_time: '09:00:00', guests: 4, partner_price: 120, sale_price: 180,
    currency: 'EUR', status: 'active', cancel_deadline: '2026-12-19T10:00:00+00:00', paid_at: null, created_at: '2026-12-03T10:00:00Z',
    ...extra,
  });

  it('listarDaReserva calcula can_cancel', async () => {
    estado.tabelas.partner_bookings = [
      linha({ id: 'pb1' }),
      linha({ id: 'pb2', cancel_deadline: '2026-12-03T11:00:00+00:00' }),
      linha({ id: 'pb3', status: 'cancelled_by_seller' }),
      linha({ id: 'pb4', seller_operator_id: 'op9' }),
      linha({ id: 'pb5', seller_reservation_id: 'r2' }),
    ];
    const { res } = await chamar(listarDaReserva, { query: { reservation_id: 'r1' } });
    const dados = res.json.mock.calls[0][0].data;
    expect(dados.map((d) => [d.id, d.can_cancel])).toEqual([['pb1', true], ['pb2', false], ['pb3', false]]);
    expect(dados[0]).toEqual({
      id: 'pb1', unit_name: 'Buggy', provider_name: 'Sal Buggy', service_date: '2026-12-20', start_time: '09:00:00',
      guests: 4, partner_price: 120, sale_price: 180, currency: 'EUR', status: 'active',
      cancel_deadline: '2026-12-19T10:00:00+00:00', paid_at: null, can_cancel: true,
    });
  });

  it('sem reservation_id da 400 MISSING_FIELDS', async () => {
    const { res } = await chamar(listarDaReserva, { query: {} });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'MISSING_FIELDS' }));
  });
});

describe('helpers de avisos', () => {
  it('dataCurta e horaCurta', () => {
    expect(dataCurta('2026-12-20')).toBe('20/12');
    expect(horaCurta('09:00:00')).toBe('09:00');
    expect(horaCurta('09:00')).toBe('09:00');
  });
});
