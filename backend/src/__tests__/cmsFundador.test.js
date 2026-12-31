/* CMS do fundador: editar e listar tem de funcionar com as colunas que cada tabela tem mesmo
   (cms_events, cms_faqs, cms_featured e cms_testimonials nao tem updated_at; cms_events nao tem event_date). */
const SEM_UPDATED_AT = ['cms_events', 'cms_faqs', 'cms_featured', 'cms_testimonials'];
const mockEstado = { chamadas: [], erro: null };
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: (tabela) => {
      const c = { tabela };
      mockEstado.chamadas.push(c);
      const q = {
        select: () => q, eq: () => q,
        insert: (v) => { c.insert = v; return q; },
        update: (v) => { c.update = v; return q; },
        order: (col) => { c.order = col; return Promise.resolve({ data: [], error: null }); },
        single: () => Promise.resolve(mockEstado.erro ? { data: null, error: mockEstado.erro } : { data: { id: '1' }, error: null }),
      };
      return q;
    },
  },
}));
const admin = require('../controllers/adminController');

function chamar(fn, req) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  return fn(req, res, next).then(() => ({ status: res.status.mock.calls[0]?.[0] ?? 200, corpo: res.json.mock.calls[0]?.[0], next }));
}
beforeEach(() => { mockEstado.chamadas = []; mockEstado.erro = null; });

const seccoes = Object.entries({
  cms_events: 'events', cms_faqs: 'faqs', cms_featured: 'featured', cms_testimonials: 'testimonials',
  cms_banners: 'banners', cms_experiences: 'experiences', cms_articles: 'articles', cms_landmarks: 'landmarks',
});

it.each(seccoes)('%s: editar so envia updated_at quando a tabela o tem', async (tabela, nome) => {
  const r = await chamar(admin[nome].update, { params: { id: '1' }, body: { is_active: false } });
  expect(r.status).toBe(200);
  const { update } = mockEstado.chamadas[0];
  expect(update.is_active).toBe(false);
  expect('updated_at' in update).toBe(!SEM_UPDATED_AT.includes(tabela));
});

it('os eventos ordenam pelo mes de inicio', async () => {
  await chamar(admin.events.list, { query: {} });
  expect(mockEstado.chamadas[0].order).toBe('month_start');
});

it('uma falha ao editar nao passa por "nao encontrado"', async () => {
  mockEstado.erro = { code: 'PGRST204', message: 'coluna em falta' };
  const r = await chamar(admin.faqs.update, { params: { id: '1' }, body: {} });
  expect(r.next).toHaveBeenCalledWith(mockEstado.erro);
});

it('criar sem um campo obrigatorio e 400', async () => {
  mockEstado.erro = { code: '23502', message: 'null value in column "title"' };
  const r = await chamar(admin.banners.create, { body: {} });
  expect(r.status).toBe(400);
  expect(r.corpo.code).toBe('MISSING_FIELDS');
});
