/* Verificacao do Menu digital (2026-12-18), lado do servidor das unidades:
   - um prato criado como indisponivel fica indisponivel (createUnit respeitava so 'active');
   - pratos e menus de degustacao a 0 EUR eram encomendaveis com preco "Sob consulta": preco > 0;
   - limites de tamanho no nome, na descricao e nas imagens (sem data: URIs). */
const estado = { inserts: [], updates: [], atual: null };

jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = {};
    let modo = 'select';
    ['eq', 'neq', 'contains', 'limit', 'order'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.select = jest.fn(() => b);
    b.insert = jest.fn((linha) => { modo = 'insert'; estado.inserts.push(linha); return b; });
    b.update = jest.fn((u) => { modo = 'update'; estado.updates.push(u); return b; });
    const resolver = () => {
      if (tabela === 'experience_categories') return { data: null, error: null };
      if (modo === 'insert') return { data: { id: 'novo', ...estado.inserts[estado.inserts.length - 1] }, error: null };
      if (modo === 'update') return { data: { id: 'u1', ...estado.updates[estado.updates.length - 1] }, error: null };
      return { data: estado.atual, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve({ data: [], error: null }).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { createUnit, updateUnit } = require('../controllers/unitsController');

async function chamar(fn, body, params = {}) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await fn({ params, operator: { id: 'op1' }, body }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}
const codigo = (res) => res.json.mock.calls[0][0].code;

const PRATO = { name: 'Cachupa', unit_type: 'menu_item', base_price: 12, price_unit: 'person', capacity: 1, images: [] };

beforeEach(() => { estado.inserts = []; estado.updates = []; estado.atual = null; });

describe('createUnit: estado enviado', () => {
  test('prato criado como indisponivel fica inactive', async () => {
    const res = await chamar(createUnit, { ...PRATO, status: 'inactive' });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(estado.inserts[0].status).toBe('inactive');
  });

  test('sem estado continua active', async () => {
    await chamar(createUnit, PRATO);
    expect(estado.inserts[0].status).toBe('active');
  });

  test('estado desconhecido e recusado sem tocar na BD', async () => {
    const res = await chamar(createUnit, { ...PRATO, status: 'maintenance' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(codigo(res)).toBe('INVALID_STATUS');
    expect(estado.inserts).toHaveLength(0);
  });
});

describe('preco dos pratos e menus de degustacao', () => {
  test.each(['menu_item', 'tasting_menu'])('createUnit recusa %s a 0 EUR', async (tipo) => {
    const res = await chamar(createUnit, { ...PRATO, unit_type: tipo, base_price: 0 });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(codigo(res)).toBe('MENU_PRICE_REQUIRED');
    expect(estado.inserts).toHaveLength(0);
  });

  test('outros servicos podem continuar a 0 EUR (preco sob consulta)', async () => {
    const res = await chamar(createUnit, { ...PRATO, unit_type: 'tour', base_price: 0 });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('updateUnit recusa um prato a 0 EUR quando o tipo vem no pedido', async () => {
    const res = await chamar(updateUnit, { ...PRATO, base_price: 0 }, { id: 'u1' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(codigo(res)).toBe('MENU_PRICE_REQUIRED');
    expect(estado.updates).toHaveLength(0);
  });

  test('updateUnit recusa 0 EUR num prato gravado mesmo sem o tipo no pedido', async () => {
    estado.atual = { unit_type: 'tasting_menu' };
    const res = await chamar(updateUnit, { base_price: 0 }, { id: 'u1' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(codigo(res)).toBe('MENU_PRICE_REQUIRED');
    expect(estado.updates).toHaveLength(0);
  });

  test('updateUnit aceita 0 EUR noutro tipo de servico gravado', async () => {
    estado.atual = { unit_type: 'tour' };
    const res = await chamar(updateUnit, { base_price: 0 }, { id: 'u1' });
    expect(res.status).not.toHaveBeenCalled();
    expect(estado.updates[0].base_price).toBe(0);
  });

  test('mudar so o estado de um prato nao exige preco', async () => {
    const res = await chamar(updateUnit, { status: 'inactive', is_active: false }, { id: 'u1' });
    expect(res.status).not.toHaveBeenCalled();
    expect(estado.updates[0].status).toBe('inactive');
  });
});

describe('limites de tamanho', () => {
  test('nome com mais de 120 caracteres e recusado', async () => {
    const res = await chamar(createUnit, { ...PRATO, name: 'x'.repeat(121) });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(codigo(res)).toBe('NAME_TOO_LONG');
  });

  test('nome com 120 caracteres passa', async () => {
    const res = await chamar(createUnit, { ...PRATO, name: 'x'.repeat(120) });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('descricao com historico de manutencao longo (30000 caracteres) continua a gravar', async () => {
    const res = await chamar(updateUnit, { description: 'x'.repeat(30000) }, { id: 'u1' });
    expect(codigo(res)).not.toBe('DESCRIPTION_TOO_LONG');
  });

  test('descricao com mais de 100000 caracteres e recusada (criar e editar)', async () => {
    const r1 = await chamar(createUnit, { ...PRATO, description: 'x'.repeat(100001) });
    expect(codigo(r1)).toBe('DESCRIPTION_TOO_LONG');
    const r2 = await chamar(updateUnit, { description: 'x'.repeat(100001) }, { id: 'u1' });
    expect(codigo(r2)).toBe('DESCRIPTION_TOO_LONG');
    expect(estado.inserts).toHaveLength(0);
    expect(estado.updates).toHaveLength(0);
  });

  test('nome demasiado longo tambem e recusado ao editar', async () => {
    const res = await chamar(updateUnit, { name: 'x'.repeat(121) }, { id: 'u1' });
    expect(codigo(res)).toBe('NAME_TOO_LONG');
  });

  test.each([
    ['data: URI', ['data:image/png;base64,AAAA']],
    ['http sem s', ['http://exemplo.cv/a.jpg']],
    ['nao e lista', 'https://exemplo.cv/a.jpg'],
    ['mais de 10', Array.from({ length: 11 }, (_, i) => `https://exemplo.cv/${i}.jpg`)],
    ['elemento nao texto', [{ url: 'https://exemplo.cv/a.jpg' }]],
  ])('imagens invalidas (%s) sao recusadas', async (_nome, images) => {
    const r1 = await chamar(createUnit, { ...PRATO, images });
    expect(r1.status).toHaveBeenCalledWith(400);
    expect(codigo(r1)).toBe('INVALID_IMAGES');
    const r2 = await chamar(updateUnit, { images }, { id: 'u1' });
    expect(codigo(r2)).toBe('INVALID_IMAGES');
    expect(estado.inserts).toHaveLength(0);
    expect(estado.updates).toHaveLength(0);
  });

  test('ate 10 imagens https passam', async () => {
    const images = Array.from({ length: 10 }, (_, i) => `https://exemplo.cv/${i}.jpg`);
    const res = await chamar(createUnit, { ...PRATO, images });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(estado.inserts[0].images).toEqual(images);
  });
});
