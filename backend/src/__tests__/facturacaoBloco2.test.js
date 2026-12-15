/* Facturacao, bloco 2 (verificacao das Definicoes de 2026-12-09):
   - cancelar a subscricao ja nao bloqueia logo: o acesso dura ate ao fim do periodo pago;
   - o SISP deixa de dar acesso para sempre: acabado o periodo pago (com alguns dias de folga),
     a conta fica bloqueada ate pagar de novo;
   - pagar SISP antes do fim do periodo soma os 30 dias ao que ainda falta, em vez de os perder;
   - mudar de plano no PayPal cancela a assinatura antiga (antes ficavam as duas a cobrar);
   - o primeiro pagamento PayPal fica registado uma vez so (o aviso da PayPal que chega depois
     da confirmacao era tratado como renovacao e gerava um segundo pagamento). */
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/receiptPdf', () => ({ gerarReciboFacturacaoBuffer: jest.fn(() => Promise.resolve(Buffer.from('pdf'))) }));
jest.mock('../helpers/pricing', () => ({ loadPriceMap: jest.fn(() => Promise.resolve({ starter: 29, pro: 69, business: 79 })) }));
jest.mock('../services/platformPaypalService', () => ({
  createProduct: jest.fn(),
  createPlan: jest.fn(),
  getPlan: jest.fn(),
  createSubscription: jest.fn(),
  getSubscription: jest.fn(),
  cancelSubscription: jest.fn(() => Promise.resolve()),
  verifyWebhookSignature: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../services/sispService', () => ({
  construirPedidoPagamento: jest.fn(() => ({ merchantRef: 'R1', postUrl: 'https://sisp', fields: {} })),
  validarResposta: jest.fn(() => ({ status: 'paid', transactionID: 'T1' })),
  CVE_PER_EUR: 110.265,
}));

const mockBd = { operators: [], platform_payments: [], platform_paypal_plans: [] };
let mockSeq = 0;

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    let modo = 'select';
    let valores = null;
    let head = false;
    let devolver = false;
    const b = {};
    const linhas = () => mockBd[tabela].filter((l) => filtros.every((f) => f(l)));
    b.select = jest.fn((cols, opts) => { if (opts && opts.head) head = true; devolver = true; return b; });
    b.eq = jest.fn((c, v) => { filtros.push((l) => l[c] === v); return b; });
    b.neq = jest.fn((c, v) => { filtros.push((l) => l[c] !== v); return b; });
    b.like = jest.fn((c, p) => { const pre = p.replace(/%$/, ''); filtros.push((l) => typeof l[c] === 'string' && l[c].startsWith(pre)); return b; });
    b.in = jest.fn((c, vs) => { filtros.push((l) => vs.includes(l[c])); return b; });
    b.order = jest.fn(() => b);
    b.limit = jest.fn(() => b);
    b.insert = jest.fn((v) => { modo = 'insert'; valores = v; return b; });
    b.update = jest.fn((v) => { modo = 'update'; valores = v; devolver = false; return b; });
    /* upsert com onConflict 'plan' (so usado em platform_paypal_plans) */
    b.upsert = jest.fn((v) => {
      mockBd[tabela] = mockBd[tabela].filter((l) => l.plan !== v.plan).concat([{ ...v }]);
      modo = 'noop'; return b;
    });
    function executar() {
      if (modo === 'insert') {
        const novas = (Array.isArray(valores) ? valores : [valores]).map((v) => ({ id: `p${++mockSeq}`, created_at: new Date().toISOString(), ...v }));
        mockBd[tabela].push(...novas);
        return { data: novas, error: null };
      }
      if (modo === 'update') {
        const alvo = linhas();
        alvo.forEach((l) => Object.assign(l, valores));
        return { data: devolver ? alvo.map((l) => ({ ...l })) : null, error: null };
      }
      if (modo === 'noop') return { data: null, error: null };
      const r = linhas();
      if (head) return { data: null, count: r.length, error: null };
      return { data: r.map((l) => ({ ...l })), error: null };
    }
    b.single = jest.fn(() => { const r = executar(); return Promise.resolve({ data: r.data ? r.data[0] || null : null, error: r.error }); });
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(executar()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const paypal = require('../services/platformPaypalService');
const { enviarEmail } = require('../helpers/emailHelper');
const { isPlanActive } = require('../helpers/planoActivo');
const billing = require('../controllers/billingController');

const DIA = 86400000;
const emDias = (n) => new Date(Date.now() + n * DIA).toISOString();

function resposta() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  res.redirect = jest.fn(() => res);
  return res;
}
async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn(req, res, next);
  return {
    status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200,
    corpo: res.json.mock.calls.length ? res.json.mock.calls[0][0] : undefined,
    erro: next.mock.calls.length ? next.mock.calls[0][0] : undefined,
    res,
  };
}
const operador = () => mockBd.operators.find((o) => o.id === 'op1');
const pagos = () => mockBd.platform_payments.filter((p) => p.status === 'completed');
const venda = (sub, id) => ({ event_type: 'PAYMENT.SALE.COMPLETED', resource: { id, billing_agreement_id: sub, amount: { total: '69.00' } } });
const esperar = () => new Promise((r) => setImmediate(r));
async function webhook(evento) {
  await billing.webhookPaypal({ headers: {}, body: evento }, resposta(), jest.fn());
  await esperar();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSeq = 0;
  mockBd.operators = [{ id: 'op1', name: 'Sal Aventura', email: 'op@exemplo.cv', plan: 'starter', plan_status: 'trial', trial_ends_at: emDias(5), plan_paid_until: null, paypal_subscription_id: null, notes_log: [] }];
  mockBd.platform_payments = [];
});

describe('isPlanActive: periodo pago', () => {
  it('cancelada com periodo pago por acabar continua com acesso', () => {
    expect(isPlanActive({ plan_status: 'cancelled', plan_paid_until: emDias(12) })).toBe(true);
  });
  it('cancelada depois do periodo pago fica sem acesso', () => {
    expect(isPlanActive({ plan_status: 'cancelled', plan_paid_until: emDias(-1) })).toBe(false);
  });
  it('cancelada sem periodo pago fica sem acesso', () => {
    expect(isPlanActive({ plan_status: 'cancelled', plan_paid_until: null })).toBe(false);
  });
  it('activa com o periodo pago acabado ha 10 dias fica sem acesso (SISP nao renova)', () => {
    expect(isPlanActive({ plan_status: 'active', plan_paid_until: emDias(-10) })).toBe(false);
  });
  it('activa acabada ha 2 dias ainda tem acesso (folga para a renovacao chegar)', () => {
    expect(isPlanActive({ plan_status: 'active', plan_paid_until: emDias(-2) })).toBe(true);
  });
  it('activa sem data de fim (marcada pelo fundador) continua com acesso', () => {
    expect(isPlanActive({ plan_status: 'active', plan_paid_until: null })).toBe(true);
  });
  it('suspensa continua sem acesso', () => {
    expect(isPlanActive({ plan_status: 'suspended', plan_paid_until: emDias(20) })).toBe(false);
  });
});

describe('cancelar a assinatura PayPal', () => {
  it('mantem o acesso ate ao fim do periodo pago', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(20), paypal_subscription_id: 'SUB-1' });
    const { status } = await chamar(billing.cancelMySubscription, { operator: { id: 'op1' } });
    expect(status).toBe(200);
    expect(paypal.cancelSubscription).toHaveBeenCalledWith('SUB-1', expect.any(String));
    expect(operador().plan_status).toBe('cancelled');
    expect(operador().plan_paid_until).not.toBeNull();
    expect(isPlanActive(operador())).toBe(true);
  });
});

describe('SISP', () => {
  const callback = () => chamar(billing.sispCallback, { body: { merchantRespMerchantRef: 'R1' } });
  beforeEach(() => {
    mockBd.platform_payments.push({ id: 'pay-sisp', operator_id: 'op1', plan: 'pro', amount_eur: 69, gateway: 'sisp', gateway_order_id: 'R1', status: 'pending' });
  });

  it('pagar antes do fim soma 30 dias ao que falta', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(10) });
    await callback();
    const fim = new Date(operador().plan_paid_until).getTime();
    expect(Math.round((fim - Date.now()) / DIA)).toBe(40);
  });

  it('pagar depois do fim conta 30 dias a partir de hoje', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(-4) });
    await callback();
    const fim = new Date(operador().plan_paid_until).getTime();
    expect(Math.round((fim - Date.now()) / DIA)).toBe(30);
  });

  it('com assinatura PayPal activa, nao deixa pagar tambem por SISP', async () => {
    process.env.PLATFORM_SISP_POS_ID = 'pos';
    process.env.PLATFORM_SISP_POS_AUTH_CODE = 'aut';
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(20), paypal_subscription_id: 'SUB-1' });
    const { status, corpo } = await chamar(billing.createSispCheckout, { operator: { ...operador() }, body: { plan: 'pro' } });
    expect(status).toBe(409);
    expect(corpo.code).toBe('PAYPAL_SUBSCRIPTION_ACTIVE');
    expect(mockBd.platform_payments).toHaveLength(1);
  });
});

describe('PayPal: assinatura nova', () => {
  function pendente(sub, plan = 'business') {
    mockBd.platform_payments.push({ id: `pend-${sub}`, operator_id: 'op1', plan, amount_eur: 79, gateway: 'paypal', gateway_order_id: sub, status: 'pending' });
    paypal.getSubscription.mockResolvedValue({ status: 'ACTIVE', billing_info: { next_billing_time: emDias(30) } });
  }
  const confirmar = (sub) => chamar(billing.confirmSubscription, { operator: { id: 'op1' }, body: { subscription_id: sub } });

  it('mudar de plano cancela a assinatura antiga na PayPal', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(15), paypal_subscription_id: 'SUB-OLD' });
    pendente('SUB-NEW');
    const { status } = await confirmar('SUB-NEW');
    expect(status).toBe(200);
    expect(operador().paypal_subscription_id).toBe('SUB-NEW');
    expect(operador().plan).toBe('business');
    expect(paypal.cancelSubscription).toHaveBeenCalledWith('SUB-OLD', expect.any(String));
  });

  it('se cancelar a antiga falhar, a nova fica activa na mesma e fica nota', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(15), paypal_subscription_id: 'SUB-OLD' });
    paypal.cancelSubscription.mockRejectedValueOnce(new Error('paypal em baixo'));
    pendente('SUB-NEW');
    const { status } = await confirmar('SUB-NEW');
    expect(status).toBe(200);
    expect(operador().paypal_subscription_id).toBe('SUB-NEW');
    expect(operador().notes_log.some((n) => /SUB-OLD/.test(n.text))).toBe(true);
  });

  it('primeira assinatura nao cancela nada', async () => {
    pendente('SUB-1');
    await confirmar('SUB-1');
    expect(paypal.cancelSubscription).not.toHaveBeenCalled();
  });

  it('confirmacao e depois aviso da 1a cobranca: um pagamento so', async () => {
    pendente('SUB-1');
    await confirmar('SUB-1');
    await webhook(venda('SUB-1', 'SALE-1'));
    expect(pagos()).toHaveLength(1);
    expect(enviarEmail).toHaveBeenCalledTimes(1);
  });

  it('confirmacao e aviso ao mesmo tempo: um pagamento e um email', async () => {
    pendente('SUB-1');
    await Promise.all([confirmar('SUB-1'), webhook(venda('SUB-1', 'SALE-1'))]);
    await esperar();
    expect(pagos()).toHaveLength(1);
    expect(enviarEmail).toHaveBeenCalledTimes(1);
  });

  it('renovacao um mes depois fica registada, e o mesmo aviso repetido nao duplica', async () => {
    Object.assign(operador(), { plan: 'business', plan_status: 'active', plan_paid_until: emDias(0), paypal_subscription_id: 'SUB-1' });
    mockBd.platform_payments.push({ id: 'primeiro', operator_id: 'op1', plan: 'business', amount_eur: 79, gateway: 'paypal', gateway_order_id: 'SUB-1', status: 'completed', completed_at: emDias(-30) });
    await webhook(venda('SUB-1', 'SALE-2'));
    await webhook(venda('SUB-1', 'SALE-2'));
    expect(pagos()).toHaveLength(2);
    expect(new Date(operador().plan_paid_until).getTime()).toBeGreaterThan(Date.now() + 25 * DIA);
  });
});

describe('painel do fundador: activar a mao', () => {
  const admin = require('../controllers/adminController');
  it('reactivar uma conta com o periodo pago ja acabado tira a data de fim (senao ficava bloqueada)', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'suspended', plan_paid_until: emDias(-20) });
    const { erro } = await chamar(admin.updateOperator, { params: { id: 'op1' }, body: { plan_status: 'active' }, user: { id: 'admin' } });
    expect(erro).toBeUndefined();
    expect(operador().plan_status).toBe('active');
    expect(isPlanActive(operador())).toBe(true);
  });
  it('reactivar com periodo pago por acabar mantem a data', async () => {
    const fim = emDias(10);
    Object.assign(operador(), { plan: 'pro', plan_status: 'cancelled', plan_paid_until: fim });
    await chamar(admin.updateOperator, { params: { id: 'op1' }, body: { plan_status: 'active' }, user: { id: 'admin' } });
    expect(operador().plan_paid_until).toBe(fim);
  });
});

describe('PayPal: ordem ao mudar de plano', () => {
  it('quando a PayPal cancela a antiga, a conta ja aponta para a nova (o aviso "cancelada" nao a apanha)', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(15), paypal_subscription_id: 'SUB-OLD' });
    mockBd.platform_payments.push({ id: 'pend', operator_id: 'op1', plan: 'business', amount_eur: 79, gateway: 'paypal', gateway_order_id: 'SUB-NEW', status: 'pending' });
    paypal.getSubscription.mockResolvedValue({ status: 'ACTIVE', billing_info: { next_billing_time: emDias(30) } });
    let idNoMomento;
    paypal.cancelSubscription.mockImplementationOnce(async () => { idNoMomento = operador().paypal_subscription_id; });
    await chamar(billing.confirmSubscription, { operator: { id: 'op1' }, body: { subscription_id: 'SUB-NEW' } });
    expect(idNoMomento).toBe('SUB-NEW');
    await webhook({ event_type: 'BILLING.SUBSCRIPTION.CANCELLED', resource: { id: 'SUB-OLD' } });
    expect(operador().plan_status).toBe('active');
  });
});

describe('bloco 3: facturacao', () => {
  it('cancelar retira o identificador da assinatura (senao, depois de pagar por SISP, o ecra dizia "renova automaticamente")', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'active', plan_paid_until: emDias(20), paypal_subscription_id: 'SUB-1' });
    await chamar(billing.cancelMySubscription, { operator: { id: 'op1' } });
    expect(operador().paypal_subscription_id).toBeNull();
    expect(operador().plan_status).toBe('cancelled');
  });

  it('pagar por SISP depois de cancelar o PayPal limpa o identificador antigo', async () => {
    Object.assign(operador(), { plan: 'pro', plan_status: 'cancelled', plan_paid_until: emDias(2), paypal_subscription_id: 'SUB-VELHA' });
    mockBd.platform_payments.push({ id: 'ps', operator_id: 'op1', plan: 'pro', amount_eur: 69, gateway: 'sisp', gateway_order_id: 'R1', status: 'pending' });
    await chamar(billing.sispCallback, { body: { merchantRespMerchantRef: 'R1' } });
    expect(operador().paypal_subscription_id).toBeNull();
  });

  it('pagar por SISP com a assinatura PayPal suspensa (nao cancelada) mantem o identificador', async () => {
    /* a assinatura continua viva na PayPal: sem o id, os webhooks (nova cobranca, falha, cancelamento)
       deixavam de encontrar o operador e o ecra deixava de mostrar o botao para a cancelar */
    Object.assign(operador(), { plan: 'pro', plan_status: 'suspended', plan_paid_until: emDias(-2), paypal_subscription_id: 'SUB-VIVA' });
    mockBd.platform_payments.push({ id: 'ps', operator_id: 'op1', plan: 'pro', amount_eur: 69, gateway: 'sisp', gateway_order_id: 'R1', status: 'pending' });
    await chamar(billing.sispCallback, { body: { merchantRespMerchantRef: 'R1' } });
    expect(operador().plan_status).toBe('active');
    expect(operador().paypal_subscription_id).toBe('SUB-VIVA');
  });

  it('callback SISP repetido de um pagamento ja confirmado vai para a pagina de sucesso', async () => {
    mockBd.platform_payments.push({ id: 'ps', operator_id: 'op1', plan: 'pro', amount_eur: 69, gateway: 'sisp', gateway_order_id: 'R1', status: 'completed' });
    const { res } = await chamar(billing.sispCallback, { body: { merchantRespMerchantRef: 'R1' } });
    expect(res.redirect.mock.calls[0][0]).toMatch(/\/sucesso\?gateway=sisp$/);
  });

  it('erro interno no callback vai para cancelado com erro (a pagina nao diz "nada foi cobrado")', async () => {
    const { res } = await chamar(billing.sispCallback, { body: null });
    expect(res.redirect.mock.calls[0][0]).toMatch(/\/cancelado\?erro=/);
  });

  it('referencia desconhecida vai para cancelado com erro', async () => {
    const { res } = await chamar(billing.sispCallback, { body: { merchantRespMerchantRef: 'NAO-EXISTE' } });
    expect(res.redirect.mock.calls[0][0]).toMatch(/\/cancelado\?erro=/);
  });

  /* A tabela so aceita 'starter', 'pro' e 'business' na chave (CHECK na BD) e nao tem coluna de preco:
     o preco com que o plano foi criado pergunta-se a PayPal. */
  const precoPaypal = (v) => ({ billing_cycles: [{ tenure_type: 'REGULAR', pricing_scheme: { fixed_price: { value: v, currency_code: 'EUR' } } }] });
  const PLANOS_VALIDOS = ['starter', 'pro', 'business'];

  it('plano PayPal com preco antigo: cria um plano novo e substitui a linha (antes cobrava o preco antigo)', async () => {
    mockBd.platform_paypal_plans = [{ plan: 'pro', paypal_product_id: 'PROD-1', paypal_plan_id: 'PLAN-VELHO' }];
    paypal.getPlan.mockResolvedValue(precoPaypal('79.00'));
    paypal.createPlan.mockResolvedValue({ id: 'PLAN-69' });
    paypal.createSubscription.mockResolvedValue({ id: 'SUB-X', links: [{ rel: 'approve', href: 'https://paypal/approve' }] });
    await chamar(billing.createSubscriptionCheckout, { operator: { id: 'op1' }, body: { plan: 'pro' } });
    expect(paypal.getPlan).toHaveBeenCalledWith('PLAN-VELHO');
    expect(paypal.createPlan).toHaveBeenCalledWith('PROD-1', 'pro', 69);
    expect(paypal.createSubscription.mock.calls[0][0]).toBe('PLAN-69');
    expect(mockBd.platform_paypal_plans).toEqual([{ plan: 'pro', paypal_product_id: 'PROD-1', paypal_plan_id: 'PLAN-69' }]);
  });

  it('com plano ja criado para o preco actual, reutiliza-o', async () => {
    mockBd.platform_paypal_plans = [{ plan: 'pro', paypal_product_id: 'PROD-1', paypal_plan_id: 'PLAN-69' }];
    paypal.getPlan.mockResolvedValue(precoPaypal('69.00'));
    paypal.createSubscription.mockResolvedValue({ id: 'SUB-X', links: [{ rel: 'approve', href: 'https://paypal/approve' }] });
    await chamar(billing.createSubscriptionCheckout, { operator: { id: 'op1' }, body: { plan: 'pro' } });
    expect(paypal.createPlan).not.toHaveBeenCalled();
    expect(paypal.createSubscription.mock.calls[0][0]).toBe('PLAN-69');
  });

  it('plano guardado que ja nao existe na PayPal (404): cria um novo em vez de falhar o checkout', async () => {
    mockBd.platform_paypal_plans = [{ plan: 'pro', paypal_product_id: 'PROD-1', paypal_plan_id: 'PLAN-APAGADO' }];
    paypal.getPlan.mockRejectedValue(Object.assign(new Error('404'), { response: { status: 404, data: { name: 'RESOURCE_NOT_FOUND' } } }));
    paypal.createPlan.mockResolvedValue({ id: 'PLAN-NOVO' });
    paypal.createSubscription.mockResolvedValue({ id: 'SUB-X', links: [{ rel: 'approve', href: 'https://paypal/approve' }] });
    const { erro } = await chamar(billing.createSubscriptionCheckout, { operator: { id: 'op1' }, body: { plan: 'pro' } });
    expect(erro).toBeUndefined();
    expect(paypal.createSubscription.mock.calls[0][0]).toBe('PLAN-NOVO');
  });

  it('PayPal em baixo ao ler o plano: erro de gateway (nao cria planos as cegas)', async () => {
    mockBd.platform_paypal_plans = [{ plan: 'pro', paypal_product_id: 'PROD-1', paypal_plan_id: 'PLAN-69' }];
    paypal.getPlan.mockRejectedValue(Object.assign(new Error('500'), { response: { status: 500 } }));
    const { erro } = await chamar(billing.createSubscriptionCheckout, { operator: { id: 'op1' }, body: { plan: 'pro' } });
    expect(erro.code).toBe('PAYPAL_GATEWAY_ERROR');
    expect(paypal.createPlan).not.toHaveBeenCalled();
  });

  it('sem plano guardado cria um e grava-o so com o nome do plano (a BD recusa outra chave)', async () => {
    mockBd.platform_paypal_plans = [{ plan: 'starter', paypal_product_id: 'PROD-1', paypal_plan_id: 'PLAN-S' }];
    paypal.createPlan.mockResolvedValue({ id: 'PLAN-B' });
    paypal.createSubscription.mockResolvedValue({ id: 'SUB-X', links: [{ rel: 'approve', href: 'https://paypal/approve' }] });
    await chamar(billing.createSubscriptionCheckout, { operator: { id: 'op1' }, body: { plan: 'business' } });
    expect(paypal.createPlan).toHaveBeenCalledWith('PROD-1', 'business', 79);
    expect(mockBd.platform_paypal_plans.every((l) => PLANOS_VALIDOS.includes(l.plan))).toBe(true);
    expect(mockBd.platform_paypal_plans.find((l) => l.plan === 'business').paypal_plan_id).toBe('PLAN-B');
  });
});

describe('mes gratis por indicacao com PayPal (2026-12-15)', () => {
  const indicador = () => mockBd.operators.find((o) => o.id === 'op2');
  const dias = (iso) => Math.round((new Date(iso).getTime() - Date.now()) / DIA);
  beforeEach(() => {
    Object.assign(operador(), { referred_by_operator_id: 'op2', referral_reward_granted_at: null });
    mockBd.operators.push({ id: 'op2', name: 'Hotel Mar', email: 'mar@exemplo.cv', plan: 'pro', plan_status: 'active', plan_paid_until: emDias(10), paypal_subscription_id: 'SUB-2', notes_log: [] });
    mockBd.platform_payments = [{ id: 'p1', operator_id: 'op1', plan: 'pro', amount_eur: 69, gateway: 'paypal', gateway_order_id: 'SUB-1', status: 'pending' }];
    paypal.getSubscription.mockResolvedValue({ status: 'ACTIVE', billing_info: { next_billing_time: emDias(30) } });
  });

  it('a renovacao seguinte nao apaga o mes gratis de quem foi indicado', async () => {
    await chamar(billing.confirmSubscription, { operator: { id: 'op1' }, body: { subscription_id: 'SUB-1' } });
    expect(dias(operador().plan_paid_until)).toBe(60);
    /* passa um mes */
    operador().plan_paid_until = emDias(30);
    mockBd.platform_payments[0].completed_at = emDias(-30);
    await webhook(venda('SUB-1', 'V2'));
    expect(dias(operador().plan_paid_until)).toBe(60);
  });
  it('a renovacao seguinte nao apaga o mes gratis de quem indicou', async () => {
    indicador().plan_paid_until = emDias(30);
    await webhook(venda('SUB-2', 'V1'));
    expect(dias(indicador().plan_paid_until)).toBe(60);
  });
  it('renovacao normal, com horas ou dias de diferenca, conta so o mes novo', async () => {
    indicador().plan_paid_until = emDias(2);
    await webhook(venda('SUB-2', 'V1'));
    expect(dias(indicador().plan_paid_until)).toBe(30);
  });
  it('mes gratis ganho antes de assinar nao se perde ao assinar por PayPal', async () => {
    Object.assign(operador(), { referred_by_operator_id: null, plan_paid_until: emDias(28) });
    await chamar(billing.confirmSubscription, { operator: { id: 'op1' }, body: { subscription_id: 'SUB-1' } });
    expect(dias(operador().plan_paid_until)).toBe(58);
  });
  it('o recibo diz a data da proxima cobranca da PayPal, nao a do mes gratis', async () => {
    indicador().plan_paid_until = emDias(30);
    await webhook(venda('SUB-2', 'V1'));
    const email = enviarEmail.mock.calls.map((c) => c[0]).find((e) => e.to === 'mar@exemplo.cv');
    expect(email.text).toContain(emDias(30).split('T')[0]);
    expect(email.text).not.toContain(emDias(60).split('T')[0]);
  });
  it('o aviso a quem indicou diz como se usa o mes quando paga por PayPal', async () => {
    await chamar(billing.confirmSubscription, { operator: { id: 'op1' }, body: { subscription_id: 'SUB-1' } });
    const email = enviarEmail.mock.calls.map((c) => c[0]).find((e) => e.to === 'mar@exemplo.cv');
    expect(email.text).toMatch(/PayPal/);
    expect(email.text).toMatch(/guardado/);
  });
});
