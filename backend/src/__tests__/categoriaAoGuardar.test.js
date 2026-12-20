/* PUT /units/:id: o formulario envia sempre o unit_type. A categoria (category_id) so se recalcula
   quando o tipo muda de facto; guardar um servico com o mesmo tipo (ex. "Buggy", "Outro", que nao
   tem categoria com o mesmo nome) nao pode apagar a categoria preenchida a mao. */
const estado = { tipoGravado: 'Buggy', categorias: {}, updates: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { filtros: {} };
    b.select = jest.fn(() => b);
    b.eq = jest.fn((col, val) => { b.filtros[col] = val; return b; });
    b.update = jest.fn((u) => { estado.updates.push(u); return b; });
    b.maybeSingle = jest.fn(() => {
      if (tabela === 'experience_categories') {
        const id = estado.categorias[b.filtros.label_pt];
        return Promise.resolve({ data: id ? { id } : null, error: null });
      }
      return Promise.resolve({ data: { unit_type: estado.tipoGravado }, error: null });
    });
    b.single = jest.fn(() => Promise.resolve({ data: { id: 'u1' }, error: null }));
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((tabela) => construir(tabela)) } };
});

const { updateUnit } = require('../controllers/unitsController');

async function guardar(body) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await updateUnit({ params: { id: 'u1' }, operator: { id: 'op1' }, body }, res, next);
  expect(next).not.toHaveBeenCalled();
  return estado.updates[0];
}

beforeEach(() => {
  estado.tipoGravado = 'Buggy';
  estado.categorias = { Tour: 'cat-tour', Transfer: 'cat-transfer' };
  estado.updates = [];
});

describe('updateUnit: categoria ao guardar', () => {
  test('mesmo tipo sem categoria correspondente nao apaga a categoria', async () => {
    const u = await guardar({ name: 'Buggy 2h', unit_type: 'Buggy' });
    expect(u).not.toHaveProperty('category_id');
  });

  test('mesmo tipo "Outro" nao apaga a categoria', async () => {
    estado.tipoGravado = 'Outro';
    const u = await guardar({ name: 'Transfer', unit_type: 'Outro' });
    expect(u).not.toHaveProperty('category_id');
  });

  test('tipo novo com categoria correspondente passa a essa categoria', async () => {
    const u = await guardar({ unit_type: 'Tour' });
    expect(u.unit_type).toBe('Tour');
    expect(u.category_id).toBe('cat-tour');
  });

  test('tipo novo sem categoria correspondente limpa a categoria antiga', async () => {
    const u = await guardar({ unit_type: 'Pesca de alto mar' });
    expect(u.category_id).toBeNull();
  });

  test('o tipo Transfer tem categoria', async () => {
    const u = await guardar({ unit_type: 'Transfer' });
    expect(u.category_id).toBe('cat-transfer');
  });
});
