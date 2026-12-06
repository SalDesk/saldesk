/* Discover: pesquisa com virgula ou parenteses nao pode partir o filtro (erro 500). */
const filtros = [];

jest.mock('../config/supabase', () => {
  function construir() {
    const b = {};
    ['select', 'order', 'in', 'limit', 'gte', 'lte', 'lt', 'gt', 'neq', 'not', 'eq'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.or = jest.fn((f) => { filtros.push(f); return b; });
    b.maybeSingle = jest.fn(() => Promise.resolve({ data: null, error: null }));
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve({ data: [], error: null }).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn(() => construir()) } };
});
jest.mock('../helpers/customerHelper', () => ({}));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn(() => 'pt') }));
jest.mock('../helpers/emailTemplates', () => ({}));
jest.mock('../controllers/vouchersController', () => ({}));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn() }));

const { discover } = require('../controllers/publicController');

it('a pesquisa vai entre aspas em nome e descricao', async () => {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await discover({ query: { search: 'Buggy (Sal), Santa Maria' } }, res, next);
  expect(filtros[0]).toBe('name.ilike."%Buggy (Sal), Santa Maria%",description.ilike."%Buggy (Sal), Santa Maria%"');
});
