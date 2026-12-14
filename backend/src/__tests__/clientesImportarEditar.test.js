/* Verificacao dos Clientes (2026-12-06): importar CSV apagava telefone e pais de quem ja existia
   (coluna vazia) e contava os actualizados como importados; editar aceitava nome vazio, pais
   invalido e preco negativo. */
const mockEstado = { existentes: [], inserts: [], updates: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    let op = 'select';
    let linha = null;
    const b = {};
    ['select', 'order'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.eq = jest.fn((c, v) => { filtros.push([c, v]); return b; });
    b.in = jest.fn((c, v) => { filtros.push([c, v]); return b; });
    b.insert = jest.fn((row) => { op = 'insert'; linha = row; mockEstado.inserts.push(row); return b; });
    b.update = jest.fn((row) => { op = 'update'; linha = row; return b; });
    const resolver = () => {
      if (op === 'insert') return { data: Array.isArray(linha) ? linha : { id: 'novo', ...linha }, error: null };
      if (op === 'update') {
        mockEstado.updates.push({ row: linha, filtros });
        return { data: { id: 'c1', ...linha }, error: null };
      }
      return { data: mockEstado.existentes, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));

const { importarCsv, actualizar } = require('../controllers/customersController');

async function chamar(fn, req) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await fn({ operator: { id: 'op1' }, params: { id: 'c1' }, query: {}, body: {}, ...req }, res, next);
  return { status: res.status.mock.calls[0]?.[0] ?? 200, corpo: res.json.mock.calls[0]?.[0], erro: next.mock.calls[0]?.[0] };
}
const csv = (texto) => ({ file: { buffer: Buffer.from(texto, 'utf-8') } });

beforeEach(() => {
  mockEstado.existentes = [];
  mockEstado.inserts.length = 0;
  mockEstado.updates.length = 0;
});

describe('importar CSV', () => {
  it('cliente que ja existe: colunas vazias nao apagam telefone nem pais, e conta como actualizado', async () => {
    mockEstado.existentes = [{ id: 'c1', email: 'ana@turista.cv' }];
    const { corpo } = await chamar(importarCsv, csv(
      'first_name,last_name,email,phone,country_code,language\n'
      + 'Ana,Ferreira,ANA@turista.cv,,,\n'
      + 'Rui,Lopes,rui@novo.cv,+238 991,cv,\n',
    ));
    expect(corpo.data).toEqual({ imported: 1, updated: 1, skipped: 0 });
    expect(mockEstado.updates).toHaveLength(1);
    const { row, filtros } = mockEstado.updates[0];
    expect(row.name).toBe('Ana Ferreira');
    expect(row).not.toHaveProperty('phone');
    expect(row).not.toHaveProperty('country_code');
    expect(row).not.toHaveProperty('language');
    expect(filtros).toEqual(expect.arrayContaining([['id', 'c1'], ['operator_id', 'op1']]));
    expect(mockEstado.inserts).toHaveLength(1);
    expect(mockEstado.inserts[0]).toMatchObject({ operator_id: 'op1', name: 'Rui Lopes', email: 'rui@novo.cv', phone: '+238 991', country_code: 'CV' });
  });

  it('cliente que ja existe com telefone e pais novos: actualiza esses campos', async () => {
    mockEstado.existentes = [{ id: 'c1', email: 'ana@turista.cv' }];
    await chamar(importarCsv, csv('first_name,last_name,email,phone,country_code,language\nAna,Ferreira,ana@turista.cv,+351 91,pt,\n'));
    expect(mockEstado.updates[0].row).toMatchObject({ phone: '+351 91', country_code: 'PT', language: 'pt' });
  });

  it('linhas sem email ou nome ficam de fora', async () => {
    const { corpo } = await chamar(importarCsv, csv('first_name,last_name,email\n,,x@y.cv\nAna,,\n'));
    expect(corpo.data).toEqual({ imported: 0, updated: 0, skipped: 2 });
  });
});

describe('editar cliente', () => {
  it('nome vazio recusado', async () => {
    const { status, corpo } = await chamar(actualizar, { body: { name: '   ' } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_NAME');
    expect(mockEstado.updates).toHaveLength(0);
  });

  it('pais que nao e codigo de 2 letras recusado', async () => {
    const { status, corpo } = await chamar(actualizar, { body: { country_code: 'Portugal' } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_COUNTRY');
  });

  it('preco acordado negativo recusado', async () => {
    const { status, corpo } = await chamar(actualizar, { body: { custom_price: -5 } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_AMOUNT');
  });

  it('pais vazio limpa o pais; nome e telefone gravados aparados', async () => {
    await chamar(actualizar, { body: { name: ' Ana Maria ', phone: ' +351 9 ', country_code: '' } });
    expect(mockEstado.updates[0].row).toMatchObject({ name: 'Ana Maria', phone: '+351 9', country_code: null });
  });
});
