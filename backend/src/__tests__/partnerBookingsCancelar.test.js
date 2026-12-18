/* Cancelamentos das reservas entre parceiros: o vendedor remove o servico, o vendedor cancela a sua
   reserva (antes ou depois do prazo) e o prestador cancela a reserva de parceiro. */
const estado = { tabelas: {}, inseridos: [], actualizados: [], rpcs: [], rpcFalha: null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    let linhas = (estado.tabelas[tabela] || []).slice();
    let patch = null;
    const b = {};
    b.select = jest.fn(() => b);
    b.order = jest.fn(() => b);
    b.limit = jest.fn((n) => { linhas = linhas.slice(0, n); return b; });
    b.eq = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] === v); return b; });
    b.in = jest.fn((c, vs) => { linhas = linhas.filter((r) => vs.includes(r[c])); return b; });
    b.insert = jest.fn((row) => { estado.inseridos.push({ tabela, row }); linhas = []; return b; });
    b.update = jest.fn((row) => { patch = row; return b; });
    const resolver = () => {
      if (patch) {
        linhas.forEach((r) => { Object.assign(r, patch); estado.actualizados.push({ tabela, id: r.id, patch }); });
        patch = null;
      }
      return linhas;
    };
    b.maybeSingle = jest.fn(() => Promise.resolve({ data: resolver()[0] || null, error: null }));
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve({ data: resolver(), error: null }).then(ok, ko);
    return b;
  }
  /* Simula a funcao cancelar_reserva_parceiro da migracao 079 */
  function rpc(nome, params) {
    estado.rpcs.push({ nome, params });
    if (estado.rpcFalha) return Promise.resolve({ data: null, error: { message: estado.rpcFalha } });
    const pb = (estado.tabelas.partner_bookings || []).find((l) => l.id === params.p_id);
    if (!pb || pb.status !== 'active') {
      return Promise.resolve({ data: null, error: { message: 'PARTNER_BOOKING_NOT_ACTIVE' } });
    }
    pb.status = params.p_novo_estado;
    if (params.p_cancelar_prestador) {
      const r = estado.tabelas.reservations.find((x) => x.id === pb.provider_reservation_id);
      if (r && ['pending', 'confirmed', 'checked_in'].includes(r.status)) r.status = 'cancelled';
    }
    return Promise.resolve({ data: null, error: null });
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)), rpc: jest.fn(rpc) } };
});

jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn(() => Promise.resolve()) }));

const { cancelar } = require('../controllers/partnerBookingsController');
const { mudarStatus } = require('../controllers/reservationsController');
const { enviarEmail } = require('../helpers/emailHelper');
const { dispararSyncImediato } = require('../helpers/otaSyncHelper');

const VENDEDOR = { id: 'op1', name: 'Logan', email: 'logan@exemplo.cv' };
const PRESTADOR = { id: 'op2', name: 'Sal Buggy', email: 'buggy@exemplo.cv' };
const LIGACAO = {
  id: 'pb1', seller_operator_id: 'op1', provider_operator_id: 'op2',
  seller_reservation_id: 'r1', provider_reservation_id: 'r2', unit_name: 'Buggy',
  service_date: '2026-12-20', start_time: '09:00:00', guests: 4, partner_price: 120, sale_price: 180,
  currency: 'EUR', cancel_deadline: '2026-12-19T10:00:00.000Z', status: 'active',
};

const AGORA = new Date('2026-12-03T12:00:00Z');
const DEPOIS_DO_PRAZO = new Date('2026-12-19T10:00:00Z');

const TEXTO_CANCELADO = 'Logan cancelou Buggy de 20/12 às 09:00 (4 pessoas)';
const ASSUNTO_CANCELADO = 'Reserva de parceiro cancelada: Buggy, 20/12';
const TEXTO_TARDE = 'O cliente de Logan cancelou a reserva de Buggy de 20/12 às 09:00. A reserva mantém-se; pode cancelá-la do seu lado se quiser libertar a vaga.';
const ASSUNTO_TARDE = 'Cliente de parceiro cancelou: Buggy, 20/12';
const TEXTO_PRESTADOR = 'Sal Buggy cancelou Buggy de 20/12 às 09:00 (4 pessoas). O serviço saiu do total da reserva; o reembolso ao cliente fica consigo.';

function resposta() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
}

async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn({ operator: VENDEDOR, params: {}, query: {}, body: {}, ...req }, res, next);
  await esvaziar();
  return { res, next };
}

/* Os avisos nao sao esperados antes da resposta: deixa correr o que ficou pendente */
function esvaziar() {
  return new Promise((r) => setImmediate(r));
}

const remover = (id = 'pb1') => chamar(cancelar, { params: { id } });
const cancelarReserva = (operator, id) => chamar(mudarStatus, { operator, params: { id }, body: { status: 'cancelled' } });
const notificacoes = () => estado.inseridos.filter((i) => i.tabela === 'notifications').map((i) => i.row);
const reserva = (id) => estado.tabelas.reservations.find((r) => r.id === id);
const rpcCancelar = (p_novo_estado, p_cancelar_prestador, p_ajustar_total) => ({
  nome: 'cancelar_reserva_parceiro',
  params: { p_id: 'pb1', p_novo_estado, p_cancelar_prestador, p_ajustar_total },
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: AGORA, doNotFake: ['setImmediate'] });
  jest.spyOn(console, 'error').mockImplementation(() => {});
  estado.inseridos = [];
  estado.actualizados = [];
  estado.rpcs = [];
  estado.rpcFalha = null;
  estado.tabelas = {
    operators: [{ ...VENDEDOR }, { ...PRESTADOR }],
    reservations: [
      { id: 'r1', operator_id: 'op1', status: 'confirmed', source: 'direct', customer_id: null, total_price: 400 },
      { id: 'r2', operator_id: 'op2', status: 'confirmed', source: 'partner', customer_id: null, total_price: 120 },
    ],
    partner_bookings: [{ ...LIGACAO }],
    notifications: [],
    job_assignments: [
      { id: 'jV', operator_id: 'op1', reservation_id: 'r1', status: 'pending' },
      { id: 'jP', operator_id: 'op2', reservation_id: 'r2', status: 'confirmed' },
    ],
  };
});
afterEach(() => {
  jest.useRealTimers();
  console.error.mockRestore();
});

describe('POST /partner-bookings/:id/cancel (vendedor remove o servico)', () => {
  it('remover servico antes do prazo cancela os dois e ajusta total', async () => {
    const { res, next } = await remover();
    expect(next).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ data: { id: 'pb1', status: 'cancelled_by_seller' } });

    expect(estado.rpcs).toEqual([rpcCancelar('cancelled_by_seller', true, true)]);
    expect(dispararSyncImediato).toHaveBeenCalledWith('op2');
    // a reserva do vendedor continua activa
    expect(reserva('r1').status).toBe('confirmed');

    expect(notificacoes()).toEqual([{
      operator_id: 'op2', notification_type: 'partner_booking_cancelled', content: TEXTO_CANCELADO, link: '/reservas',
    }]);
    expect(enviarEmail).toHaveBeenCalledTimes(1);
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'buggy@exemplo.cv', subject: ASSUNTO_CANCELADO }));
  });

  it('remover servico depois do prazo da 409 PARTNER_CANCEL_DEADLINE', async () => {
    jest.setSystemTime(DEPOIS_DO_PRAZO);
    const { res } = await remover();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: 'O prazo de cancelamento deste serviço já passou. Fale com o parceiro.', code: 'PARTNER_CANCEL_DEADLINE',
    });
    expect(estado.rpcs).toHaveLength(0);
    expect(notificacoes()).toHaveLength(0);
    expect(dispararSyncImediato).not.toHaveBeenCalled();
  });

  it('remover servico ja cancelado da 409', async () => {
    estado.tabelas.partner_bookings[0].status = 'cancelled_by_provider';
    const { res } = await remover();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Este serviço de parceiro já foi cancelado', code: 'PARTNER_BOOKING_NOT_ACTIVE' });
    expect(estado.rpcs).toHaveLength(0);
    expect(notificacoes()).toHaveLength(0);
  });

  it('remover servico cancelado entretanto (rpc recusa) da 409', async () => {
    estado.rpcFalha = 'PARTNER_BOOKING_NOT_ACTIVE';
    const { res } = await remover();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_BOOKING_NOT_ACTIVE' }));
    expect(notificacoes()).toHaveLength(0);
  });

  it('so o vendedor da ligacao a pode remover (404 para os outros)', async () => {
    const prestador = await chamar(cancelar, { operator: PRESTADOR, params: { id: 'pb1' } });
    expect(prestador.res.status).toHaveBeenCalledWith(404);
    const inexistente = await remover('pb9');
    expect(inexistente.res.status).toHaveBeenCalledWith(404);
    expect(estado.rpcs).toHaveLength(0);
  });
});

describe('atribuicoes (guias) das reservas que caem', () => {
  const estadoAtrib = () => Object.fromEntries(estado.tabelas.job_assignments.map((j) => [j.id, j.status]));
  it('remover o servico cancela as atribuicoes da reserva do prestador', async () => {
    await remover();
    expect(estadoAtrib()).toEqual({ jV: 'pending', jP: 'cancelled' });
  });
  it('o vendedor cancela antes do prazo: caem as dele e as do prestador', async () => {
    await cancelarReserva(VENDEDOR, 'r1');
    expect(estadoAtrib()).toEqual({ jV: 'cancelled', jP: 'cancelled' });
  });
  it('depois do prazo a reserva do prestador mantem-se e as atribuicoes dele tambem', async () => {
    jest.setSystemTime(DEPOIS_DO_PRAZO);
    await cancelarReserva(VENDEDOR, 'r1');
    expect(estadoAtrib()).toEqual({ jV: 'cancelled', jP: 'confirmed' });
  });
  it('o prestador cancela: caem as atribuicoes dele', async () => {
    await cancelarReserva(PRESTADOR, 'r2');
    expect(estadoAtrib()).toEqual({ jV: 'pending', jP: 'cancelled' });
  });
});

describe('vendedor cancela a sua reserva', () => {
  it('cancelar reserva do vendedor antes do prazo cancela a do prestador sem ajustar total', async () => {
    const { res, next } = await cancelarReserva(VENDEDOR, 'r1');
    expect(next).not.toHaveBeenCalled();
    expect(estado.rpcs).toEqual([rpcCancelar('cancelled_by_seller', true, false)]);
    expect(reserva('r1').status).toBe('cancelled');
    expect(reserva('r2').status).toBe('cancelled');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ id: 'r1', status: 'cancelled' }) }));
    expect(dispararSyncImediato).toHaveBeenCalledWith('op2');

    expect(notificacoes()).toEqual([{
      operator_id: 'op2', notification_type: 'partner_booking_cancelled', content: TEXTO_CANCELADO, link: '/reservas',
    }]);
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'buggy@exemplo.cv', subject: ASSUNTO_CANCELADO }));
  });

  it('cancelar reserva do vendedor depois do prazo mantem a do prestador', async () => {
    jest.setSystemTime(DEPOIS_DO_PRAZO);
    const { next } = await cancelarReserva(VENDEDOR, 'r1');
    expect(next).not.toHaveBeenCalled();
    expect(estado.rpcs).toHaveLength(0);
    expect(reserva('r1').status).toBe('cancelled');
    expect(reserva('r2').status).toBe('confirmed');
    expect(estado.tabelas.partner_bookings[0].status).toBe('active');

    expect(notificacoes()).toEqual([{
      operator_id: 'op2', notification_type: 'partner_booking_late_cancel', content: TEXTO_TARDE, link: '/reservas',
    }]);
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'buggy@exemplo.cv', subject: ASSUNTO_TARDE }));
  });

  it('se a rpc falha devolve o erro e nao cancela a reserva do vendedor', async () => {
    estado.rpcFalha = 'connection reset';
    const { res, next } = await cancelarReserva(VENDEDOR, 'r1');
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.json).not.toHaveBeenCalled();
    expect(reserva('r1').status).toBe('confirmed');
    expect(estado.actualizados.filter((a) => a.tabela === 'reservations')).toHaveLength(0);
    expect(notificacoes()).toHaveLength(0);
  });

  it('ligacoes ja canceladas nao sao tocadas', async () => {
    estado.tabelas.partner_bookings[0].status = 'cancelled_by_seller';
    await cancelarReserva(VENDEDOR, 'r1');
    expect(estado.rpcs).toHaveLength(0);
    expect(notificacoes()).toHaveLength(0);
    expect(reserva('r1').status).toBe('cancelled');
  });
});

describe('prestador cancela a reserva de parceiro', () => {
  it('prestador cancela reserva de parceiro', async () => {
    const { res, next } = await cancelarReserva(PRESTADOR, 'r2');
    expect(next).not.toHaveBeenCalled();
    expect(estado.rpcs).toEqual([rpcCancelar('cancelled_by_provider', true, true)]);
    // a rpc ja cancelou: a reserva e relida, nao actualizada outra vez
    expect(estado.actualizados.filter((a) => a.tabela === 'reservations')).toHaveLength(0);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ id: 'r2', status: 'cancelled' }) }));
    expect(dispararSyncImediato).toHaveBeenCalledWith('op2');

    expect(notificacoes()).toEqual([{
      operator_id: 'op1', notification_type: 'partner_booking_provider_cancelled', content: TEXTO_PRESTADOR, link: '/reservas',
    }]);
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'logan@exemplo.cv', subject: ASSUNTO_CANCELADO }));
  });

  it('nao ajusta o total quando a reserva do vendedor ja terminou ou foi cancelada', async () => {
    for (const fim of ['cancelled', 'no_show', 'checked_out']) {
      estado.tabelas.partner_bookings[0].status = 'active';
      estado.tabelas.reservations[0].status = fim;
      estado.tabelas.reservations[1].status = 'confirmed';
      estado.rpcs = [];
      await cancelarReserva(PRESTADOR, 'r2');
      expect(estado.rpcs).toEqual([rpcCancelar('cancelled_by_provider', true, false)]);
    }
  });

  it('aviso ao vendedor sem ajuste do total diz que nao ha nada a pagar', async () => {
    estado.tabelas.reservations[0].status = 'cancelled';
    await cancelarReserva(PRESTADOR, 'r2');
    expect(estado.rpcs).toEqual([rpcCancelar('cancelled_by_provider', true, false)]);
    const [aviso] = notificacoes();
    expect(aviso.content).toBe('Sal Buggy cancelou Buggy de 20/12 às 09:00 (4 pessoas). A reserva do cliente já não estava activa; nada a pagar por este serviço.');
    expect(aviso.content).not.toContain('saiu do total');
    const [email] = enviarEmail.mock.calls[0];
    expect(email.text).toContain('nada a pagar por este serviço');
  });

  it('aviso ao vendedor na lingua dele', async () => {
    estado.tabelas.operators[0].language = 'de';
    estado.tabelas.reservations[0].status = 'cancelled';
    await cancelarReserva(PRESTADOR, 'r2');
    const [aviso] = notificacoes();
    expect(aviso.content).toBe('Sal Buggy hat Buggy am 20/12 um 09:00 storniert (4 Personen). Die Buchung des Kunden war nicht mehr aktiv; für diese Leistung ist nichts zu zahlen.');
    expect(enviarEmail.mock.calls[0][0].text).toContain('nada a pagar por este serviço');
  });

  it('sem ligacao activa segue a actualizacao normal', async () => {
    estado.tabelas.partner_bookings[0].status = 'cancelled_by_seller';
    const { res } = await cancelarReserva(PRESTADOR, 'r2');
    expect(estado.rpcs).toHaveLength(0);
    expect(estado.actualizados.filter((a) => a.tabela === 'reservations')).toHaveLength(1);
    expect(reserva('r2').status).toBe('cancelled');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ id: 'r2' }) }));
    expect(notificacoes()).toHaveLength(0);
  });
});
