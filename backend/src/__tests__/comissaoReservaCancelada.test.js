/* Cancelar uma reserva cancela a comissao do vendedor ainda por pagar (decisao do dono 2026-12-16);
   antes ficava "por pagar" para sempre. As ja pagas ficam, e uma cancelada nao se marca como paga. */
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(), actualizarStatsCheckout: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../helpers/emailTemplates', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../utils/urls', () => ({ frontendBase: jest.fn(() => 'https://app') }));
jest.mock('../helpers/cancelamentoParceiro', () => ({ aoCancelarReservaDoVendedor: jest.fn(), aoCancelarReservaDoPrestador: jest.fn() }));

const mockBd = { reservations: [], seller_commissions: [], job_assignments: [], orders: [], falhaComissoes: false, falhaAtribuicoes: false };
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: jest.fn((tabela) => {
      const b = { f: [], v: null };
      b.select = jest.fn(() => b);
      b.eq = jest.fn((c, v) => { b.f.push((l) => l[c] === v); return b; });
      b.neq = jest.fn((c, v) => { b.f.push((l) => l[c] !== v); return b; });
      b.in = jest.fn((c, vs) => { b.f.push((l) => vs.includes(l[c])); return b; });
      b.update = jest.fn((v) => { b.v = v; return b; });
      const correr = () => {
        if (tabela === 'seller_commissions' && mockBd.falhaComissoes) return { data: null, error: { message: 'bd em baixo' } };
        if (tabela === 'job_assignments' && mockBd.falhaAtribuicoes) return { data: null, error: { message: 'atribuicoes em baixo' } };
        const linhas = (mockBd[tabela] || []).filter((l) => b.f.every((g) => g(l)));
        if (b.v) linhas.forEach((l) => Object.assign(l, b.v));
        return { data: linhas, error: null };
      };
      const um = () => { const r = correr(); return Promise.resolve(r.error ? r : { data: r.data[0] || null, error: null }); };
      b.single = jest.fn(um); b.maybeSingle = jest.fn(um);
      b.then = (ok, ko) => Promise.resolve(correr()).then(ok, ko);
      return b;
    }),
  },
}));

const { mudarStatus } = require('../controllers/reservationsController');
const { marcarPaga } = require('../controllers/sellerCommissionsController');

async function chamar(fn, id, body) {
  const res = {}; res.status = jest.fn(() => res); res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ operator: { id: 'op1' }, params: { id }, body }, res, next);
  expect(next).not.toHaveBeenCalled();
  return { status: res.status.mock.calls[0]?.[0] || 200, corpo: res.json.mock.calls[0][0] };
}
const estados = () => Object.fromEntries(mockBd.seller_commissions.map((c) => [c.id, c.status]));

beforeEach(() => {
  mockBd.falhaComissoes = false;
  mockBd.falhaAtribuicoes = false;
  mockBd.job_assignments = [
    { id: 'jPor', operator_id: 'op1', reservation_id: 'r1', status: 'pending' },
    { id: 'jFeito', operator_id: 'op1', reservation_id: 'r1', status: 'completed' },
    { id: 'jOutra', operator_id: 'op1', reservation_id: 'r2', status: 'confirmed' },
  ];
  mockBd.orders = [
    { id: 'oPor', operator_id: 'op1', reservation_id: 'r1', status: 'received' },
    { id: 'oFeito', operator_id: 'op1', reservation_id: 'r1', status: 'delivered' },
    { id: 'oOutra', operator_id: 'op1', reservation_id: 'r2', status: 'received' },
  ];
  mockBd.reservations = [{ id: 'r1', operator_id: 'op1', status: 'confirmed', source: 'manual', check_in: '2026-12-01', customer_email: 'a@b.cv', operators: { name: 'Op' } }];
  mockBd.seller_commissions = [
    { id: 'porPagar', operator_id: 'op1', reservation_id: 'r1', status: 'pending', paid_at: null },
    { id: 'paga', operator_id: 'op1', reservation_id: 'r1', status: 'paid', paid_at: '2026-12-02' },
    { id: 'outra', operator_id: 'op1', reservation_id: 'r2', status: 'pending', paid_at: null },
  ];
});

describe('cancelar a reserva', () => {
  it.each(['cancelled', 'no_show'])('%s cancela os pre-pedidos por acabar dessa reserva', async (status) => {
    expect((await chamar(mudarStatus, 'r1', { status })).status).toBe(200);
    expect(Object.fromEntries(mockBd.orders.map((o) => [o.id, o.status])))
      .toEqual({ oPor: 'cancelled', oFeito: 'delivered', oOutra: 'received' });
  });
  it('cancela so a comissao por pagar dessa reserva', async () => {
    expect((await chamar(mudarStatus, 'r1', { status: 'cancelled' })).status).toBe(200);
    expect(estados()).toEqual({ porPagar: 'cancelled', paga: 'paid', outra: 'pending' });
  });
  it('outros estados nao mexem na comissao', async () => {
    await chamar(mudarStatus, 'r1', { status: 'checked_in' });
    expect(estados().porPagar).toBe('pending');
  });
  it('uma falha nas comissoes nao impede o cancelamento', async () => {
    mockBd.falhaComissoes = true;
    const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await chamar(mudarStatus, 'r1', { status: 'cancelled' })).status).toBe(200);
    expect(mockBd.reservations[0].status).toBe('cancelled');
    expect(erro).toHaveBeenCalledWith(expect.stringContaining('[Comissao]'), 'bd em baixo');
    erro.mockRestore();
  });
});

describe('cancelar a reserva cancela as atribuicoes (guias e condutores)', () => {
  const atrib = () => Object.fromEntries(mockBd.job_assignments.map((j) => [j.id, j.status]));
  it('as por fazer dessa reserva passam a canceladas; as concluidas e as de outras reservas ficam', async () => {
    expect((await chamar(mudarStatus, 'r1', { status: 'cancelled' })).status).toBe(200);
    expect(atrib()).toEqual({ jPor: 'cancelled', jFeito: 'completed', jOutra: 'confirmed' });
  });
  it('outros estados nao mexem nas atribuicoes', async () => {
    await chamar(mudarStatus, 'r1', { status: 'checked_in' });
    expect(atrib().jPor).toBe('pending');
  });
  it('uma falha nas atribuicoes regista-se e nao impede o cancelamento', async () => {
    mockBd.falhaAtribuicoes = true;
    const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await chamar(mudarStatus, 'r1', { status: 'cancelled' })).status).toBe(200);
    expect(mockBd.reservations[0].status).toBe('cancelled');
    expect(erro).toHaveBeenCalledWith(expect.stringContaining('[Atribuicoes]'), 'atribuicoes em baixo');
    erro.mockRestore();
  });
});

describe('marcar como paga', () => {
  it('a por pagar passa a paga', async () => {
    await chamar(marcarPaga, 'porPagar', { status: 'paid' });
    expect(estados().porPagar).toBe('paid');
  });
  it('a cancelada e recusada (ecra aberto antes do cancelamento)', async () => {
    mockBd.seller_commissions[0].status = 'cancelled';
    expect(await chamar(marcarPaga, 'porPagar', { status: 'paid' })).toMatchObject({ status: 404 });
    expect(estados().porPagar).toBe('cancelled');
  });
});
