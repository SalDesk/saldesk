/* GET /public/:slug/units/:unitId diz se a actividade tem locais de recolha (data.unit.has_pickups). */
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../config/supabase', () => {
  const bd = require('./apoio/bdMemoria').criarBd();
  return { supabaseAdmin: bd.supabaseAdmin, bd };
});

const { bd } = require('../config/supabase');
const { chamar } = require('./apoio/bdMemoria');
const { getUnit } = require('../controllers/publicController');

const ligado = (id, unitId, pontoId, extra = {}) => ({ id, operator_id: 'op1', unit_id: unitId, pickup_point_id: pontoId, active: true, ...extra });

let log;
beforeEach(() => {
  log = jest.spyOn(console, 'error').mockImplementation(() => {});
  bd.repor({
    operators: [{ id: 'op1', slug: 'demo', name: 'Sal Aventura', operator_type: 'activity', onboarding_complete: true, plan_status: 'active' }],
    units: ['u1', 'u2', 'u3', 'u4'].map((id) => ({ id, operator_id: 'op1', name: `Passeio ${id}`, status: 'active', description: '{}' })),
    pickup_points: [{ id: 'A', operator_id: 'op1', active: true }, { id: 'B', operator_id: 'op1', active: false }],
    unit_pickups: [
      ligado('1', 'u1', 'B'), ligado('2', 'u1', 'A'), ligado('3', 'u2', 'A', { active: false }), ligado('4', 'u3', 'B'),
      ligado('5', 'u4', 'A', { operator_id: 'op2' }),
    ],
    reservations: [],
  });
});
afterEach(() => log.mockRestore());

const abrir = async (unitId) => {
  const r = await chamar(getUnit, { params: { slug: 'demo', unitId } });
  expect(r.status).toBe(200);
  return r.corpo.data.unit;
};

describe('has_pickups', () => {
  it.each([
    ['ligacao activa a um local activo', 'u1', true], ['ligacao inactiva', 'u2', false],
    ['local inactivo', 'u3', false], ['ligacao de outro operador', 'u4', false],
  ])('%s: %s -> %s', async (_n, unitId, esperado) => {
    expect((await abrir(unitId)).has_pickups).toBe(esperado);
  });

  it('se a leitura falhar, a pagina abre sem o campo e o erro fica no log', async () => {
    bd.gancho = ({ tabela }) => (tabela === 'unit_pickups' ? { message: 'sem ligacao' } : null);
    expect(await abrir('u1')).not.toHaveProperty('has_pickups');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('recolha'), 'sem ligacao');
  });

  it('so nas actividades: num hotel nao ha campo', async () => {
    bd.tabelas.operators[0].operator_type = 'hotel';
    expect(await abrir('u1')).not.toHaveProperty('has_pickups');
  });
});
