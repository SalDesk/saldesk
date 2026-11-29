/* Cartao "Utilizacao do demo" do painel do fundador: com varias contas de demonstracao
   tem de contar a conta da demonstracao publica (DEMO_OPERATOR_EMAIL), nao uma qualquer. */
const estado = { operadores: [], vistas: {} };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = {};
    const q = {};
    ['select', 'gte', 'order', 'limit', 'in', 'not', 'ilike'].forEach((m) => { q[m] = jest.fn(() => q); });
    q.eq = jest.fn((col, val) => { filtros[col] = val; return q; });
    const resultado = () => {
      if (tabela === 'operators') {
        const lista = estado.operadores.filter((o) => filtros.is_demo === undefined || o.is_demo === filtros.is_demo);
        return { data: lista, error: null };
      }
      if (tabela === 'app_page_views') return { data: estado.vistas[filtros.operator_id] || [], error: null };
      return { data: [], error: null };
    };
    q.maybeSingle = jest.fn(() => {
      const r = resultado();
      return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] || null) : r.data, error: null });
    });
    q.then = (ok, ko) => Promise.resolve(resultado()).then(ok, ko);
    return q;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { getDemoUsage } = require('../controllers/adminController');

const hoje = new Date().toISOString();
const vista = (sessao) => ({ session_id: sessao, created_at: hoje });

async function pedir() {
  const res = { json: jest.fn() };
  const next = jest.fn();
  await getDemoUsage({}, res, next);
  expect(next).not.toHaveBeenCalled();
  return res.json.mock.calls[0][0].data;
}

describe('getDemoUsage: qual conta de demonstracao conta', () => {
  const emailOriginal = process.env.DEMO_OPERATOR_EMAIL;
  afterEach(() => {
    if (emailOriginal === undefined) delete process.env.DEMO_OPERATOR_EMAIL;
    else process.env.DEMO_OPERATOR_EMAIL = emailOriginal;
  });

  beforeEach(() => {
    /* a base devolve as contas pela data de criacao: a das atividades e a mais antiga */
    estado.operadores = [
      { id: 'op-atividades', email: 'Demo@SalDesk.cv', is_demo: true, created_at: '2026-08-25T10:00:00Z' },
      { id: 'op-hotel', email: 'contacto+hotel@saldesk.cv', is_demo: true, created_at: '2026-11-29T10:00:00Z' },
    ];
    estado.vistas = {
      'op-atividades': [vista('s1'), vista('s2'), vista('s3')],
      'op-hotel': [vista('h1')],
    };
  });

  it('usa_a_conta_do_DEMO_OPERATOR_EMAIL_mesmo_que_haja_outras', async () => {
    process.env.DEMO_OPERATOR_EMAIL = 'demo@saldesk.cv';
    estado.operadores.reverse();
    const d = await pedir();
    expect(d.total_sessions).toBe(3);
    expect(d.last_30_days).toBe(3);
  });

  it('sem_DEMO_OPERATOR_EMAIL_usa_a_conta_de_demonstracao_mais_antiga', async () => {
    delete process.env.DEMO_OPERATOR_EMAIL;
    const d = await pedir();
    expect(d.total_sessions).toBe(3);
  });

  it('email_configurado_sem_conta_correspondente_cai_na_mais_antiga', async () => {
    process.env.DEMO_OPERATOR_EMAIL = 'outra@saldesk.cv';
    const d = await pedir();
    expect(d.total_sessions).toBe(3);
  });

  it('sem_contas_de_demonstracao_devolve_zeros', async () => {
    estado.operadores = [];
    const d = await pedir();
    expect(d).toEqual({ total_sessions: 0, last_30_days: 0, days: [] });
  });
});
