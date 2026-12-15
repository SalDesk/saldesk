/* Validacao da ilha, do endereco da pagina (slug), da moeda no registo e das perguntas frequentes
   (verificacao das Definicoes, pontos que ficaram por fazer). Antes uma ilha errada dava erro 500,
   "Sao Joao" com acentos virava "s-o-jo-o", os enderecos "success"/"cancel" chocavam com paginas da
   app e as perguntas eram gravadas tal como vinham. */
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/emailTemplates', () => ({ operatorWelcomeEmail: jest.fn(() => ({ subject: 's', text: 't' })) }));

const SAL = '992a9f9c-439a-47c4-bf1c-b872e743bc90';
const mockBd = { operators: [], islands: [], gravado: null };
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: jest.fn((tabela) => {
      const b = { f: [], v: null };
      b.select = jest.fn(() => b);
      b.eq = jest.fn((c, v) => { b.f.push((l) => l[c] === v); return b; });
      b.neq = jest.fn((c, v) => { b.f.push((l) => l[c] !== v); return b; });
      b.insert = jest.fn((v) => { b.v = v; return b; });
      b.update = jest.fn((v) => { b.v = v; return b; });
      const fim = () => {
        if (b.v) { mockBd.gravado = b.v; return Promise.resolve({ data: { id: 'op1', ...b.v }, error: null }); }
        return Promise.resolve({ data: mockBd[tabela].find((l) => b.f.every((g) => g(l))) || null, error: null });
      };
      b.single = jest.fn(fim); b.maybeSingle = jest.fn(fim);
      return b;
    }),
  },
}));
const { createOperator, updateOperator } = require('../controllers/onboardingController');

async function chamar(fn, body, operator) {
  const res = {}; res.status = jest.fn(() => res); res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ user: { id: 'u1', email: 'a@b.cv' }, operator, body }, res, next);
  return { status: res.status.mock.calls[0]?.[0] || 200, corpo: res.json.mock.calls[0]?.[0], erro: next.mock.calls[0]?.[0] };
}
const OP = { id: 'op1', name: 'Sal Aventura', slug: 'sal-aventura', currency: 'EUR' };
const editar = (body, op = OP) => chamar(updateOperator, body, op);
const criar = (body) => chamar(createOperator, { name: 'Novo', operator_type: 'activity', ...body });

beforeEach(() => {
  mockBd.gravado = null;
  mockBd.islands = [{ id: SAL }];
  mockBd.operators = [{ id: 'op1', slug: 'sal-aventura' }, { id: 'op2', slug: 'ocupado' }];
});

describe('ilha', () => {
  it.each(['Sal', 'nao-e-uuid', 5, '00000000-0000-4000-8000-000000000000'])('%p e recusada', async (island_id) => {
    const r = await editar({ island_id });
    expect(r).toMatchObject({ status: 400, corpo: { code: 'INVALID_ISLAND' } });
    expect((await criar({ island_id })).corpo.code).toBe('INVALID_ISLAND');
    expect(mockBd.gravado).toBeNull();
  });
  it('ilha certa e vazio sao aceites', async () => {
    expect((await editar({ island_id: SAL })).status).toBe(200);
    expect(mockBd.gravado.island_id).toBe(SAL);
    await editar({ island_id: '' });
    expect(mockBd.gravado.island_id).toBeNull();
  });
});

describe('endereco da pagina', () => {
  it('troca os acentos pelas letras', async () => {
    await editar({ slug: 'São João & Filhos' });
    expect(mockBd.gravado.slug).toBe('sao-joao-filhos');
  });
  it('success e cancel sao paginas da app: leva sufixo', async () => {
    await editar({ slug: 'success' });
    expect(mockBd.gravado.slug).toMatch(/^success-.+/);
    await editar({ slug: 'Cancel' });
    expect(mockBd.gravado.slug).toMatch(/^cancel-.+/);
  });
  it('corta enderecos muito longos sem deixar hifen no fim', async () => {
    await editar({ slug: `${'a'.repeat(59)} ${'b'.repeat(40)}` });
    expect(mockBd.gravado.slug).toBe('a'.repeat(59));
  });
  it('o mesmo endereco nao muda, mesmo longo ou antigo', async () => {
    const longo = 'x'.repeat(84);
    await editar({ slug: longo }, { ...OP, slug: longo });
    expect(mockBd.gravado).not.toHaveProperty('slug');
  });
  it.each(['', '   ', null])('vazio (%p) mantem o endereco (o registo envia-o vazio entre passos)', async (slug) => {
    expect((await editar({ slug, name: 'Outro Nome' })).status).toBe(200);
    expect(mockBd.gravado).not.toHaveProperty('slug');
  });
  it.each(['!!!', 7])('sem letras nem numeros (%p) e recusado', async (slug) => {
    expect(await editar({ slug })).toMatchObject({ status: 400, corpo: { code: 'INVALID_SLUG' } });
  });
  it('no registo sem endereco usa o nome', async () => {
    await criar({ name: 'Boavista Água', slug: '' });
    expect(mockBd.gravado.slug).toBe('boavista-agua');
  });
});

describe('moeda e idioma no registo', () => {
  it('USD e recusado (os pagamentos so sabem EUR e CVE)', async () => {
    expect((await criar({ currency: 'USD' })).corpo.code).toBe('INVALID_CURRENCY');
  });
  it('idioma fora de pt/en e recusado', async () => {
    expect((await criar({ language: 'fr' })).corpo.code).toBe('INVALID_LANGUAGE');
  });
  it('sem moeda nem idioma fica EUR e pt', async () => {
    expect((await criar({})).status).toBe(201);
    expect(mockBd.gravado).toMatchObject({ currency: 'EUR', language: 'pt' });
  });
});

describe('perguntas frequentes', () => {
  const p = (x = {}) => ({ question_pt: 'Levam almoço?', answer_pt: 'Sim.', question_en: '', answer_en: '', ...x });
  it('grava so os quatro campos, aparados, sem linhas vazias', async () => {
    await editar({ custom_faqs: [p({ question_pt: '  Levam almoço? ', extra: 'x' }), p({ question_pt: ' ', answer_pt: '' })] });
    expect(mockBd.gravado.custom_faqs).toEqual([p()]);
  });
  it('lista vazia apaga as perguntas', async () => {
    await editar({ custom_faqs: [] });
    expect(mockBd.gravado.custom_faqs).toEqual([]);
  });
  it.each([
    ['nao e lista', 'texto'],
    ['entrada que nao e objecto', ['x']],
    ['texto que nao e texto', [{ question_pt: 5, answer_pt: 'Sim' }]],
    ['pergunta sem resposta', [{ question_pt: 'A?', answer_pt: ' ' }]],
    ['resposta sem pergunta', [{ question_pt: '', answer_pt: 'Sim' }]],
    ['pergunta numa lingua e resposta so noutra', [{ question_pt: 'A?', answer_en: 'Yes' }]],
    ['pergunta longa demais', [{ question_pt: 'a'.repeat(201), answer_pt: 'Sim' }]],
    ['resposta longa demais', [{ question_pt: 'A?', answer_pt: 'a'.repeat(2001) }]],
    ['mais de 30', Array.from({ length: 31 }, () => ({ question_pt: 'A?', answer_pt: 'Sim' }))],
  ])('%s: recusada', async (_n, custom_faqs) => {
    expect(await editar({ custom_faqs })).toMatchObject({ status: 400, corpo: { code: 'INVALID_FAQS' } });
    expect(mockBd.gravado).toBeNull();
  });
});
