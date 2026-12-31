/* Verificacao do sistema (2026-12-17): Automacoes e Marketing. */
const estado = { consultas: [], responder: () => null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const q = { tabela, op: 'select', linha: null, filtros: [], sel: '', opcoes: null };
    const regista = (m) => (...a) => { q.filtros.push([m, ...a]); return q; };
    ['eq', 'neq', 'in', 'not', 'is', 'gte', 'lte', 'order', 'limit', 'or', 'range'].forEach((m) => { q[m] = regista(m); });
    q.select = jest.fn((s, o) => { if (q.op === 'select') { q.sel = s; q.opcoes = o || null; } return q; });
    q.update = jest.fn((l) => { q.op = 'update'; q.linha = l; return q; });
    q.insert = jest.fn((l) => { q.op = 'insert'; q.linha = l; return q; });
    q.delete = jest.fn(() => { q.op = 'delete'; return q; });
    const resolver = () => { estado.consultas.push(q); return Promise.resolve(estado.responder(q) || { data: null, error: null }); };
    q.single = jest.fn(resolver);
    q.maybeSingle = jest.fn(resolver);
    q.then = (ok, ko) => resolver().then(ok, ko);
    return q;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});
jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('../services/pedidoAvaliacaoService', () => ({ enviarPedidosAutomaticos: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(), montarMensagem: jest.requireActual('../helpers/emailHelper').montarMensagem }));
jest.mock('@sendgrid/mail', () => ({ setApiKey: jest.fn(), send: jest.fn() }));
jest.mock('../messaging/service', () => ({ enfileirarAutomacao: jest.fn() }));
jest.mock('../helpers/lugarRetido', () => ({ expirarReservasNaoPagas: jest.fn() }));
jest.mock('../utils/urls', () => ({ frontendBase: () => 'https://app.saldesk.cv' }));
jest.mock('../middleware/auth', () => (req, res, next) => next());
jest.mock('../middleware/requireOperator', () => (req, res, next) => next());
jest.mock('../middleware/requirePlanActive', () => (req, res, next) => next());

const { enviarEmail, montarMensagem } = require('../helpers/emailHelper');
const { enfileirarAutomacao } = require('../messaging/service');
const { processarAutomacoes } = require('../services/cronService');
const { nomeDoGuia } = require('../messaging/context');
const autos = require('../controllers/automationsController');
const marketing = require('../routes/marketing');

const de = (tabela, op) => estado.consultas.filter((q) => q.tabela === tabela && (!op || q.op === op));
const temFiltro = (q, ...args) => q.filtros.some((f) => args.every((a, i) => JSON.stringify(f[i]) === JSON.stringify(a)));
const criarRes = () => { const r = {}; r.status = jest.fn(() => r); r.json = jest.fn(() => r); r.redirect = jest.fn(() => r); return r; };
const OP = { id: 'op1', name: 'Logan Tours', email: 'logan@exemplo.cv', slug: 'logan', is_demo: false, plan_status: 'active', plan_paid_until: null, review_auto_request: true };
const auto = (over = {}) => ({ id: 'a1', operator_id: 'op1', trigger_type: 'days_before_checkin', trigger_days: 1, channel: 'email', subject: 'Lembrete {nome_tour}', message_pt: 'Ola {nome_cliente}', message_en: 'Hello {nome_cliente}', active: true, created_at: '2026-01-01T00:00:00Z', operators: OP, ...over });
const RESERVA = { id: 'r1', customer_id: 'c1', customer_name: 'Ana Silva', customer_email: 'ana@exemplo.cv', customer_phone: null, customer_country: null, check_in: '2026-03-10', check_out: '2026-03-10', start_time: null, total_price: 50, customers: null, units: { name: 'Volta a Ilha', description: null } };

function bd({ automacoes = [auto()], reservas = [RESERVA], logs = [], erroLogs = null } = {}) {
  estado.responder = (q) => {
    if (q.tabela === 'automations' && q.op === 'select') return { data: automacoes, error: null };
    if (q.tabela === 'reservations') return { data: reservas, error: null };
    if (q.tabela === 'automation_logs' && q.op === 'select') return erroLogs ? { data: null, error: erroLogs } : { data: logs, error: null };
    if (q.tabela === 'job_assignments') return { data: [], error: null };
    return { data: null, error: null };
  };
}

beforeEach(() => {
  estado.consultas = [];
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); console.error.mockRestore(); console.log.mockRestore(); });

describe('envio das automacoes (cron)', () => {
  it('usa_o_dia_de_cabo_verde_e_nao_o_de_utc', async () => {
    /* 23:30 em Cabo Verde do dia 9 = 00:30 UTC do dia 10: o D-1 e para tours do dia 10 */
    jest.useFakeTimers({ now: new Date('2026-03-10T00:30:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    bd();
    await processarAutomacoes();
    expect(temFiltro(de('reservations')[0], 'eq', 'check_in', '2026-03-10')).toBe(true);
  });

  it('nao_envia_por_operadores_demo_internos_ou_com_plano_parado', async () => {
    const antigo = process.env.WANDR_INTERNAL_OPERATOR_ID;
    process.env.WANDR_INTERNAL_OPERATOR_ID = 'interno';
    bd({ automacoes: [
      auto({ id: 'a1', operators: { ...OP, id: 'd', is_demo: true } }),
      auto({ id: 'a2', operators: { ...OP, id: 'interno' } }),
      auto({ id: 'a3', operators: { ...OP, id: 'p', plan_status: 'suspended' } }),
    ] });
    await processarAutomacoes();
    process.env.WANDR_INTERNAL_OPERATOR_ID = antigo;
    expect(de('reservations')).toHaveLength(0);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('so_reservas_directas_nunca_de_ota_nem_de_parceiro', async () => {
    bd();
    await processarAutomacoes();
    expect(temFiltro(de('reservations')[0], 'in', 'source', ['public', 'manual', 'admin', 'direct'])).toBe(true);
  });

  it('a_confirmacao_so_vai_para_tours_que_ainda_nao_aconteceram', async () => {
    jest.useFakeTimers({ now: new Date('2026-03-09T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    bd({ automacoes: [auto({ trigger_type: 'booking_confirmed', trigger_days: null })] });
    await processarAutomacoes();
    expect(temFiltro(de('reservations')[0], 'gte', 'check_in', '2026-03-09')).toBe(true);
  });

  it('depois_do_tour_conta_reservas_sem_check_out_marcado', async () => {
    bd({ automacoes: [auto({ trigger_type: 'days_after_checkout', trigger_days: 7 })] });
    await processarAutomacoes();
    expect(temFiltro(de('reservations')[0], 'in', 'status', ['confirmed', 'checked_in', 'checked_out'])).toBe(true);
  });

  it('o_antigo_pedido_de_avaliacao_d1_nao_envia_porque_ha_o_pedido_com_link', async () => {
    bd({ automacoes: [auto({ trigger_type: 'days_after_checkout', trigger_days: 1, channel: 'email' })] });
    await processarAutomacoes();
    expect(de('reservations')).toHaveLength(0);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('se_o_historico_nao_se_le_nao_envia_de_novo', async () => {
    bd({ erroLogs: { message: 'bd em baixo' } });
    await processarAutomacoes();
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('le_o_historico_so_das_reservas_encontradas_e_salta_as_ja_enviadas', async () => {
    bd({ reservas: [RESERVA, { ...RESERVA, id: 'r2' }], logs: [{ reservation_id: 'r1' }] });
    await processarAutomacoes();
    expect(temFiltro(de('automation_logs', 'select')[0], 'in', 'reservation_id', ['r1', 'r2'])).toBe(true);
    expect(enviarEmail).toHaveBeenCalledTimes(1);
  });

  it('o_email_sai_com_o_nome_do_operador_e_as_respostas_vao_para_ele', async () => {
    bd();
    await processarAutomacoes();
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ana@exemplo.cv', fromName: 'Logan Tours', replyTo: 'logan@exemplo.cv' }));
  });

  it('ponto_encontro_leva_a_recolha_da_reserva_ou_o_ponto_da_actividade', async () => {
    const units = { name: 'Volta a Ilha', description: JSON.stringify({ meeting_point: 'Pontao' }) };
    const recolha = { units, start_time: '09:00:00', pickup_name: 'Hotel X', pickup_time: '08:15:00' };
    // texto que os operadores ja tem guardado
    bd({
      automacoes: [auto({ message_pt: 'Ponto de encontro: {ponto_encontro}', message_en: 'Meeting point: {ponto_encontro}' })],
      reservas: [
        { ...RESERVA, ...recolha },
        { ...RESERVA, id: 'r2', units },
        { ...RESERVA, ...recolha, id: 'r3', start_time: '00:15:00', pickup_time: '23:45:00' },
        { ...RESERVA, ...recolha, id: 'r4', start_time: '00:15:00', pickup_time: '23:45:00', customer_country: 'GB' },
      ],
    });
    await processarAutomacoes();
    expect(enviarEmail.mock.calls.map(([m]) => m.text)).toEqual([
      'Ponto de encontro: Hotel X, 08:15',
      'Ponto de encontro: Pontao',
      'Ponto de encontro: Hotel X, 23:45 na véspera (09/03/2026)',
      'Meeting point: Hotel X, 23:45 the day before (09/03/2026)',
    ]);
    expect(de('reservations')[0].sel).toMatch(/pickup_name, pickup_time/);
  });

  it('o_link_de_reserva_aponta_para_a_pagina_do_operador', async () => {
    bd({ automacoes: [auto({ message_pt: 'Reserve em {link_reserva}' })] });
    await processarAutomacoes();
    expect(enviarEmail.mock.calls[0][0].text).toBe('Reserve em https://app.saldesk.cv/book/logan');
  });

  it('whatsapp_usa_o_telefone_da_ficha_do_cliente_se_a_reserva_nao_tiver', async () => {
    bd({ automacoes: [auto({ channel: 'whatsapp' })], reservas: [{ ...RESERVA, customers: { language: null, phone: '+2389911111' } }] });
    await processarAutomacoes();
    expect(enfileirarAutomacao).toHaveBeenCalledWith(expect.objectContaining({ to: '+2389911111' }));
  });

  it('o_cliente_estrangeiro_recebe_o_assunto_em_ingles', async () => {
    bd({ automacoes: [auto({ subject_en: 'Reminder {nome_tour}' })], reservas: [{ ...RESERVA, customer_country: 'GB' }] });
    await processarAutomacoes();
    expect(enviarEmail.mock.calls[0][0].subject).toBe('Reminder Volta a Ilha');
  });

  it('sem_assunto_em_ingles_usa_o_portugues', async () => {
    bd({ reservas: [{ ...RESERVA, customer_country: 'GB' }] });
    await processarAutomacoes();
    expect(enviarEmail.mock.calls[0][0].subject).toBe('Lembrete Volta a Ilha');
  });

  it('sem_lingua_na_ficha_usa_o_pais_da_reserva', async () => {
    bd({ reservas: [{ ...RESERVA, customer_country: 'GB' }] });
    await processarAutomacoes();
    expect(enviarEmail.mock.calls[0][0].text).toBe('Hello Ana Silva');
  });
});

describe('guia e email', () => {
  it('o_guia_da_mensagem_ignora_atribuicoes_canceladas', async () => {
    estado.responder = () => ({ data: [], error: null });
    await nomeDoGuia('r1');
    expect(temFiltro(de('job_assignments')[0], 'neq', 'status', 'cancelled')).toBe(true);
  });

  it('o_texto_do_email_nao_se_transforma_em_html', () => {
    const m = montarMensagem({ to: 'a@b.cv', subject: 's', text: 'Ola <b>Ana</b> & co\nlinha' });
    expect(m.html).toContain('Ola &lt;b&gt;Ana&lt;/b&gt; &amp; co<br>linha');
  });
});

describe('automacoes no painel', () => {
  const req = (over = {}) => ({ operator: { id: 'op1' }, params: {}, body: {}, ...over });
  const BASE = { name: 'Lembrete', trigger_type: 'days_before_checkin', trigger_days: 3, channel: 'email', subject: 'Assunto', message_pt: 'Ola', message_en: 'Hello' };

  it.each([
    [{ channel: 'sms' }, 'INVALID_CHANNEL'],
    [{ trigger_days: 0 }, 'INVALID_DAYS'],
    [{ trigger_days: -2 }, 'INVALID_DAYS'],
    [{ trigger_days: 1.5 }, 'INVALID_DAYS'],
    [{ message_pt: 'x'.repeat(5001) }, 'TOO_LONG'],
    [{ subject: 'x'.repeat(201) }, 'TOO_LONG'],
    [{ message_en: 42 }, 'INVALID_VALUE'],
  ])('criar_valida_%j', async (over, code) => {
    estado.responder = () => ({ data: [], error: null });
    const res = criarRes();
    await autos.criar(req({ body: { ...BASE, ...over } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code }));
    expect(de('automations', 'insert')).toHaveLength(0);
  });

  it('criar_e_actualizar_gravam_o_assunto_em_ingles', async () => {
    estado.responder = (q) => (q.op === 'select' ? { data: [], error: null } : { data: { id: 'a1' }, error: null });
    await autos.criar(req({ body: { ...BASE, subject_en: '  Subject  ' } }), criarRes(), jest.fn());
    expect(de('automations', 'insert')[0].linha.subject_en).toBe('Subject');
    estado.consultas = [];
    estado.responder = (q) => (q.op === 'select' ? { data: { id: 'a1', trigger_type: 'days_before_checkin', channel: 'email', subject: 'Assunto' }, error: null } : { data: { id: 'a1' }, error: null });
    await autos.actualizar(req({ params: { id: 'a1' }, body: { subject_en: 'Other' } }), criarRes(), jest.fn());
    expect(de('automations', 'update')[0].linha.subject_en).toBe('Other');
    const res = criarRes();
    await autos.actualizar(req({ params: { id: 'a1' }, body: { subject_en: 'x'.repeat(201) } }), res, jest.fn());
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'TOO_LONG' }));
  });

  it('criar_a_mesma_automacao_duas_vezes_da_409', async () => {
    estado.responder = (q) => (q.op === 'select' ? { data: [{ id: 'a1' }], error: null } : null);
    const res = criarRes();
    await autos.criar(req({ body: BASE }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'AUTOMATION_EXISTS' }));
    expect(de('automations', 'insert')).toHaveLength(0);
  });

  it('actualizar_valida_o_canal_e_os_dias', async () => {
    estado.responder = (q) => (q.op === 'select' ? { data: { id: 'a1', trigger_type: 'days_before_checkin' }, error: null } : null);
    const res = criarRes();
    await autos.actualizar(req({ params: { id: 'a1' }, body: { channel: 'fax' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    const res2 = criarRes();
    await autos.actualizar(req({ params: { id: 'a1' }, body: { trigger_days: null } }), res2, jest.fn());
    expect(res2.status).toHaveBeenCalledWith(400);
    expect(de('automations', 'update')).toHaveLength(0);
  });

  it('actualizar_uma_falha_da_bd_nao_passa_por_nao_encontrada', async () => {
    estado.responder = (q) => (q.op === 'select' ? { data: { id: 'a1', trigger_type: 'booking_confirmed' }, error: null } : { data: null, error: { message: 'x' } });
    const res = criarRes();
    const next = jest.fn();
    await autos.actualizar(req({ params: { id: 'a1' }, body: { active: false } }), res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalledWith(404);
  });

  it('historico_de_uma_automacao_de_outro_operador_da_404', async () => {
    estado.responder = (q) => (q.tabela === 'automations' ? { data: null, error: null } : { data: [{ id: 'l1' }], error: null });
    const res = criarRes();
    await autos.getLogs(req({ params: { id: 'a9' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(404);
    expect(de('automation_logs')).toHaveLength(0);
  });

  it('historico_geral_traz_so_as_do_operador_com_nome_da_automacao_e_do_cliente', async () => {
    estado.responder = () => ({ data: [{ id: 'l1', sent_at: '2026-03-01T10:00:00Z', channel: 'email', status: 'sent', error_message: null, automations: { name: 'Lembrete 7 dias' }, reservations: { customer_name: 'Ana Silva' } }], error: null });
    const res = criarRes();
    await autos.listarLogs(req(), res, jest.fn());
    const q = de('automation_logs')[0];
    expect(temFiltro(q, 'eq', 'automations.operator_id', 'op1')).toBe(true);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: [{ id: 'l1', sent_at: '2026-03-01T10:00:00Z', channel: 'email', status: 'sent', error_message: null, automation_name: 'Lembrete 7 dias', customer_name: 'Ana Silva' }] }));
  });
});

describe('marketing', () => {
  const rota = (metodo, caminho) => marketing.stack.find((l) => l.route?.path === caminho && l.route.methods[metodo])?.route.stack.at(-1).handle;
  const req = (query = {}) => ({ operator: { id: 'op1', slug: 'mar-azul', name: 'Mar Azul' }, query, body: {} });

  it('o_qr_de_uma_mesa_aponta_para_a_mesa', async () => {
    estado.responder = () => ({ data: { id: 'm1', unit_type: 'Esplanada', operator_id: 'op1' }, error: null });
    const res = criarRes();
    await rota('get', '/qrcode')(req({ unitId: 'm1' }), res, jest.fn());
    expect(decodeURIComponent(res.redirect.mock.calls[0][0])).toContain('https://app.saldesk.cv/book/mar-azul/mesa/m1?ref=qr');
  });

  it('o_qr_respeita_tamanho_cor_e_formato_e_ignora_valores_estranhos', async () => {
    const res = criarRes();
    await rota('get', '/qrcode')(req({ size: '500', color: '0D5470', format: 'svg' }), res, jest.fn());
    const url = res.redirect.mock.calls[0][0];
    expect(url).toContain('size=500x500');
    expect(url).toContain('color=0D5470');
    expect(url).toContain('format=svg');
    const res2 = criarRes();
    await rota('get', '/qrcode')(req({ size: '99999', color: 'red"><', format: 'exe' }), res2, jest.fn());
    const url2 = res2.redirect.mock.calls[0][0];
    expect(url2).toContain('size=1000x1000');
    expect(url2).toContain('color=000000');
    expect(url2).toContain('format=png');
  });

  it('estatisticas_contam_sem_limite_de_1000_e_a_conversao_e_visitas_para_reservas_pela_pagina', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'page_views') return { data: null, count: temFiltro(q, 'in', 'ref', ['qr', 'widget']) ? 40 : 2500, error: null };
      if (q.tabela === 'reservations') {
        const pagina = q.filtros.find((f) => f[0] === 'range');
        if (pagina && pagina[1] > 0) return { data: [], error: null };
        return { data: [
          ...Array(50).fill({ source: 'public' }),
          ...Array(30).fill({ source: 'admin' }),
          ...Array(20).fill({ source: 'getyourguide' }),
        ], error: null };
      }
      return null;
    };
    const res = criarRes();
    await rota('get', '/stats')(req(), res, jest.fn());
    const d = res.json.mock.calls[0][0].data;
    expect(d.profile_views).toBe(2500);
    expect(d.clicks).toBe(40);
    expect(d.bookings_direct).toBe(50);
    expect(d.conversion_rate).toBe(2);
    expect(d.sources).toEqual({ public: 50, admin: 30, getyourguide: 20 });
  });

  it('estatisticas_com_erro_da_bd_dao_erro_e_nao_zeros', async () => {
    estado.responder = () => ({ data: null, count: null, error: { message: 'x' } });
    const res = criarRes();
    const next = jest.fn();
    await rota('get', '/stats')(req(), res, next);
    expect(next).toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('a_rota_antiga_de_leads_sem_dono_deixou_de_existir', () => {
    expect(rota('post', '/lead')).toBeUndefined();
  });
});
