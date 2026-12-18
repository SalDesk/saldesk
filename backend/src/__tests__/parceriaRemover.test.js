/* eliminar parceria: aceite/pendente apagam os dois lados; recusada so a propria linha. */
const estado = { linha: null, deletes: [], inserts: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const eqs = [];
    let apagar = false;
    const b = {};
    b.select = jest.fn(() => b);
    b.delete = jest.fn(() => { apagar = true; return b; });
    b.eq = jest.fn((c, v) => { eqs.push([c, v]); return b; });
    b.maybeSingle = jest.fn(() => Promise.resolve({ data: estado.linha, error: null }));
    b.insert = jest.fn((row) => { estado.inserts.push({ tabela, row }); return Promise.resolve({ error: null }); });
    b.then = (ok, ko) => {
      if (apagar) estado.deletes.push({ tabela, eqs });
      return Promise.resolve({ error: null }).then(ok, ko);
    };
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { eliminar } = require('../controllers/partnersController');

async function chamar() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await eliminar({ params: { id: 'p1' }, operator: { id: 'op1', name: 'Teste A' } }, res, next);
  return { res, next };
}

describe('eliminar parceria', () => {
  beforeEach(() => { estado.deletes.length = 0; estado.inserts.length = 0; });

  it('remover parceria aceite apaga as duas linhas e avisa o outro lado', async () => {
    estado.linha = { status: 'accepted', partnership_group_id: 'g1', partner_operator_id: 'op2' };
    await chamar();
    expect(estado.deletes).toHaveLength(1);
    expect(estado.deletes[0].eqs).toEqual([['partnership_group_id', 'g1']]);
    expect(estado.inserts).toEqual([{ tabela: 'notifications', row: {
      operator_id: 'op2', notification_type: 'partnership_ended', content: 'Teste A terminou a parceria', link: '/parcerias',
    } }]);
  });

  it('o aviso de fim de parceria vem na lingua do outro operador', async () => {
    estado.linha = { status: 'accepted', partnership_group_id: 'g1', partner_operator_id: 'op2', language: 'de' };
    await chamar();
    expect(estado.inserts[0].row.content).toBe('Teste A hat die Partnerschaft beendet');
  });

  it('remover parceria recusada so apaga a propria linha', async () => {
    estado.linha = { status: 'declined', partnership_group_id: 'g1', partner_operator_id: 'op2' };
    await chamar();
    expect(estado.deletes[0].eqs).toEqual([['id', 'p1'], ['operator_id', 'op1']]);
    expect(estado.inserts).toHaveLength(0);
  });

  it('remover pedido pendente continua a apagar as duas', async () => {
    estado.linha = { status: 'pending', partnership_group_id: 'g1', partner_operator_id: 'op2' };
    await chamar();
    expect(estado.deletes[0].eqs).toEqual([['partnership_group_id', 'g1']]);
    expect(estado.inserts).toHaveLength(0);
  });
});
