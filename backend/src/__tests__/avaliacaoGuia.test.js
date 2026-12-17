/* Avaliacao ligada ao guia da reserva (decisao do dono 2026-12-17): quando o cliente avalia, a avaliacao
   fica com o guia atribuido a reserva e a media do guia recalcula-se sobre todas as avaliacoes dele. */
const estado = { consultas: [], responder: () => null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const q = { tabela, op: 'select', linha: null, filtros: [], sel: '' };
    const regista = (m) => (...a) => { q.filtros.push([m, ...a]); return q; };
    ['eq', 'neq', 'in', 'not', 'is', 'order', 'limit'].forEach((m) => { q[m] = regista(m); });
    q.select = jest.fn((s) => { if (q.op === 'select') q.sel = s; return q; });
    q.update = jest.fn((l) => { q.op = 'update'; q.linha = l; return q; });
    q.insert = jest.fn((l) => { q.op = 'insert'; q.linha = l; return q; });
    const resolver = () => { estado.consultas.push(q); return Promise.resolve(estado.responder(q) || { data: null, error: null }); };
    q.single = jest.fn(resolver);
    q.maybeSingle = jest.fn(resolver);
    q.then = (ok, ko) => resolver().then(ok, ko);
    return q;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});
jest.mock('../services/pedidoAvaliacaoService', () => ({ enviarPedido: jest.fn() }));

const { ligarAoGuia } = require('../helpers/avaliacaoGuia');
const reviews = require('../controllers/reviewController');
const traveler = require('../controllers/travelerController');

const de = (tabela, op) => estado.consultas.filter((q) => q.tabela === tabela && (!op || q.op === op));
const temFiltro = (q, ...args) => q.filtros.some((f) => args.every((a, i) => f[i] === a));
const TOKEN = 'd'.repeat(40);
const daqui = (dias) => new Date(Date.now() + dias * 86400000).toISOString();

/* job_assignments devolve o guia; reviews (select das notas do guia) devolve as notas */
function bd({ guia = 's1', notas = [{ rating: 5 }, { rating: 4 }, { rating: 4 }], extra = () => null } = {}) {
  estado.responder = (q) => {
    const r = extra(q);
    if (r) return r;
    if (q.tabela === 'job_assignments') return { data: guia ? [{ staff_id: guia }] : [], error: null };
    if (q.tabela === 'reviews' && q.op === 'select' && temFiltro(q, 'eq', 'staff_id', guia)) return { data: notas, error: null };
    return { data: null, error: null };
  };
}

beforeEach(() => {
  estado.consultas = [];
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => console.error.mockRestore());

describe('ligarAoGuia', () => {
  it('liga_a_avaliacao_ao_guia_e_recalcula_a_media_sobre_todas_as_dele', async () => {
    bd();
    await ligarAoGuia({ id: 'rv1', reservation_id: 'r1' });
    const atrib = de('job_assignments')[0];
    expect(temFiltro(atrib, 'eq', 'reservation_id', 'r1')).toBe(true);
    expect(temFiltro(atrib, 'eq', 'role', 'guide')).toBe(true);
    expect(temFiltro(atrib, 'neq', 'status', 'cancelled')).toBe(true);
    const ligacao = de('reviews', 'update')[0];
    expect(ligacao.linha).toEqual({ staff_id: 's1' });
    expect(temFiltro(ligacao, 'eq', 'id', 'rv1')).toBe(true);
    const media = de('staff', 'update')[0];
    expect(media.linha).toEqual({ average_rating: 4.33 });
    expect(temFiltro(media, 'eq', 'id', 's1')).toBe(true);
  });

  it('sem_guia_atribuido_nao_mexe_em_nada', async () => {
    bd({ guia: null });
    await ligarAoGuia({ id: 'rv1', reservation_id: 'r1' });
    expect(de('reviews', 'update')).toHaveLength(0);
    expect(de('staff', 'update')).toHaveLength(0);
  });

  it('uma_falha_nunca_rebenta_quem_chama', async () => {
    estado.responder = () => ({ data: null, error: { message: 'bd em baixo' } });
    await expect(ligarAoGuia({ id: 'rv1', reservation_id: 'r1' })).resolves.toBeUndefined();
    expect(de('staff', 'update')).toHaveLength(0);
  });
});

describe('quem avalia liga ao guia', () => {
  it('avaliacao_pelo_link_fica_com_o_guia', async () => {
    bd({
      notas: [{ rating: 5 }, { rating: 3 }],
      extra: (q) => {
        if (q.tabela === 'reviews' && q.op === 'select' && temFiltro(q, 'eq', 'review_token', TOKEN)) return { data: { id: 'rv1', token_expires_at: daqui(3) }, error: null };
        if (q.tabela === 'reviews' && q.op === 'update' && q.linha.rating) return { data: { id: 'rv1', reservation_id: 'r1', operator_id: 'op1', rating: 3, comment: null }, error: null };
        return null;
      },
    });
    const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
    await reviews.submitReview({ body: { token: TOKEN, rating: 3, staff_id: 'outro' } }, res, jest.fn());
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: { rating: 3, comment: null } }));
    expect(de('reviews', 'update').map((q) => q.linha)).toContainEqual({ staff_id: 's1' });
    expect(de('staff', 'update')[0].linha).toEqual({ average_rating: 4 });
  });

  it('avaliacao_pela_area_do_viajante_fica_com_o_guia', async () => {
    const ontem = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    bd({
      extra: (q) => {
        if (q.tabela === 'reservations') return { data: { id: 'r1', operator_id: 'op1', customer_id: null, customer_email: 'a@b.cv', status: 'confirmed', check_out: ontem }, error: null };
        if (q.tabela === 'reviews' && q.op === 'select' && temFiltro(q, 'eq', 'reservation_id', 'r1')) return { data: null, error: null };
        if (q.tabela === 'reviews' && q.op === 'insert') return { data: { id: 'rv7', reservation_id: 'r1', rating: 5, comment: null }, error: null };
        return null;
      },
    });
    const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
    await traveler.submitReview({ params: { reservationId: 'r1' }, body: { rating: 5 }, traveler: { email: 'a@b.cv', email_verificado: true } }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: { rating: 5, comment: null } }));
    expect(de('reviews', 'update').map((q) => q.linha)).toContainEqual({ staff_id: 's1' });
    expect(de('staff', 'update')).toHaveLength(1);
  });
});
