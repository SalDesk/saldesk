/* Editar uma reserva (painel, reagendar, arrastar no Calendario) segue as mesmas regras de lugares
   da criacao e recalcula o preco (decisao do dono 2026-12-14: "recalcular e mostrar").
   Reservas de parceiro/OTA, com voucher ou com opcoes mantem o preco. Enviar voucher reenvia a
   confirmacao ao cliente (antes a rota nao existia: 404). Verificacao de 2026-12-04. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn() }));
jest.mock('../helpers/bookingHelpers', () => ({
  ...jest.requireActual('../helpers/bookingHelpers'),
  verificarDisponibilidadeSlot: jest.fn(() => Promise.resolve(true)),
  verificarDisponibilidade: jest.fn(() => Promise.resolve(true)),
  verificarDisponibilidadeMesa: jest.fn(() => Promise.resolve(true)),
  verificarLugarDia: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(), actualizarStatsCheckout: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/emailTemplates', () => ({
  confirmacaoClienteEmail: jest.fn(() => ({ subject: 'Reserva', html: 'h', text: 't' })),
  notificacaoOperadorEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
}));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../utils/urls', () => ({ frontendBase: jest.fn(() => 'https://app.saldesk.cv') }));
jest.mock('../helpers/cancelamentoParceiro', () => ({ aoCancelarReservaDoVendedor: jest.fn(), aoCancelarReservaDoPrestador: jest.fn() }));

const mockEstado = { reserva: null, unidades: {}, actualizacoes: [], comissoes: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { filtros: {}, mudancas: null };
    ['select', 'order', 'in', 'limit', 'or', 'gte', 'lte', 'lt', 'gt', 'neq', 'not'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.eq = jest.fn((c, v) => { b.filtros[c] = v; return b; });
    b.update = jest.fn((m) => { b.mudancas = m; return b; });
    const resolver = () => {
      if (tabela === 'reservations') {
        const r = mockEstado.reserva;
        if (!r || b.filtros.id !== r.id || b.filtros.operator_id !== r.operator_id) return { data: null, error: { code: 'PGRST116' } };
        if (b.mudancas) {
          mockEstado.actualizacoes.push(b.mudancas);
          Object.assign(r, b.mudancas);
        }
        return { data: { ...r, units: { name: mockEstado.unidades[r.unit_id]?.name, unit_type: 'tour' } }, error: null };
      }
      if (tabela === 'units') {
        const u = mockEstado.unidades[b.filtros.id];
        return u && u.operator_id === b.filtros.operator_id ? { data: u, error: null } : { data: null, error: { code: 'PGRST116' } };
      }
      if (tabela === 'seller_commissions') {
        const linhas = mockEstado.comissoes.filter((c) => Object.entries(b.filtros).every(([k, v]) => c[k] === v));
        if (b.mudancas) linhas.forEach((c) => Object.assign(c, b.mudancas));
        return { data: linhas.map((c) => ({ ...c })), error: null };
      }
      if (tabela === 'operators') return { data: { name: 'Sal Aventura', email: 'op@exemplo.cv', currency: 'EUR', language: 'pt' }, error: null };
      return { data: null, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { actualizar, orcamentoEdicao, enviarVoucher } = require('../controllers/reservationsController');
const { verificarDisponibilidadeSlot, verificarDisponibilidade, verificarDisponibilidadeMesa, verificarLugarDia } = require('../helpers/bookingHelpers');
const { enviarEmail } = require('../helpers/emailHelper');
const { confirmacaoClienteEmail } = require('../helpers/emailTemplates');

const unidade = (id, meta, extra = {}) => ({
  id, name: `Servico ${id}`, base_price: 40, capacity: 10, description: JSON.stringify(meta),
  operator_id: 'op1', pricing_rules: [], operators: { operator_type: 'activity' }, ...extra,
});
const RESERVA = {
  id: 'r1', operator_id: 'op1', unit_id: 'tour', source: 'manual', status: 'confirmed',
  check_in: '2026-12-20', check_out: '2026-12-20', guests: 2, start_time: '09:00:00', duration_minutes: null,
  is_group_booking: false, total_price: 80, amount_paid: 0, payment_status: 'pending', voucher_id: null,
  driver_included: false, customer_name: 'Ana', customer_email: 'ana@exemplo.cv', notes: null,
};

function resposta() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}
async function chamar(fn, body = {}, id = 'r1') {
  const res = resposta();
  const next = jest.fn();
  await fn({ operator: { id: 'op1' }, params: { id }, body }, res, next);
  return {
    status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200,
    corpo: res.json.mock.calls[0]?.[0],
    erro: next.mock.calls[0]?.[0],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockEstado.actualizacoes = [];
  mockEstado.comissoes = [];
  mockEstado.reserva = { ...RESERVA };
  mockEstado.unidades = {
    tour: unidade('tour', { time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 4 }] }),
    livre: unidade('livre', {}),
    opcoes: unidade('opcoes', { options: [{ id: 'o1', name_pt: 'Pessoa', type: 'per_person', price: 50 }] }),
    q1: unidade('q1', {}, { base_price: 100, operators: { operator_type: 'hotel' } }),
    q2: unidade('q2', {}, { base_price: 150, operators: { operator_type: 'hotel' } }),
  };
  verificarDisponibilidadeSlot.mockResolvedValue(true);
  verificarDisponibilidade.mockResolvedValue(true);
  verificarDisponibilidadeMesa.mockResolvedValue(true);
  verificarLugarDia.mockResolvedValue(true);
});

describe('editar pessoas e data: lugares como na criacao', () => {
  it('mais pessoas num passeio com horarios verifica o horario (sem contar a propria reserva) e recalcula o preco', async () => {
    const { status, corpo } = await chamar(actualizar, { guests: 6 });
    expect(status).toBe(200);
    expect(verificarDisponibilidadeSlot).toHaveBeenCalledWith(expect.anything(), 'tour', '2026-12-20', '09:00', 6, 8, 'r1', false);
    expect(verificarDisponibilidade).not.toHaveBeenCalled();
    expect(mockEstado.reserva.guests).toBe(6);
    expect(mockEstado.reserva.total_price).toBe(240);
    expect(corpo.preco).toEqual({ anterior: 80, novo: 240, recalculado: true, motivo: null });
  });

  it('sem lugares no horario recusa (antes gravava e havia overbooking)', async () => {
    verificarDisponibilidadeSlot.mockResolvedValue(false);
    const { status, corpo } = await chamar(actualizar, { guests: 12 });
    expect(status).toBe(409);
    expect(corpo.code).toBe('UNAVAILABLE');
    expect(mockEstado.actualizacoes).toEqual([]);
  });

  it('reagendar um passeio com horarios usa a capacidade do horario, nao a regra de hotel (antes 409 com outra reserva no dia)', async () => {
    const { status } = await chamar(actualizar, { check_in: '2026-12-22' });
    expect(status).toBe(200);
    expect(verificarDisponibilidadeSlot).toHaveBeenCalledWith(expect.anything(), 'tour', '2026-12-22', '09:00', 2, 8, 'r1', false);
    expect(verificarDisponibilidade).not.toHaveBeenCalled();
    expect(mockEstado.reserva).toMatchObject({ check_in: '2026-12-22', check_out: '2026-12-22' });
  });

  /* Revisao: so a data de um passeio nao muda o preco (perdia criancas, ofertas e idioma) */
  it('reagendar um passeio mantem o preco', async () => {
    mockEstado.reserva.total_price = 130;
    const { corpo } = await chamar(actualizar, { check_in: '2026-12-22' });
    expect(mockEstado.reserva.total_price).toBe(130);
    expect(corpo.preco.recalculado).toBe(false);
    expect(mockEstado.actualizacoes[0]).not.toHaveProperty('total_price');
  });

  it('reserva antiga com hora fora dos horarios: muda pessoas sem exigir horario nem lugares do horario', async () => {
    mockEstado.reserva.start_time = '11:15:00';
    const { status } = await chamar(actualizar, { guests: 3, start_time: null });
    expect(status).toBe(200);
    expect(verificarDisponibilidadeSlot).not.toHaveBeenCalled();
    expect(mockEstado.reserva.guests).toBe(3);
  });

  it('reserva importada sem hora numa actividade com horarios: arrastar para outro dia funciona', async () => {
    mockEstado.reserva.start_time = null;
    const { status } = await chamar(actualizar, { check_in: '2026-12-23', unit_id: 'tour' });
    expect(status).toBe(200);
    expect(mockEstado.reserva.check_in).toBe('2026-12-23');
  });

  it('mudar de horario verifica o horario novo e grava a hora', async () => {
    await chamar(actualizar, { start_time: '14:00' });
    expect(verificarDisponibilidadeSlot).toHaveBeenCalledWith(expect.anything(), 'tour', '2026-12-20', '14:00', 2, 4, 'r1', false);
    expect(mockEstado.reserva.start_time).toBe('14:00');
  });

  it('horario que nao existe na actividade e recusado', async () => {
    const { status, corpo } = await chamar(actualizar, { start_time: '11:30' });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_TIME_SLOT');
  });

  it('passeio sem horarios usa a capacidade do dia, sem contar a propria reserva', async () => {
    mockEstado.reserva.unit_id = 'livre';
    await chamar(actualizar, { check_in: '2026-12-23' });
    expect(verificarLugarDia).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'livre' }), '2026-12-23', 2, false, 'r1');
    expect(verificarDisponibilidade).not.toHaveBeenCalled();
  });

  it('so notas ou contacto: nao verifica lugares nem mexe no preco', async () => {
    const { corpo } = await chamar(actualizar, { notes: 'Leva toalha', guests: 2, check_in: '2026-12-20', check_out: '2026-12-20', start_time: '09:00' });
    expect(verificarDisponibilidadeSlot).not.toHaveBeenCalled();
    expect(mockEstado.actualizacoes[0]).not.toHaveProperty('total_price');
    expect(mockEstado.reserva.notes).toBe('Leva toalha');
    expect(corpo.preco.recalculado).toBe(false);
  });

  it('pessoas invalidas sao recusadas', async () => {
    const { status, corpo } = await chamar(actualizar, { guests: 0 });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_GUESTS');
  });

  it('reserva cancelada pode mudar de data sem verificar lugares (nao ocupa nada)', async () => {
    mockEstado.reserva.status = 'cancelled';
    verificarDisponibilidadeSlot.mockResolvedValue(false);
    const { status } = await chamar(actualizar, { check_in: '2026-12-24' });
    expect(status).toBe(200);
    expect(verificarDisponibilidadeSlot).not.toHaveBeenCalled();
  });
});

describe('preco ao editar', () => {
  it.each([
    ['viator', { source: 'viator' }, 'source'],
    ['parceiro (mesmos valores)', { source: 'partner' }, 'source'],
    ['voucher', { voucher_id: 'v1' }, 'voucher'],
  ])('%s mantem o preco', async (_n, extra, motivo) => {
    Object.assign(mockEstado.reserva, extra);
    const corpo = extra.source === 'partner' ? { guests: 2 } : { guests: 4 };
    const r = await chamar(actualizar, corpo);
    expect(r.status).toBe(200);
    expect(mockEstado.reserva.total_price).toBe(80);
    expect(r.corpo.preco.recalculado).toBe(false);
    if (motivo) expect(r.corpo.preco.motivo).toBe(motivo);
  });

  it('reserva terminada mantem o preco (o gasto do cliente ja foi contado)', async () => {
    mockEstado.reserva.status = 'checked_out';
    const { corpo } = await chamar(actualizar, { guests: 4 });
    expect(mockEstado.reserva.total_price).toBe(80);
    expect(mockEstado.reserva.guests).toBe(4);
    expect(corpo.preco).toMatchObject({ recalculado: false, motivo: 'status' });
  });

  it('actividade com opcoes mantem o preco (a opcao escolhida nao fica guardada)', async () => {
    mockEstado.reserva.unit_id = 'opcoes';
    const { corpo } = await chamar(actualizar, { guests: 5 });
    expect(mockEstado.reserva.total_price).toBe(80);
    expect(corpo.preco).toMatchObject({ recalculado: false, motivo: 'options' });
  });

  it('reserva da pagina publica mantem o preco (criancas, ofertas e idioma nao ficam guardados)', async () => {
    mockEstado.reserva.source = 'public';
    const { corpo } = await chamar(actualizar, { guests: 4 });
    expect(mockEstado.reserva.total_price).toBe(80);
    expect(corpo.preco).toMatchObject({ recalculado: false, motivo: 'public' });
  });

  it('grupo privado sem escalao para o novo numero de pessoas mantem o preco (antes ficava a 0)', async () => {
    mockEstado.unidades.tour = unidade('tour', { time_slots: [{ time: '09:00', capacity: 8 }], price_tiers: [{ pax_min: 1, pax_max: 4, price: 300 }] });
    Object.assign(mockEstado.reserva, { is_group_booking: true, total_price: 300 });
    const { corpo } = await chamar(actualizar, { guests: 6 });
    expect(mockEstado.reserva.total_price).toBe(300);
    expect(corpo.preco).toMatchObject({ recalculado: false, motivo: 'no_price' });
  });

  it('ja paga: subir o preco passa o pagamento a parcial', async () => {
    Object.assign(mockEstado.reserva, { amount_paid: 80, payment_status: 'paid' });
    await chamar(actualizar, { guests: 3 });
    expect(mockEstado.reserva).toMatchObject({ total_price: 120, payment_status: 'partial' });
  });

  it('paga sem valor registado: conta como paga pelo preco antigo e passa a parcial quando o preco sobe', async () => {
    Object.assign(mockEstado.reserva, { payment_status: 'paid', amount_paid: null });
    await chamar(actualizar, { guests: 4 });
    expect(mockEstado.reserva).toMatchObject({ total_price: 160, amount_paid: 80, payment_status: 'partial' });
  });
  it('paga sem valor registado: se o preco desce continua paga, com o valor antigo', async () => {
    Object.assign(mockEstado.reserva, { payment_status: 'paid', amount_paid: 0 });
    await chamar(actualizar, { guests: 1 });
    expect(mockEstado.reserva).toMatchObject({ total_price: 40, amount_paid: 80, payment_status: 'paid' });
  });
  it('por pagar e sem valor: nao inventa pagamento', async () => {
    await chamar(actualizar, { guests: 4 });
    expect(mockEstado.reserva).toMatchObject({ amount_paid: 0, payment_status: 'pending' });
  });
  it('a comissao do vendedor por pagar acompanha o preco novo', async () => {
    mockEstado.comissoes = [{ id: 'c1', operator_id: 'op1', reservation_id: 'r1', status: 'pending', percentage: 10, amount: 8 }];
    await chamar(actualizar, { guests: 4 });
    expect(mockEstado.comissoes[0].amount).toBe(16);
  });
  it('comissao ja paga, ou de outra reserva, nao muda', async () => {
    mockEstado.comissoes = [
      { id: 'c1', operator_id: 'op1', reservation_id: 'r1', status: 'paid', percentage: 10, amount: 8 },
      { id: 'c2', operator_id: 'op1', reservation_id: 'r2', status: 'pending', percentage: 10, amount: 8 },
    ];
    await chamar(actualizar, { guests: 4 });
    expect(mockEstado.comissoes.map((c) => c.amount)).toEqual([8, 8]);
  });
  it('a pre-visualizacao nao mexe na comissao', async () => {
    mockEstado.comissoes = [{ id: 'c1', operator_id: 'op1', reservation_id: 'r1', status: 'pending', percentage: 10, amount: 8 }];
    await chamar(orcamentoEdicao, { guests: 4 });
    expect(mockEstado.comissoes[0].amount).toBe(8);
  });
  it('parcial que passa a cobrir o total fica pago', async () => {
    Object.assign(mockEstado.reserva, { amount_paid: 40, payment_status: 'partial' });
    await chamar(actualizar, { guests: 1 });
    expect(mockEstado.reserva).toMatchObject({ total_price: 40, payment_status: 'paid' });
  });

  it('pre-visualizacao do preco nao grava nada', async () => {
    const { status, corpo } = await chamar(orcamentoEdicao, { guests: 5 });
    expect(status).toBe(200);
    expect(corpo.data).toEqual({ anterior: 80, novo: 200, recalculado: true, motivo: null });
    expect(mockEstado.actualizacoes).toEqual([]);
  });

  it('pre-visualizacao sem lugares diz que nao ha vagas', async () => {
    verificarDisponibilidadeSlot.mockResolvedValue(false);
    const { status, corpo } = await chamar(orcamentoEdicao, { guests: 20 });
    expect(status).toBe(409);
    expect(corpo.code).toBe('UNAVAILABLE');
  });
});

describe('arrastar no Calendario: mudar de unidade', () => {
  beforeEach(() => {
    Object.assign(mockEstado.reserva, { unit_id: 'q1', check_in: '2026-12-20', check_out: '2026-12-23', start_time: null, total_price: 300 });
  });

  it('muda de quarto: verifica o quarto novo e recalcula as noites com o preco dele', async () => {
    const { status, corpo } = await chamar(actualizar, { unit_id: 'q2', check_in: '2026-12-21', check_out: '2026-12-24' });
    expect(status).toBe(200);
    expect(verificarDisponibilidade).toHaveBeenCalledWith(expect.anything(), 'q2', '2026-12-21', '2026-12-24', 'r1', { comHolds: true });
    expect(mockEstado.reserva).toMatchObject({ unit_id: 'q2', check_in: '2026-12-21', check_out: '2026-12-24', total_price: 450 });
    expect(corpo.preco.novo).toBe(450);
  });

  it('so mudar as pessoas num quarto nao volta a verificar as noites', async () => {
    verificarDisponibilidade.mockResolvedValue(false);
    const { status } = await chamar(actualizar, { guests: 3 });
    expect(status).toBe(200);
    expect(verificarDisponibilidade).not.toHaveBeenCalled();
    expect(mockEstado.reserva.guests).toBe(3);
  });

  it('mudar as datas do quarto recalcula as noites', async () => {
    const { corpo } = await chamar(actualizar, { check_in: '2026-12-20', check_out: '2026-12-22' });
    expect(mockEstado.reserva.total_price).toBe(200);
    expect(corpo.preco).toMatchObject({ anterior: 300, novo: 200, recalculado: true });
  });

  it('so com check_in mantem o numero de noites', async () => {
    await chamar(actualizar, { check_in: '2026-12-25' });
    expect(mockEstado.reserva).toMatchObject({ check_in: '2026-12-25', check_out: '2026-12-28' });
  });

  it('unidade de outro operador e recusada', async () => {
    mockEstado.unidades.alheia = unidade('alheia', {}, { operator_id: 'op2' });
    const { status } = await chamar(actualizar, { unit_id: 'alheia' });
    expect(status).toBe(404);
    expect(mockEstado.actualizacoes).toEqual([]);
  });

  it('quarto ocupado: 409 e nada muda', async () => {
    verificarDisponibilidade.mockResolvedValue(false);
    const { status } = await chamar(actualizar, { unit_id: 'q2' });
    expect(status).toBe(409);
    expect(mockEstado.reserva.unit_id).toBe('q1');
  });
});

describe('restaurante', () => {
  it('mudar a hora verifica a mesa sem contar a propria reserva', async () => {
    mockEstado.unidades.mesa = unidade('mesa', {}, { base_price: 0, operators: { operator_type: 'restaurant' } });
    Object.assign(mockEstado.reserva, { unit_id: 'mesa', start_time: '19:00:00', duration_minutes: 90, total_price: 0 });
    await chamar(actualizar, { start_time: '20:30' });
    expect(verificarDisponibilidadeMesa).toHaveBeenCalledWith(expect.anything(), 'mesa', '2026-12-20', '20:30', 90, 'r1');
    expect(mockEstado.reserva.start_time).toBe('20:30');
    expect(mockEstado.reserva.total_price).toBe(0);
  });
});

describe('enviar voucher', () => {
  it('reenvia a confirmacao ao cliente (antes a rota nao existia)', async () => {
    const { status } = await chamar(enviarVoucher);
    expect(status).toBe(200);
    expect(confirmacaoClienteEmail).toHaveBeenCalledWith(expect.objectContaining({ customerName: 'Ana', tourName: 'Servico tour', checkIn: '2026-12-20', guests: 2, total: 80, status: 'confirmed' }));
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ana@exemplo.cv', subject: 'Reserva' }));
  });

  it('reserva cancelada nao recebe voucher', async () => {
    mockEstado.reserva.status = 'cancelled';
    const { status, corpo } = await chamar(enviarVoucher);
    expect(status).toBe(409);
    expect(corpo.code).toBe('VOUCHER_NOT_AVAILABLE');
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('sem email do cliente diz porque', async () => {
    mockEstado.reserva.customer_email = '';
    const { status, corpo } = await chamar(enviarVoucher);
    expect(status).toBe(400);
    expect(corpo.code).toBe('NO_CUSTOMER_EMAIL');
  });

  it('falha no envio devolve erro (antes o ecra nao dizia nada)', async () => {
    enviarEmail.mockRejectedValueOnce(new Error('smtp'));
    const { status, corpo } = await chamar(enviarVoucher);
    expect(status).toBe(502);
    expect(corpo.code).toBe('EMAIL_FAILED');
  });

  it('reserva de outro operador: 404', async () => {
    mockEstado.reserva.operator_id = 'op2';
    const { status } = await chamar(enviarVoucher);
    expect(status).toBe(404);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('so o operador envia vouchers (staff nao)', async () => {
    const res = resposta();
    await enviarVoucher({ staff: { id: 's1', operator_id: 'op1' }, params: { id: 'r1' }, body: {} }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(403);
    expect(enviarEmail).not.toHaveBeenCalled();
  });
});
