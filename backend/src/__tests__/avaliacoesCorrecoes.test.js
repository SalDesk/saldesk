/* Verificacao das Avaliacoes (2026-12-17): servidor.
   Base de dados falsa: cada consulta fica registada (tabela, operacao, linha, filtros, select)
   e a resposta vem de estado.responder(consulta). */
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn(() => 'pt') }));
jest.mock('../helpers/bookingHelpers', () => ({}));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn() }));
jest.mock('../helpers/emailTemplates', () => ({}));
jest.mock('../controllers/vouchersController', () => ({}));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));

const estado = { consultas: [], responder: () => ({ data: null, error: null }) };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const q = { tabela, op: 'select', linha: null, filtros: [], sel: '', opcoes: null };
    const regista = (m) => (...a) => { q.filtros.push([m, ...a]); return q; };
    ['eq', 'neq', 'in', 'not', 'gte', 'lte', 'gt', 'lt', 'is', 'or', 'order', 'limit', 'range'].forEach((m) => { q[m] = regista(m); });
    q.select = jest.fn((s) => { if (q.op === 'select') q.sel = s; else q.selDepois = s; return q; });
    q.update = jest.fn((l) => { q.op = 'update'; q.linha = l; return q; });
    q.insert = jest.fn((l) => { q.op = 'insert'; q.linha = l; return q; });
    q.upsert = jest.fn((l, o) => { q.op = 'upsert'; q.linha = l; q.opcoes = o; return q; });
    const resolver = (modo) => {
      q.modo = modo;
      estado.consultas.push(q);
      return Promise.resolve(estado.responder(q) || { data: null, error: null });
    };
    q.single = jest.fn(() => resolver('single'));
    q.maybeSingle = jest.fn(() => resolver('maybeSingle'));
    q.then = (ok, ko) => resolver('lista').then(ok, ko);
    return q;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { enviarEmail } = require('../helpers/emailHelper');
const reviews = require('../controllers/reviewController');
const traveler = require('../controllers/travelerController');
const { enviarPedido, enviarPedidosAutomaticos } = require('../services/pedidoAvaliacaoService');
const { criarLinkAvaliacao } = require('../messaging/context');
const publico = require('../controllers/publicController');
const { nomePublico } = require('../helpers/nomePublico');

const FALHA = { data: null, error: { message: 'bd em baixo', code: 'XX000' } };
const TOKEN = 'c'.repeat(40);
const hojeCV = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Atlantic/Cape_Verde' });
const diaCV = (n) => { const d = new Date(`${hojeCV()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daqui = (dias) => new Date(Date.now() + dias * 86400000).toISOString();

function resFalso() {
  const res = { statusCode: 200, body: null };
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.json = jest.fn((b) => { res.body = b; return res; });
  return res;
}
async function chamar(fn, req) {
  const res = resFalso();
  const next = jest.fn();
  await fn(req, res, next);
  return { res, next };
}
const de = (tabela, op) => estado.consultas.filter((q) => q.tabela === tabela && (!op || q.op === op));
const temFiltro = (q, ...args) => q.filtros.some((f) => args.every((a, i) => f[i] === a));

const RESERVA = {
  id: 'r1', operator_id: 'op1', status: 'confirmed', source: 'public', customer_name: 'Ana Silva',
  customer_email: 'ana@exemplo.cv', customer_id: 'c1', customer_country: 'CV', check_out: diaCV(-1),
  units: { name: 'Buggy Tour' },
};

beforeEach(() => {
  estado.consultas = [];
  estado.responder = () => ({ data: null, error: null });
  enviarEmail.mockReset().mockResolvedValue();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { console.log.mockRestore(); console.error.mockRestore(); });

describe('nunca apagar uma avaliacao quando a base de dados falha', () => {
  it('pedido_com_leitura_falhada_nao_grava_nem_envia', async () => {
    estado.responder = (q) => (q.tabela === 'reviews' && q.op === 'select' ? FALHA : null);
    await expect(enviarPedido(RESERVA, { operadorId: 'op1' })).rejects.toBeTruthy();
    expect(de('reviews', 'upsert')).toHaveLength(0);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('tarefa_diaria_com_leitura_das_avaliacoes_falhada_nao_envia_nada', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reservations') return { data: [RESERVA], error: null };
      if (q.tabela === 'operators') return { data: [{ id: 'op1', plan_status: 'active', review_auto_request: true }], error: null };
      if (q.tabela === 'reviews') return FALHA;
      return null;
    };
    await expect(enviarPedidosAutomaticos(new Date())).rejects.toBeTruthy();
    expect(de('reviews', 'upsert')).toHaveLength(0);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('link_do_whatsapp_com_leitura_falhada_nao_grava', async () => {
    estado.responder = (q) => (q.tabela === 'reviews' && q.op === 'select' ? FALHA : null);
    await expect(criarLinkAvaliacao('op1', { id: 'r1' })).rejects.toBeTruthy();
    expect(de('reviews', 'upsert')).toHaveLength(0);
  });
});

describe('e-mail do pedido', () => {
  it('sai_com_o_nome_do_operador_e_as_respostas_vao_para_o_email_dele', async () => {
    await enviarPedido(RESERVA, { operadorId: 'op1', operador: { name: 'Logan Tours', email: 'logan@exemplo.cv' } });
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ fromName: 'Logan Tours', replyTo: 'logan@exemplo.cv' }));
  });

  it('sem_dados_do_operador_le_os_da_base_de_dados', async () => {
    estado.responder = (q) => (q.tabela === 'operators' ? { data: { name: 'Zy Tours', email: 'zy@exemplo.cv' }, error: null } : null);
    await enviarPedido(RESERVA, { operadorId: 'op1' });
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ fromName: 'Zy Tours', replyTo: 'zy@exemplo.cv' }));
  });

  it('o_modelo_com_cifrao_no_nome_nao_estraga_o_texto', async () => {
    await enviarPedido({ ...RESERVA, customer_name: 'Ana $& Silva' }, { operadorId: 'op1', operador: { name: 'X' } });
    expect(enviarEmail.mock.calls[0][0].text).toContain('Olá Ana $& Silva,');
  });
});

describe('pedido manual (POST /reviews/request)', () => {
  const pedir = (reserva) => {
    estado.responder = (q) => (q.tabela === 'reservations' ? { data: reserva, error: null } : null);
    return chamar(reviews.requestReview, { body: { reservation_id: 'r1' }, operator: { id: 'op1', name: 'Logan', email: 'l@x.cv' } });
  };

  it('recusa_reserva_cancelada_ou_por_confirmar', async () => {
    for (const status of ['cancelled', 'no_show', 'pending']) {
      estado.consultas = [];
      const { res } = await pedir({ ...RESERVA, status });
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe('INVALID_STATUS');
      expect(de('reviews')).toHaveLength(0);
    }
  });

  it('recusa_reserva_que_ainda_nao_terminou_mas_aceita_a_de_hoje', async () => {
    let { res } = await pedir({ ...RESERVA, check_out: diaCV(2) });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('BOOKING_NOT_ENDED');
    expect(enviarEmail).not.toHaveBeenCalled();
    ({ res } = await pedir({ ...RESERVA, check_out: hojeCV() }));
    expect(res.statusCode).toBe(200);
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ fromName: 'Logan', replyTo: 'l@x.cv' }));
  });

  it('erro_ao_ler_a_reserva_nao_e_reserva_nao_encontrada', async () => {
    estado.responder = (q) => (q.tabela === 'reservations' ? FALHA : null);
    const { res, next } = await chamar(reviews.requestReview, { body: { reservation_id: 'r1' }, operator: { id: 'op1' } });
    expect(next).toHaveBeenCalled();
    expect(res.statusCode).not.toBe(404);
  });
});

describe('modelo do e-mail (PUT /reviews/template)', () => {
  const MODELO = { subject_pt: 'Como correu?', subject_en: 'How was it?', body_pt: 'Olá {nome_cliente}\n{link_avaliacao}', body_en: 'Hi\n{link_avaliacao}' };
  const gravar = (body) => chamar(reviews.actualizarTemplate, { body, operator: { id: 'op1' } });

  it('recusa_assunto_ou_corpo_vazio', async () => {
    for (const campo of ['subject_pt', 'body_en']) {
      const { res } = await gravar({ ...MODELO, [campo]: '   ' });
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe('MISSING_FIELDS');
    }
    expect(de('review_request_templates', 'upsert')).toHaveLength(0);
  });

  it('recusa_corpo_sem_o_link_de_avaliacao', async () => {
    const { res } = await gravar({ ...MODELO, body_pt: 'Olá, obrigado!' });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('MISSING_REVIEW_LINK');
  });

  it('recusa_textos_demasiado_longos_ou_que_nao_sao_texto', async () => {
    let { res } = await gravar({ ...MODELO, subject_en: 'a'.repeat(201) });
    expect(res.body.code).toBe('TOO_LONG');
    ({ res } = await gravar({ ...MODELO, body_pt: `{link_avaliacao}${'a'.repeat(5000)}` }));
    expect(res.body.code).toBe('TOO_LONG');
    ({ res } = await gravar({ ...MODELO, subject_pt: 42 }));
    expect(res.statusCode).toBe(400);
    expect(de('review_request_templates', 'upsert')).toHaveLength(0);
  });

  it('modelo_valido_grava_com_espacos_aparados', async () => {
    estado.responder = (q) => (q.op === 'upsert' ? { data: q.linha, error: null } : null);
    const { res } = await gravar({ ...MODELO, subject_pt: '  Como correu?  ' });
    expect(res.statusCode).toBe(200);
    expect(de('review_request_templates', 'upsert')[0].linha).toMatchObject({ operator_id: 'op1', subject_pt: 'Como correu?' });
  });

  it('erro_ao_ler_o_modelo_nao_devolve_o_texto_por_omissao', async () => {
    estado.responder = () => FALHA;
    const { res, next } = await chamar(reviews.obterTemplate, { operator: { id: 'op1' } });
    expect(next).toHaveBeenCalled();
    expect(res.body).toBeNull();
  });
});

describe('envio publico pelo link (POST /reviews/submit)', () => {
  const linhaDoToken = { id: 'rv1', token_expires_at: daqui(5) };

  it('token_que_nao_e_texto_ou_com_formato_estranho_nem_chega_a_base_de_dados', async () => {
    for (const token of [{ $ne: null }, ['x'], 'x; drop']) {
      const { res } = await chamar(reviews.submitReview, { body: { token, rating: 5 } });
      expect(res.statusCode).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    expect(estado.consultas).toHaveLength(0);
  });

  it('so_grava_se_o_token_ainda_la_estiver_e_dois_envios_seguidos_nao_contam_duas_vezes', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reviews' && q.op === 'select') return { data: linhaDoToken, error: null };
      if (q.tabela === 'reviews' && q.op === 'update') return { data: null, error: null }; // outro envio ganhou
      return null;
    };
    const { res } = await chamar(reviews.submitReview, { body: { token: TOKEN, rating: 5 } });
    const upd = de('reviews', 'update')[0];
    expect(temFiltro(upd, 'eq', 'review_token', TOKEN)).toBe(true);
    expect(res.statusCode).toBe(404);
    expect(de('notifications')).toHaveLength(0);
  });

  it('resposta_nao_devolve_ids_internos_e_a_notificacao_diz_1_estrela', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reviews' && q.op === 'select') return { data: linhaDoToken, error: null };
      if (q.tabela === 'reviews' && q.op === 'update') return { data: { id: 'rv1', operator_id: 'op1', staff_id: null, customer_id: 'c1', rating: 1, comment: null }, error: null };
      return { data: null, error: null };
    };
    const { res } = await chamar(reviews.submitReview, { body: { token: TOKEN, rating: 1 } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual({ rating: 1, comment: null });
    expect(de('notifications', 'insert')[0].linha.content).toBe('Nova avaliação de 1 estrela recebida');
  });

  it('a_notificacao_vem_na_lingua_do_operador', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reviews' && q.op === 'select') return { data: linhaDoToken, error: null };
      if (q.tabela === 'reviews' && q.op === 'update') return { data: { id: 'rv1', operator_id: 'op1', staff_id: null, customer_id: 'c1', rating: 4, comment: null }, error: null };
      if (q.tabela === 'operators') return { data: { language: 'en' }, error: null };
      return { data: null, error: null };
    };
    await chamar(reviews.submitReview, { body: { token: TOKEN, rating: 4 } });
    expect(de('notifications', 'insert')[0].linha.content).toBe('New 4-star review received');
  });
});

describe('resposta do operador (PUT /reviews/:id/reply)', () => {
  const responder = (reply_text) => chamar(reviews.reply, { params: { id: 'rv1' }, body: { reply_text }, operator: { id: 'op1' } });

  it('apara_os_espacos_e_recusa_vazio_ou_longo', async () => {
    let { res } = await responder('   ');
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('MISSING_FIELDS');
    ({ res } = await responder('a'.repeat(1001)));
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('TOO_LONG');
    expect(de('reviews', 'update')).toHaveLength(0);
  });

  it('so_responde_a_avaliacoes_dadas_e_devolve_o_cartao_completo', async () => {
    estado.responder = (q) => (q.op === 'update' ? { data: { id: 'rv1', reply_text: 'Obrigado', customers: { name: 'Ana' }, reservations: { units: { id: 'u1', name: 'Buggy' } } }, error: null } : null);
    const { res } = await responder('  Obrigado  ');
    const upd = de('reviews', 'update')[0];
    expect(upd.linha.reply_text).toBe('Obrigado');
    expect(temFiltro(upd, 'eq', 'operator_id', 'op1')).toBe(true);
    expect(temFiltro(upd, 'not', 'rating', 'is', null)).toBe(true);
    expect(upd.selDepois).toMatch(/units\(id, name\)/);
    expect(upd.selDepois).toMatch(/customers\(/);
    expect(res.body.data.reservations.units.name).toBe('Buggy');
  });
});

describe('lista do operador (GET /reviews)', () => {
  it('traz_o_id_do_servico_e_o_nome_da_reserva_para_o_filtro_e_o_cliente_sem_ficha', async () => {
    estado.responder = () => ({ data: [], error: null });
    await chamar(reviews.listar, { query: {}, operator: { id: 'op1' } });
    expect(de('reviews')[0].sel).toMatch(/units\(id, name\)/);
    expect(de('reviews')[0].sel).toMatch(/customer_name/);
  });

  it('nota_minima_invalida_e_recusada', async () => {
    const { res } = await chamar(reviews.listar, { query: { min_rating: 'abc' }, operator: { id: 'op1' } });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('INVALID_VALUE');
  });
});

describe('pedidos por responder (GET /reviews/requests)', () => {
  it('lista_os_pedidos_abertos_com_a_data_do_pedido_e_nunca_o_link', async () => {
    estado.responder = () => ({
      data: [{ reservation_id: 'r1', token_expires_at: '2026-12-31T10:00:00.000Z', review_token: TOKEN }],
      error: null,
    });
    const { res } = await chamar(reviews.pedidosAbertos, { operator: { id: 'op1' } });
    const q = de('reviews')[0];
    expect(temFiltro(q, 'eq', 'operator_id', 'op1')).toBe(true);
    expect(temFiltro(q, 'is', 'rating', null)).toBe(true);
    expect(res.body.data).toEqual([{ reservation_id: 'r1', requested_at: '2026-12-01T10:00:00.000Z', expires_at: '2026-12-31T10:00:00.000Z' }]);
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
  });
});

describe('link publico (GET /reviews/token/:token)', () => {
  it('erro_da_base_de_dados_nao_diz_que_o_link_e_invalido', async () => {
    estado.responder = () => FALHA;
    const { res, next } = await chamar(reviews.tokenInfo, { params: { token: TOKEN } });
    expect(next).toHaveBeenCalled();
    expect(res.body).toBeNull();
  });
});

describe('avaliacao pela area do viajante', () => {
  const pedido = (over = {}) => ({
    params: { reservationId: 'r1' }, body: { rating: 4, comment: ' Bom ' },
    traveler: { email: 'ana@exemplo.cv', email_verificado: true }, ...over,
  });
  const reserva = { id: 'r1', operator_id: 'op1', customer_id: 'c1', customer_email: 'ana@exemplo.cv', status: 'confirmed', check_out: diaCV(-2) };

  it('liga_ao_cliente_avisa_o_operador_e_nao_devolve_ids', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reservations') return { data: reserva, error: null };
      if (q.tabela === 'reviews' && q.op === 'select') return { data: null, error: null };
      if (q.tabela === 'reviews' && q.op === 'insert') return { data: { id: 'rv9', operator_id: 'op1', reservation_id: 'r1', ...q.linha }, error: null };
      return { data: null, error: null };
    };
    const { res } = await chamar(traveler.submitReview, pedido());
    expect(res.statusCode).toBe(201);
    expect(de('reviews', 'insert')[0].linha).toMatchObject({ customer_id: 'c1', rating: 4, comment: 'Bom' });
    expect(de('notifications', 'insert')[0].linha).toMatchObject({ operator_id: 'op1', notification_type: 'new_review', link: '/avaliacoes' });
    expect(res.body.data).toEqual({ rating: 4, comment: 'Bom' });
  });

  it('a_notificacao_ao_operador_vem_na_lingua_dele', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reservations') return { data: reserva, error: null };
      if (q.tabela === 'reviews' && q.op === 'select') return { data: null, error: null };
      if (q.tabela === 'reviews' && q.op === 'insert') return { data: { id: 'rv9', operator_id: 'op1', reservation_id: 'r1', ...q.linha }, error: null };
      if (q.tabela === 'operators') return { data: { language: 'nl' }, error: null };
      return { data: null, error: null };
    };
    await chamar(traveler.submitReview, pedido());
    expect(de('notifications', 'insert')[0].linha.content).toBe('Nieuwe beoordeling van 4 sterren ontvangen');
  });

  it('dois_envios_ao_mesmo_tempo_dao_409_e_nao_500', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reservations') return { data: reserva, error: null };
      if (q.tabela === 'reviews' && q.op === 'select') return { data: null, error: null };
      if (q.tabela === 'reviews' && q.op === 'insert') return { data: null, error: { code: '23505', message: 'duplicate key' } };
      return null;
    };
    const { res } = await chamar(traveler.submitReview, pedido());
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ALREADY_REVIEWED');
  });

  it('pedido_por_responder_so_e_actualizado_se_ainda_nao_tiver_nota', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'reservations') return { data: reserva, error: null };
      if (q.tabela === 'reviews' && q.op === 'select') return { data: { id: 'rv1', rating: null }, error: null };
      if (q.tabela === 'reviews' && q.op === 'update') return { data: null, error: null };
      return null;
    };
    const { res } = await chamar(traveler.submitReview, pedido());
    expect(temFiltro(de('reviews', 'update')[0], 'is', 'rating', null)).toBe(true);
    expect(res.statusCode).toBe(409);
  });
});

describe('nome do cliente nas paginas publicas', () => {
  it('nomePublico_mostra_primeiro_nome_e_inicial', () => {
    expect(nomePublico('Ana Maria Silva')).toBe('Ana S.');
    expect(nomePublico('  ana  ')).toBe('Ana');
    expect(nomePublico('joão  de souza')).toBe('João S.');
    expect(nomePublico('')).toBeNull();
    expect(nomePublico(null)).toBeNull();
  });

  it('avaliacoes_do_operador_sem_nome_completo_e_sem_pedidos_por_responder', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'operators') return { data: { id: 'op1' }, error: null };
      if (q.tabela === 'reviews') return { data: [{ id: 'rv1', rating: 5, comment: 'Top', customer_id: 'c1', reservations: { customer_name: 'Rui Lopes' } }], error: null };
      if (q.tabela === 'customers') return { data: [{ id: 'c1', name: 'Ana Maria Silva', country_code: 'CV' }], error: null };
      return null;
    };
    const { res } = await chamar(publico.slugReviews, { params: { slug: 'logan' } });
    expect(res.body.data[0].author_name).toBe('Ana S.');
    expect(temFiltro(de('reviews')[0], 'not', 'rating', 'is', null)).toBe(true);
  });

  it('sem_ficha_de_cliente_usa_o_nome_da_reserva', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'operators') return { data: { id: 'op1' }, error: null };
      if (q.tabela === 'reviews') return { data: [{ id: 'rv1', rating: 5, comment: 'Top', customer_id: null, reservations: { customer_name: 'Rui Lopes' } }], error: null };
      return { data: [], error: null };
    };
    const { res } = await chamar(publico.slugReviews, { params: { slug: 'logan' } });
    expect(res.body.data[0].author_name).toBe('Rui L.');
  });

  it('GET_reviews_public_slug_deixa_de_usar_o_filtro_invalido', async () => {
    estado.responder = (q) => {
      if (q.tabela === 'operators') return { data: { id: 'op1' }, error: null };
      if (q.tabela === 'reviews') return { data: [{ rating: 5, comment: 'Top', customers: { name: 'Ana Silva', country_code: 'CV' } }], error: null };
      return null;
    };
    const { res } = await chamar(reviews.publicReviews, { params: { slug: 'logan' } });
    const q = de('reviews')[0];
    expect(q.filtros.some((f) => f[0] === 'not' && f[2] === 'not.is')).toBe(false);
    expect(res.statusCode).toBe(200);
    expect(res.body.data[0].author_name).toBe('Ana S.');
    expect(res.body.data[0].customers).toBeUndefined();
  });
});
