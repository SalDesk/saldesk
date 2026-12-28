const { supabaseAdmin } = require('../config/supabase');
const { estadoInicialReserva } = require('../helpers/politicaOperador');
const { criarNotificacaoViajante } = require('../helpers/travelerNotificationHelper');
const { frontendBase } = require('../utils/urls');
const { verificarDisponibilidade, calcularPreco, verificarDisponibilidadeMesa, listarMesasDisponiveis, DEFAULT_SEATING_MINUTES, parseUnitMeta, verificarDisponibilidadeSlot, listarSlotsComDisponibilidade, calcularPrecoPrivado, temPrecoPrivadoConfigurado, precoActividade, slotJaComecou, diasLivresDoMes, perdeuOLugar, verificarLugarDia, normalizarHora } = require('../helpers/bookingHelpers');
const { obterOuCriarSaida, saidasEmLote, erroDeLugar, pickupsDaActividade, resolverPickup, basePickup, pickupTemLugar, ERROS_PICKUP } = require('../helpers/saidas');
const { obterOuCriarCliente, procurarClientePorEmail } = require('../helpers/customerHelper');
const chatSessao = require('../helpers/chatPublicoSessao');
const { enviarEmail } = require('../helpers/emailHelper');
const { detectarIdioma } = require('../helpers/languageHelper');
const { confirmacaoClienteEmail, notificacaoOperadorEmail } = require('../helpers/emailTemplates');
const { registarUsoVoucher } = require('./vouchersController');
const { escolherDesconto } = require('../helpers/descontoActividade');
const { opcoesDaActividade, nomeOpcao, linhasNotasOpcao } = require('../helpers/opcoesActividade');
const { avisarNovaReserva } = require('../helpers/avisosReserva');
const { criarAviso } = require('../helpers/textosAvisos');
const { eMetodoCartao, fimDaRetencao, reservasRecentesDoCliente, classificarRecentes } = require('../helpers/lugarRetido');
const { encontrarAfiliadoActivo } = require('./affiliatesController');
const { getDiscoverCatalog } = require('../services/discoverCatalogService');
const { notifyOperator, notifyStaff } = require('../services/pushService');
const { avisarGyg } = require('../services/gygAviso');

/* Avisa por push os colaboradores activos do restaurante (empregados de sala, cozinha).
   Nunca faz falhar o pedido do cliente: erros so ficam registados. */
async function avisarColaboradores(operatorId, payload) {
  try {
    const { data: colegas, error } = await supabaseAdmin
      .from('staff')
      .select('id, push_subscription')
      .eq('operator_id', operatorId)
      .eq('status', 'active')
      .not('push_subscription', 'is', null);
    if (error) throw error;
    await Promise.all((colegas || []).map((c) => notifyStaff(c, payload).catch(() => {})));
  } catch (err) {
    console.error('[Pedidos] Falha a avisar os colaboradores:', err.message);
  }
}
const { emitToOperator } = require('../services/socketService');
const { validarConfig, deveResponder, textoDaResposta, JANELA_SILENCIO_HORAS } = require('../helpers/chatAutoReply');
const { filtroOrIlike } = require('../helpers/pesquisaTexto');
const { validarDatasEstadia, precoEstadia, dataValida } = require('../helpers/reservaEstadia');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');
const { nomePublico } = require('../helpers/nomePublico');
const {
  CAMPOS_PLANO, reservasAbertas, RESPOSTA_RESERVAS_FECHADAS, semCamposPlano, emailValido, pessoasValidas,
  servicoMaisReservado,
} = require('../helpers/reservaPublica');
const { CAMPOS_CREDENCIAIS, separarCredenciais, metodosDisponiveis, metodoIndisponivel, RESPOSTA_METODO_INDISPONIVEL } = require('../helpers/metodosPagamento');

/* Numeros reais para a pagina publica: visitas de hoje (page_views desde a meia-noite de Cabo
   Verde, UTC-1) e servico mais reservado nos ultimos 90 dias (sem canceladas nem pendentes).
   Substituem o contador e o "Mais Popular" que eram inventados no ecra. Nunca impedem a pagina
   de abrir: um numero que falhe fica de fora. */
async function numerosDaPagina(operatorId, unitIds) {
  const stats = {};
  try {
    const { count, error } = await supabaseAdmin
      .from('page_views')
      .select('id', { count: 'exact', head: true })
      .eq('operator_id', operatorId)
      .gte('created_at', `${hojeCaboVerde()}T00:00:00-01:00`);
    if (!error && Number.isFinite(count)) stats.views_today = count;
  } catch { /* sem contador */ }
  try {
    const desde = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseAdmin
      .from('reservations')
      .select('unit_id')
      .eq('operator_id', operatorId)
      .gte('created_at', desde)
      .not('status', 'in', '(cancelled,pending)');
    if (!error) {
      const popular = servicoMaisReservado(data || [], unitIds);
      if (popular) stats.popular_unit_id = popular;
    }
  } catch { /* sem selo */ }
  return stats;
}

/* O operador como a pagina publica o ve: sem os campos da subscricao nem as credenciais de
   pagamento; com booking_open e payment_methods (PayPal/Vinti4 so quando configurados) */
function paraPaginaPublica(operator) {
  const { operador, metodos } = separarCredenciais(semCamposPlano(operator));
  return { ...operador, booking_open: reservasAbertas(operator), payment_methods: metodos };
}

async function getOperador(req, res, next) {
  try {
    const { data: operator, error } = await supabaseAdmin
      .from('operators')
      .select(`id, name, slug, operator_type, email, phone, whatsapp, address, logo_url, cover_images, business_name, tagline, description, onboarding_complete, currency, page_config, island_id, islands(name, slug, airport_code), cancellation_policy_pt, cancellation_policy_en, brand_color, free_cancellation_hours, auto_confirm_bookings, ${CAMPOS_PLANO}, ${CAMPOS_CREDENCIAIS}`)
      .eq('slug', req.params.slug)
      .eq('onboarding_complete', true)
      .single();

    if (error || !operator) {
      return res.status(404).json({ error: 'Página não encontrada', code: 'NOT_FOUND' });
    }

    // custom_faqs é uma feature incompleta — coluna pode não existir ainda
    const { data: faqRow } = await supabaseAdmin
      .from('operators')
      .select('custom_faqs')
      .eq('id', operator.id)
      .single();
    if (faqRow?.custom_faqs) operator.custom_faqs = faqRow.custom_faqs;

    const { data: units } = await supabaseAdmin
      .from('units')
      .select('id, name, description, unit_type, base_price, price_unit, duration_minutes, capacity, images, created_at, pricing_rules(*)')
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .order('name');

    const stats = await numerosDaPagina(operator.id, Array.isArray(units) ? units.map((u) => u.id) : []);

    /* A pagina fica visivel com a subscricao inactiva; so as reservas fecham */
    return res.json({
      data: { operator: paraPaginaPublica(operator), units: units || [], stats },
      message: 'Operador encontrado'
    });
  } catch (err) {
    next(err);
  }
}

/* Alimenta "Visitas ao perfil"/"Cliques no link" na tab Estatisticas do
   Marketing (frontend/src/pages/Marketing.jsx) -- nao existia nenhuma
   instrumentacao de visitas em lado nenhum do codigo, a tab ficava sempre
   a 0 em silencio. ref distingue trafego do QR code / widget embebivel
   (ambos ja construidos) do trafego organico (sem ref). Nunca bloqueia nem
   falha visivelmente ao cliente -- e so telemetria. */
async function trackView(req, res) {
  try {
    const ref = typeof req.body?.ref === 'string' ? req.body.ref.slice(0, 20) : null;
    const { data: operator } = await supabaseAdmin
      .from('operators').select('id').eq('slug', req.params.slug).maybeSingle();
    if (operator) {
      supabaseAdmin.from('page_views').insert({ operator_id: operator.id, ref }).then(() => {});
    }
  } catch { /* telemetria -- nunca falha visivelmente */ }
  return res.status(204).end();
}

async function verificarDisponibilidadePublica(req, res, next) {
  try {
    const { unitId, checkIn, checkOut, date } = req.query;

    // Suporta data única (activities/restaurants) ou intervalo (hotel-style)
    const effectiveCheckIn  = checkIn  || date;
    const effectiveCheckOut = checkOut || date;

    if (!unitId || !effectiveCheckIn) {
      return res.status(400).json({ error: 'unitId e data são obrigatórios', code: 'MISSING_FIELDS' });
    }
    if (effectiveCheckOut && effectiveCheckOut < effectiveCheckIn) {
      return res.status(400).json({ error: 'Checkout deve ser posterior ao check-in', code: 'INVALID_DATES' });
    }

    /* So unidades do operador do :slug */
    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, operator_type')
      .eq('slug', req.params.slug)
      .eq('onboarding_complete', true)
      .maybeSingle();
    if (!operator) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('*, pricing_rules(*)')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .single();

    if (!unit) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const co = effectiveCheckOut || effectiveCheckIn;
    /* Actividades: a mesma regra do calendario da pagina (diasLivresDoMes) -- com horarios ha
       vagas enquanto algum horario tiver lugar; sem horarios, enquanto a soma de pessoas do dia
       nao chegar a capacidade (uma reserva privada ocupa o dia inteiro). Dias passados
       nunca estao livres. Os outros tipos mantem a regra das datas (e contam os retidos da GYG). */
    let disponivel;
    if (operator.operator_type === 'activity') {
      if (!dataValida(effectiveCheckIn)) {
        return res.status(400).json({ error: 'Data inválida', code: 'INVALID_DATES' });
      }
      const mes = await diasLivresDoMes(supabaseAdmin, unit, parseUnitMeta(unit), { month: effectiveCheckIn.slice(0, 7), agora: new Date() });
      disponivel = !!mes.days[effectiveCheckIn];
    } else {
      disponivel = effectiveCheckIn >= hojeCaboVerde()
        && await verificarDisponibilidade(supabaseAdmin, unitId, effectiveCheckIn, co, null, { comHolds: true });
    }

    /* Mesma convencao das restantes correcoes ao motor de precos: calcularPreco
       e por noite/dia (hotel, rent-a-car), reservas de um so dia (tours/
       actividades) ficariam sempre a 0. Isto e so uma pre-visualizacao sem
       numero de pessoas ainda escolhido (nenhum caller envia guests aqui),
       por isso mostra o preco base de 1 unidade -- consistente com o "A
       partir de €X" ja usado no resto do catalogo publico. */
    const { total, dias } = effectiveCheckIn === co
      ? { total: Math.round(Number(unit.base_price || 0) * 100) / 100, dias: 1 }
      : calcularPreco(unit, effectiveCheckIn, co);

    return res.json({
      data: { disponivel, total_price: total, dias: dias || 1 },
      message: disponivel ? 'Disponível' : 'Indisponível'
    });
  } catch (err) {
    next(err);
  }
}

/* ─── Disponibilidade por slot de hora (actividades/tours com horarios
   configurados, TourForm's TimeSlotsEditor) — devolve lugares restantes em
   cada slot, nunca so um booleano, para o selector desactivar slots ja
   esgotados sem inventar disponibilidade. Unidades sem time_slots definido
   continuam com o fluxo antigo (verificarDisponibilidadePublica). Com saidas,
   privateMax e o maior grupo privado que cabe em cada horario. So
   responde por unidades do operador do :slug (como getAvailabilityMonth). ─── */
async function getSlotAvailability(req, res, next) {
  try {
    const { slug, unitId } = req.params;
    const { date } = req.query;
    if (!date) {
      return res.status(400).json({ error: 'Data é obrigatória', code: 'MISSING_FIELDS' });
    }

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .maybeSingle();
    if (!operator) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('id, description, uses_departures')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .maybeSingle();
    if (!unit) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const meta = parseUnitMeta(unit);
    const slots = Array.isArray(meta.time_slots) ? meta.time_slots : [];
    if (!slots.length) return res.json({ data: [] });

    const disponiveis = await listarSlotsComDisponibilidade(supabaseAdmin, unitId, date, slots);
    const agora = new Date();
    return res.json({
      data: disponiveis
        .map((s) => (unit.uses_departures ? { ...s, privateMax: s.capacity } : s))
        .map((s) => (slotJaComecou(date, s.time, agora) ? { ...s, remaining: 0, started: true } : s)),
    });
  } catch (err) {
    next(err);
  }
}

/* ─── Dias livres do mes (calendario do widget de reserva) — devolve so os
   dias com lugar para o grupo, uma consulta ao mes inteiro. So responde por
   unidades do operador do :slug e so de actividades (como cotarActividade). ─── */
async function getAvailabilityMonth(req, res, next) {
  try {
    const { slug, unitId } = req.params;
    const { month } = req.query;
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({ error: 'Mês inválido (YYYY-MM)', code: 'INVALID_MONTH' });
    }
    const paxN = parseInt(req.query.pax, 10);
    const pax = Number.isInteger(paxN) && paxN >= 1 ? paxN : 1;
    const mode = req.query.mode === 'private' ? 'private' : 'per_person';

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, operator_type')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .maybeSingle();
    if (!operator || operator.operator_type !== 'activity') {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('id, description, capacity, uses_departures')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .maybeSingle();
    if (!unit) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const resultado = await diasLivresDoMes(supabaseAdmin, unit, parseUnitMeta(unit), { month, pax, mode, agora: new Date() });
    return res.json({ data: resultado });
  } catch (err) {
    next(err);
  }
}

/* Data e hora opcionais das leituras de pickup e da cotacao. A hora so conta em actividades com
   horarios e tem de ser um deles. Devolve { date, startTime } ou { erro } (corpo do 400). */
function lerDataEHora(query, meta) {
  const date = query.date || null;
  if (date !== null && !dataValida(date)) {
    return { erro: { error: 'Data inválida', message_en: 'Invalid date', code: 'INVALID_DATES' } };
  }
  const slots = Array.isArray(meta.time_slots) ? meta.time_slots : [];
  if (!query.time || !slots.length) return { date, startTime: null };
  const slot = slots.find((s) => normalizarHora(s.time) === normalizarHora(query.time));
  if (!slot) {
    return { erro: { error: 'Horário inválido para esta actividade', message_en: 'Invalid time for this activity', code: 'INVALID_TIME_SLOT' } };
  }
  return { date, startTime: slot.time };
}

/* ─── Locais de recolha de uma actividade ───
   GET /:slug/units/:unitId/pickups?date=&time=&mode=&option=&lang=
   So leitura: nunca cria a saida. remaining so tem valor quando a quota se aplica mesmo
   (actividade com saidas, em modo quota, com data e hora escolhidas). ─── */
async function getPickups(req, res, next) {
  try {
    const { slug, unitId } = req.params;
    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, operator_type')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .maybeSingle();
    if (!operator || operator.operator_type !== 'activity') {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }
    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('id, description, uses_departures')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .maybeSingle();
    if (!unit) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const meta = parseUnitMeta(unit);
    const { date, startTime, erro } = lerDataEHora(req.query, meta);
    if (erro) return res.status(400).json(erro);

    const comSaida = !!(unit.uses_departures && date && startTime);
    let saida = null;
    if (comSaida) {
      const diaSeguinte = new Date(Date.parse(`${date}T00:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const saidas = await saidasEmLote(supabaseAdmin, unit.id, date, diaSeguinte);
      saida = (saidas[date] || {})[normalizarHora(startTime)] || null;
    }
    const pontos = await pickupsDaActividade(supabaseAdmin, unit.id, {
      saida, startTime, lang: req.query.lang === 'en' ? 'en' : 'pt',
    });
    /* Com uma opcao escolhida manda a opcao, como na cotacao; sem opcao, o mode pedido */
    const mode = req.query.mode === 'private' ? 'private' : 'per_person';
    const optionId = typeof req.query.option === 'string' ? req.query.option.trim() : '';
    const preco = precoActividade(unit, meta, { adults: 1, mode, optionId });
    const priceBasis = basePickup(preco.option ? preco : { mode });
    return res.json({
      data: pontos.map((p) => ({ ...p, remaining: comSaida ? p.remaining : null, price_basis: priceBasis })),
    });
  } catch (err) {
    next(err);
  }
}

/* ─── Disponibilidade de mesa (restaurante) — devolve a lista real de mesas
   livres (nome, zona, capacidade, fotos); o cliente escolhe a mesa exacta
   a partir daqui, validada de novo (contra corrida) em criarReserva ─── */
async function verificarDisponibilidadeRestaurantePublica(req, res, next) {
  try {
    const { date, time, party_size, zone } = req.query;
    if (!date || !time || !party_size) {
      return res.status(400).json({ error: 'Data, hora e número de pessoas são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, operator_type')
      .eq('slug', req.params.slug)
      .eq('onboarding_complete', true)
      .single();

    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });
    if (operator.operator_type !== 'restaurant') {
      return res.status(400).json({ error: 'Operador não é um restaurante', code: 'INVALID_OPERATOR_TYPE' });
    }
    if (!dataValida(date)) {
      return res.status(400).json({ error: 'Data inválida', message_en: 'Invalid date', code: 'INVALID_DATES' });
    }
    if (date < hojeCaboVerde()) {
      return res.status(400).json({ error: 'A data escolhida já passou.', message_en: 'The selected date is in the past.', code: 'DATE_IN_PAST' });
    }
    if (slotJaComecou(date, time)) {
      return res.status(400).json({ error: 'Esta hora já passou. Escolha outra hora.', message_en: 'This time has already passed. Please choose another time.', code: 'TIME_IN_PAST' });
    }

    const tables = await listarMesasDisponiveis(supabaseAdmin, operator.id, {
      date, startTime: time, partySize: Number(party_size), zone: zone || null,
    });

    return res.json({
      data: { tables, date, time, party_size: Number(party_size) },
      message: tables.length ? 'Disponível' : 'Indisponível',
    });
  } catch (err) {
    next(err);
  }
}

/* Valida e monta os itens de um pedido de restaurante -- nunca confia no preco
   enviado pelo cliente, vai sempre buscar base_price real dos pratos/menus a
   BD no momento do pedido. Partilhado por createOrder (QR, mesa ja ocupada)
   e criarReserva (pre-pedido ligado a uma reserva futura). */
async function validarItensPedido(operatorId, items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    return { error: { status: 400, body: { error: 'Pedido vazio ou inválido', code: 'INVALID_ITEMS' } } };
  }
  const cleanItems = items.map(i => ({
    unit_id: i.unit_id,
    quantity: Number.isInteger(i.quantity) ? i.quantity : 0,
    notes: typeof i.notes === 'string' ? i.notes.slice(0, 200) : null,
  }));
  if (cleanItems.some(i => !i.unit_id || i.quantity < 1 || i.quantity > 20)) {
    return { error: { status: 400, body: { error: 'Item de pedido inválido', code: 'INVALID_ITEM' } } };
  }

  const dishIds = [...new Set(cleanItems.map(i => i.unit_id))];
  const { data: dishes } = await supabaseAdmin
    .from('units')
    .select('id, name, base_price, unit_type, status, operator_id')
    .eq('operator_id', operatorId)
    .in('id', dishIds);
  const dishMap = new Map((dishes || []).map(d => [d.id, d]));
  const algumInvalido = dishIds.some(id => {
    const d = dishMap.get(id);
    return !d || d.status !== 'active' || !['menu_item', 'tasting_menu'].includes(d.unit_type);
  });
  if (algumInvalido) {
    return { error: { status: 400, body: { error: 'Um dos itens não está disponível', code: 'INVALID_ITEM' } } };
  }

  const totalPrice = cleanItems.reduce((sum, i) => sum + Number(dishMap.get(i.unit_id).base_price) * i.quantity, 0);
  return { cleanItems, dishMap, totalPrice };
}

/* Apaga uma reserva acabada de gravar que nao pode ficar (perdeu o lugar, ou falhou a verificacao) */
async function desfazerReserva({ id, unit_id: unitId }, operatorId) {
  const { error } = await supabaseAdmin.from('reservations').delete().eq('id', id).eq('operator_id', operatorId);
  if (error) console.error('[Reserva] Falha ao desfazer a reserva', id, error.message);
  else avisarGyg(unitId);
}

/* Repoe os lugares retidos que uma reserva recusada tinha substituido, com o prazo que ja tinham.
   Uma a uma (a recusa de uma nao impede as outras) e sem lancar: quem chama ja esta a responder
   com a recusa original. */
async function reporSubstituidas(ids, unitId, operatorId) {
  for (const id of ids) {
    try {
      const { error } = await supabaseAdmin
        .from('reservations')
        .update({ status: 'pending', cancel_reason: null, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('operator_id', operatorId)
        .eq('status', 'cancelled')
        .eq('cancel_reason', 'replaced');
      if (error) throw error;
      avisarGyg(unitId);
    } catch (err) {
      console.error('[Reserva] Falha ao repor a reserva retida', id, err.message);
    }
  }
}

async function criarReserva(req, res, next) {
  /* Desde que os lugares retidos do cliente sao substituidos ate a nova reserva ter o lugar seguro,
     qualquer recusa ou erro tem de os repor. Fora desse intervalo nao faz nada. */
  let reporRetidos = async () => {};
  try {
    const { unit_id, customer_name, customer_email, customer_phone,
            customer_country, check_in, check_out, guests, notes,
            party_size, tour_time, reservation_time, zone_preference,
            voucher_code, ref_code, referred_by, items, driver_included, booking_mode, whatsapp_opt_in,
            payment_method, adults, children, option_id, vehicles, guide_language,
            pickup_point_id } = req.body;

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select(`id, name, slug, email, phone, currency, language, operator_type, auto_confirm_bookings, ${CAMPOS_PLANO}, ${CAMPOS_CREDENCIAIS}`)
      .eq('slug', req.params.slug)
      .eq('onboarding_complete', true)
      .single();

    if (!operator) {
      return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });
    }
    /* Subscricao suspensa, cancelada ou trial expirado: o operador nao veria a reserva no painel */
    if (!reservasAbertas(operator)) return res.status(403).json(RESPOSTA_RESERVAS_FECHADAS);
    /* PayPal/Vinti4 que o operador nao configurou: recusa antes de criar a reserva e prender o lugar */
    if (metodoIndisponivel(payment_method, metodosDisponiveis(operator))) {
      return res.status(400).json(RESPOSTA_METODO_INDISPONIVEL);
    }

    const isRestaurant = operator.operator_type === 'restaurant';
    const isRentacar   = operator.operator_type === 'rentacar';
    const isActivity   = operator.operator_type === 'activity';
    /* So as estadias tem data de saida. Passeios e mesas sao de um dia: um check_out posterior
       enviado a mao ocupava a actividade ate essa data. */
    const effectiveCheckOut = (operator.operator_type === 'hotel' || isRentacar) ? (check_out || check_in) : check_in;

    /* Numero de pessoas efectivo -- um so valor para preco, vagas, guests
       guardado e notas. Em actividades, se vierem adults/children, o grupo e
       adultos + criancas (manda sobre party_size/guests); sem divisao, todas
       as pessoas contam como adultos. Outros tipos: party_size || guests || 1. */
    let partyEfectivo = party_size || guests || 1;
    if (!isActivity) {
      /* O primeiro valor enviado (party_size, senao guests) tem de ser 1 a 100; sem nenhum, 1 */
      const pedido = [party_size, guests].find((v) => v !== undefined && v !== null && v !== '');
      partyEfectivo = pedido === undefined ? 1 : pessoasValidas(pedido);
      if (partyEfectivo === null) {
        return res.status(400).json({ error: 'Número de pessoas inválido', message_en: 'Invalid number of guests', code: 'INVALID_GUESTS' });
      }
    }
    let splitAdultos = null;
    let splitCriancas = 0;
    if (isActivity) {
      const base = Math.max(1, Math.floor(Number(party_size || guests || 1)) || 1);
      const temDivisao = (adults !== undefined && adults !== null) || (children !== undefined && children !== null);
      splitCriancas = Math.max(0, Math.floor(Number(children)) || 0);
      splitAdultos = (adults !== undefined && adults !== null)
        ? Math.max(0, Math.floor(Number(adults)) || 0)
        : Math.max(0, base - splitCriancas);
      if (temDivisao && splitAdultos + splitCriancas > 0) partyEfectivo = splitAdultos + splitCriancas;
      else { splitAdultos = base; splitCriancas = 0; partyEfectivo = base; }
    }

    /* Restaurante: cliente escolhe a mesa exacta (unit_id obrigatorio, tal
       como os restantes tipos ja exigem) a partir da lista devolvida por
       verificarDisponibilidadeRestaurantePublica. Pode incluir um pre-pedido
       opcional (items), validado e ligado a reservation_id depois de a
       reserva ser criada. */
    if (isRestaurant) {
      if (!unit_id || !customer_name || !customer_email || !check_in || !reservation_time) {
        return res.status(400).json({ error: 'Campos obrigatórios em falta', code: 'MISSING_FIELDS' });
      }
    } else if (!unit_id || !customer_name || !customer_email || !check_in) {
      return res.status(400).json({ error: 'Campos obrigatórios em falta', code: 'MISSING_FIELDS' });
    }
    /* Hotel/rent-a-car tem noites reais -- check_out omitido nao pode
       colapsar silenciosamente para check_in (reserva de 1 noite/dia sem o
       cliente ter pedido isso). Activity/restaurant continuam a aceitar so
       check_in (reserva de um so dia, por desenho). */
    if (!emailValido(customer_email)) {
      return res.status(400).json({ error: 'Email inválido', message_en: 'Invalid email', code: 'INVALID_EMAIL' });
    }
    if (['hotel', 'rentacar'].includes(operator.operator_type) && !check_out) {
      return res.status(400).json({ error: 'Data de check-out é obrigatória', code: 'MISSING_FIELDS' });
    }
    /* Estadias: no maximo 30 noites/dias, a partir de hoje e ate 18 meses a frente */
    const isEstadia = ['hotel', 'rentacar'].includes(operator.operator_type);
    if (isEstadia) {
      const errDatas = validarDatasEstadia(check_in, check_out, { rentacar: isRentacar });
      if (errDatas) return res.status(400).json({ error: errDatas.message_pt, message_en: errDatas.message_en, code: errDatas.code });
    } else {
      /* Actividades, restaurantes e outros: um dia valido, a partir de hoje (hora de Cabo Verde);
         a mesa de hoje so numa hora que ainda nao passou */
      if (!dataValida(check_in)) {
        return res.status(400).json({ error: 'Data inválida', message_en: 'Invalid date', code: 'INVALID_DATES' });
      }
      if (check_in < hojeCaboVerde()) {
        return res.status(400).json({ error: 'A data escolhida já passou.', message_en: 'The selected date is in the past.', code: 'DATE_IN_PAST' });
      }
      if (isRestaurant && slotJaComecou(check_in, reservation_time)) {
        return res.status(400).json({ error: 'Esta hora já passou. Escolha outra hora.', message_en: 'This time has already passed. Please choose another time.', code: 'TIME_IN_PAST' });
      }
    }
    if (effectiveCheckOut < check_in) {
      return res.status(400).json({ error: 'Checkout deve ser posterior ao check-in', code: 'INVALID_DATES' });
    }

    let unit;
    let preOrderValidado = null;
    let activitySlotTime = null;
    let capacidadeSlot = 0;
    let isGroupBooking = false;
    let precoAct = null;
    let metaActividade = {};
    let pickup = null; // colunas pickup_* da reserva, calculadas no servidor (resolverPickup)

    /* Duplicados (duplo clique, voltar atras, rede lenta): a mesma reserva ja feita nos ultimos
       30 minutos devolve-se em vez de criar outra. Os lugares retidos do mesmo cliente ainda por
       pagar nao contam contra a nova reserva (excluirRetidos) e sao substituidos por ela.
       A mesma reserva sem cartao (repetidaSemCartao) so se devolve com o mesmo total: ate o preco
       e o voucher estarem calculados tambem nao conta nas vagas; se o total for outro, e outra
       reserva e as vagas voltam a ser verificadas com ela (verificarLugar, de novo). */
    let recentes = { igualSemCartao: undefined, igualCartao: undefined, retidosProprios: [] };
    let excluirRetidos = [];
    let repetidaSemCartao = null;
    async function procurarDuplicados(startTime) {
      const linhas = await reservasRecentesDoCliente(supabaseAdmin, {
        operatorId: operator.id, unitId: unit_id, email: customer_email, checkIn: check_in,
      });
      recentes = classificarRecentes(linhas, {
        checkOut: effectiveCheckOut, startTime, guests: partyEfectivo, isGroupBooking,
        metodo: eMetodoCartao(payment_method) ? payment_method : null,
        customerName: customer_name,
        driverIncluded: isRentacar && !!driver_included,
        opcao: nomeOpcao(precoAct),
        pickupPointId: pickup && pickup.pickup_point_id,
        temPedido: isRestaurant && Array.isArray(items) && items.length > 0,
      });
      excluirRetidos = recentes.retidosProprios.map((r) => r.id);
      repetidaSemCartao = recentes.igualSemCartao || null;
    }
    // Reservas que nao contam nas vagas desta: os lugares retidos do cliente e a possivel repetida.
    const naoContam = () => (repetidaSemCartao ? [...excluirRetidos, repetidaSemCartao.id] : excluirRetidos);
    /* Verificacao de vagas do tipo de unidade (mesa, horario ou datas): devolve null se ha
       lugar ou o corpo do 409. Definida em cada ramo abaixo e chamada outra vez se a
       reserva igual afinal tiver outro total. */
    let verificarLugar = async () => null;
    const responderRepetida = (reserva) => res.status(200).json({
      data: reserva,
      pre_order: null,
      message: reserva.status === 'confirmed' ? 'Reserva confirmada.' : 'Reserva submetida com sucesso. Aguarde confirmação.',
    });

    if (isRestaurant) {
      const { data: mesaRow } = await supabaseAdmin
        .from('units')
        .select('*, pricing_rules(*)')
        .eq('id', unit_id)
        .eq('operator_id', operator.id)
        .eq('status', 'active')
        .single();
      if (!mesaRow || mesaRow.unit_type === 'menu_item' || mesaRow.unit_type === 'tasting_menu') {
        return res.status(404).json({ error: 'Mesa não encontrada', code: 'TABLE_NOT_FOUND' });
      }

      const partySize = Number(party_size || guests || 1);
      const meta = parseUnitMeta(mesaRow);
      const capMin = meta.capacity_min ?? 1;
      const capMax = meta.capacity_max ?? mesaRow.capacity ?? 1;
      if (partySize < capMin || partySize > capMax) {
        return res.status(400).json({ error: 'Número de pessoas não cabe nesta mesa', code: 'PARTY_SIZE_MISMATCH' });
      }

      await procurarDuplicados(reservation_time);

      // Corrida: a lista de mesas foi buscada momentos antes -- confirmar de novo.
      verificarLugar = async () => (
        await verificarDisponibilidadeMesa(supabaseAdmin, unit_id, check_in, reservation_time, DEFAULT_SEATING_MINUTES, naoContam())
          ? null : { error: 'Mesa indisponível nesse horário', code: 'UNAVAILABLE' });
      const semMesa = await verificarLugar();
      if (semMesa) return res.status(409).json(semMesa);
      unit = mesaRow;

      // Valida o pre-pedido opcional ANTES de inserir a reserva -- falha cedo,
      // nunca deixa uma reserva confirmada com um pre-pedido a meio-invalido.
      if (Array.isArray(items) && items.length > 0) {
        const validado = await validarItensPedido(operator.id, items);
        if (validado.error) return res.status(validado.error.status).json(validado.error.body);
        preOrderValidado = validado;
      }
    } else {
      const { data: unitRow } = await supabaseAdmin
        .from('units')
        .select('*, pricing_rules(*)')
        .eq('id', unit_id)
        .eq('operator_id', operator.id)
        .eq('status', 'active')
        .single();

      if (!unitRow) {
        return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
      }
      /* Hotel: o quarto tem lotacao (capacity); mais hospedes do que isso e recusado */
      const lotacaoQuarto = Number(unitRow.capacity) || 0;
      if (operator.operator_type === 'hotel' && lotacaoQuarto > 0 && partyEfectivo > lotacaoQuarto) {
        return res.status(400).json({
          error: `Este quarto aceita no máximo ${lotacaoQuarto} ${lotacaoQuarto === 1 ? 'hóspede' : 'hóspedes'}.`,
          message_en: `This room takes at most ${lotacaoQuarto} ${lotacaoQuarto === 1 ? 'guest' : 'guests'}.`,
          code: 'CAPACITY_EXCEEDED',
        });
      }
      unit = unitRow;

      /* Slots de hora com capacidade propria (TourForm's TimeSlotsEditor) --
         opcional, so activa quando a unidade tem meta.time_slots definido.
         Substitui por completo o bloqueio binario de verificarDisponibilidade
         (que bloqueia o unit_id inteiro nesse dia perante QUALQUER reserva
         existente, ignorando capacidade) -- com slots, varias reservas
         partilham o mesmo dia/hora ate ao limite configurado desse slot. */
      const unitMeta = parseUnitMeta(unitRow);
      const activitySlots = Array.isArray(unitMeta.time_slots) ? unitMeta.time_slots : [];

      /* Reserva de grupo/privada -- preco fixo (unitMeta.price_private) ou por
         escaloes de numero de pessoas (unitMeta.price_tiers), ocupa o
         slot/dia INTEIRO em exclusivo. So permitido se a unidade tiver
         mesmo algum preco privado configurado -- nunca inventar um preco.
         Actividade com opcoes: a tabela de precos e o booking_mode nao contam,
         o modo vem da opcao escolhida (por grupo = privado, em exclusivo). */
      const temOpcoes = isActivity && opcoesDaActividade(unitMeta).length > 0;
      if (booking_mode === 'private' && !temOpcoes) {
        if (!temPrecoPrivadoConfigurado(unitMeta)) {
          return res.status(400).json({ error: 'Esta actividade não tem reserva privada disponível', code: 'INVALID_BOOKING_MODE' });
        }
        isGroupBooking = true;
      }

      /* Actividade: preco partilhado com o orcamento (precoActividade). Sem
         adults/children no corpo, todas as pessoas contam como adultos. A
         recusa (lotacao, grupo sem preco, opcao em falta) vem antes da
         verificacao de vagas. Nas vagas contam sempre as pessoas, mesmo por veiculo. */
      if (isActivity) {
        metaActividade = unitMeta;
        precoAct = precoActividade(unitRow, unitMeta, {
          adults: splitAdultos, children: splitCriancas, mode: isGroupBooking ? 'private' : 'per_person',
          optionId: option_id, vehicles, guideLanguage: guide_language,
        });
        if (precoAct.error) {
          return res.status(400).json({ error: precoAct.error.message_pt, code: precoAct.error.code });
        }
        if (temOpcoes) isGroupBooking = precoAct.mode === 'private';
      }

      /* Local de recolha (so actividades): obrigatorio quando ha locais e nao ha ponto de encontro.
         O preco e por pessoa ou por viatura (basePickup). */
      const escolherPickup = async (startTime) => {
        if (!isActivity) return null;
        const escolha = await resolverPickup(supabaseAdmin, unitRow, unitMeta, {
          pickupPointId: pickup_point_id, startTime, pessoas: partyEfectivo,
          privado: basePickup(precoAct) === 'vehicle', viaturas: precoAct.vehicles,
        });
        pickup = escolha.pickup;
        return escolha.error ? { ...ERROS_PICKUP[escolha.error.code], code: escolha.error.code } : null;
      };

      if (activitySlots.length > 0) {
        const slotEscolhido = activitySlots.find((s) => String(s.time).slice(0, 5) === String(tour_time || '').slice(0, 5));
        if (!slotEscolhido) {
          return res.status(400).json({ error: 'Horário inválido para esta actividade', code: 'INVALID_TIME_SLOT' });
        }
        activitySlotTime = slotEscolhido.time;
        capacidadeSlot = Number(slotEscolhido.capacity) || 0;
        if (slotJaComecou(check_in, slotEscolhido.time)) {
          return res.status(409).json({ error: 'Este horário já começou', code: 'UNAVAILABLE' });
        }
        const erroPickup = await escolherPickup(slotEscolhido.time);
        if (erroPickup) return res.status(400).json(erroPickup);
        await procurarDuplicados(slotEscolhido.time);
        verificarLugar = async () => (
          await verificarDisponibilidadeSlot(supabaseAdmin, unit_id, check_in, slotEscolhido.time, Number(partyEfectivo), Number(slotEscolhido.capacity) || 0, naoContam(), isGroupBooking)
            ? null : { error: 'Sem vagas neste horário', code: 'UNAVAILABLE' });
      } else {
        capacidadeSlot = isActivity ? Number(unitRow.capacity) || 0 : 0;
        const erroPickup = await escolherPickup(null);
        if (erroPickup) return res.status(400).json(erroPickup);
        await procurarDuplicados(null);
        /* Actividade sem horarios: varias reservas no mesmo dia ate a capacidade */
        verificarLugar = async () => (
          await (isActivity
            ? verificarLugarDia(supabaseAdmin, unitRow, check_in, Number(partyEfectivo), isGroupBooking, naoContam())
            : verificarDisponibilidade(supabaseAdmin, unit_id, check_in, effectiveCheckOut, naoContam(), { comHolds: true }))
            ? null : { error: 'Unidade indisponível nas datas seleccionadas', code: 'UNAVAILABLE' });
      }
      const semLugar = await verificarLugar();
      if (semLugar) return res.status(409).json(semLugar);
    }

    // calcularPreco e por noite/dia (hotel, rent-a-car) — reservas de um so dia
    // (tours/actividades, cobrados por pessoa) ficariam sempre a 0 nesse calculo,
    // por isso usam antes base_price * numero de pessoas. Mesas de restaurante
    // sao sempre criadas com base_price:0 (RestaurantTableForm) -- a propria
    // reserva de mesa nao tem preco fixo, so o pre-pedido (se existir) tem.
    const numPessoas = partyEfectivo;
    let dias = 0;
    let total;
    let chauffeurPrice = 0;
    if (isRestaurant) {
      total = preOrderValidado?.totalPrice || 0;
    } else if (precoAct) {
      total = precoAct.total;
    } else if (isGroupBooking) {
      // Preco fixo por grupo ou por escalao de pessoas -- ja validado acima
      // que a unidade tem algum preco privado configurado. unitMeta (linha
      // 327) esta dentro do bloco else acima, fora de scope aqui -- reparte
      // o mesmo parseUnitMeta(unit), tal como o codigo original ja fazia.
      total = calcularPrecoPrivado(parseUnitMeta(unit), numPessoas);
    } else if (isEstadia) {
      /* Hotel e rent-a-car: o mesmo calculo da cotacao mostrada na pagina (quote-stay), com as
         regras de preco e, no rent-a-car "Executivo", o motorista (chauffeur_daily_rate da
         propria viatura; sem esse campo, driver_included e ignorado). */
      const estadia = precoEstadia(unit, check_in, effectiveCheckOut, { rentacar: isRentacar, driverIncluded: !!driver_included });
      total = estadia.total;
      dias = estadia.dias;
      chauffeurPrice = estadia.chauffeurPrice;
    } else if (effectiveCheckOut === check_in) {
      total = Math.round(Number(unit.base_price || 0) * numPessoas * 100) / 100;
    } else {
      const calc = calcularPreco(unit, check_in, effectiveCheckOut);
      total = calc.total;
      dias = calc.dias;
    }

    /* Oferta automatica (so actividades, pela data do servico) ou voucher, o que der mais
       desconto, como na cotacao. Um codigo que perde para a oferta e ignorado por completo:
       sem 400, sem voucher_id e sem uso registado. */
    const desconto = await escolherDesconto({
      operatorId: operator.id, unitId: unit.id, meta: metaActividade, total, date: check_in, voucherCode: voucher_code,
    });
    /* Segundo envio da mesma reserva em dinheiro: a primeira pode ter gasto o ultimo uso do
       voucher. Com uma reserva igual que usou voucher e o codigo agora nao aplicado (recusado,
       ou vencido por uma oferta que so ganha porque o codigo esgotou), devolve-se essa em vez
       do 400 ou de uma segunda reserva ao preco da oferta. */
    const codigoEnviado = voucher_code !== undefined && voucher_code !== null && String(voucher_code).trim() !== '';
    if (codigoEnviado && !desconto.voucherId && repetidaSemCartao && repetidaSemCartao.voucher_id) {
      return responderRepetida(repetidaSemCartao);
    }
    if (desconto.error) {
      return res.status(400).json({ error: desconto.error.message_pt, message_en: desconto.error.message_en, code: 'INVALID_VOUCHER' });
    }
    /* O pickup soma-se depois da oferta ou do voucher, que nao o descontam */
    const finalTotal = pickup ? Math.round((desconto.total + pickup.pickup_total) * 100) / 100 : desconto.total;
    const voucherId = desconto.voucherId;

    /* A mesma reserva sem cartao e com o mesmo total: devolve-se, sem inserir nem avisar.
       Com outro total (motorista, voucher...) e outra reserva: a primeira volta a contar nas vagas. */
    if (repetidaSemCartao) {
      if (Number(repetidaSemCartao.total_price) === finalTotal) return responderRepetida(repetidaSemCartao);
      repetidaSemCartao = null;
      const semLugar = await verificarLugar();
      if (semLugar) return res.status(409).json(semLugar);
    }

    /* A mesma reserva com cartao, ainda retida e com o mesmo valor: renova o prazo e devolve-a,
       sem inserir, notificar nem enviar emails. Se entretanto deixou de estar por pagar, segue
       e cria uma nova. */
    if (recentes.igualCartao && Number(recentes.igualCartao.total_price) === finalTotal) {
      const { data: renovada, error: errRenovar } = await supabaseAdmin
        .from('reservations')
        .update({ hold_expires_at: fimDaRetencao(), updated_at: new Date().toISOString() })
        .eq('id', recentes.igualCartao.id)
        .eq('status', 'pending')
        .eq('payment_status', 'pending')
        .select()
        .maybeSingle();
      if (errRenovar) throw errRenovar;
      if (renovada) return responderRepetida(renovada);
    }

    let affiliateId = null;
    /* "Indicado por" e texto livre escrito pelo cliente (ex: "o Carlos da
       praia"), por isso nunca pode falhar a reserva: se coincidir com o
       codigo de um afiliado activo liga a comissao, senao fica so como nota
       para o operador ligar a mao. */
    const referredBy = typeof referred_by === 'string' ? referred_by.trim().slice(0, 100) : '';
    let referredByNote = null;
    if (ref_code || referredBy) {
      const { data: affConfig } = await supabaseAdmin
        .from('affiliate_config').select('active, min_booking_value').eq('operator_id', operator.id).maybeSingle();
      const afiliadosActivos = !!affConfig?.active && finalTotal >= Number(affConfig.min_booking_value || 0);
      if (ref_code && afiliadosActivos) {
        const afiliado = await encontrarAfiliadoActivo(operator.id, ref_code);
        if (afiliado) affiliateId = afiliado.id;
      }
      if (!affiliateId && referredBy) {
        const afiliado = afiliadosActivos ? await encontrarAfiliadoActivo(operator.id, referredBy) : null;
        if (afiliado) affiliateId = afiliado.id;
        else referredByNote = referredBy;
      }
    }

    const customer = await obterOuCriarCliente(operator.id, {
      name: customer_name,
      email: customer_email,
      phone: customer_phone,
      country_code: customer_country
    });

    // Compor notes: hora do tour/reserva e/ou ocasião especial junto com as notas do cliente
    const notesLines = [];
    if (tour_time) notesLines.push(`Hora: ${tour_time}`);
    if (isRestaurant && reservation_time) notesLines.push(`Hora: ${reservation_time}`);
    if (isRestaurant && zone_preference) notesLines.push(`Zona preferida: ${zone_preference}`);
    if (party_size || (isActivity && (adults != null || children != null))) notesLines.push(`Pessoas: ${partyEfectivo}`);
    // Opcao e veiculos escritos pelo servidor (a deteccao de duplicados le a linha "Opção:")
    notesLines.push(...linhasNotasOpcao(precoAct));
    /* O idioma pedido ja vem nas notas da pagina; se o pedido nao trouxe idioma e o servidor
       escolheu um (lingua unica com suplemento), escreve-se aqui, salvo se ja la estiver. */
    const idiomaNasNotas = typeof notes === 'string' && /(Idioma|Language):/i.test(notes);
    if (precoAct && precoAct.guideLanguage && !guide_language && !idiomaNasNotas) notesLines.push(`Idioma: ${precoAct.guideLanguage}`);
    if (notes) notesLines.push(notes);
    if (referredByNote) notesLines.push(`Indicado por: ${referredByNote}`);
    const finalNotes = notesLines.join(' | ') || null;

    /* Cartao (PayPal/SISP) com valor a pagar: o lugar fica retido e os avisos
       (e o uso do voucher) so acontecem quando o pagamento for confirmado. */
    const adiar = eMetodoCartao(payment_method) && finalTotal > 0;

    /* Saida (actividade + dia + hora): so se cria agora, quando a reserva vai mesmo ser gravada.
       Com ela, os lugares e a quota do pickup sao verificados pelo gatilho da BD (migracao 085). */
    let departureId = null;
    if (isActivity && unit.uses_departures && activitySlotTime) {
      const saida = await obterOuCriarSaida(supabaseAdmin, unit, metaActividade, check_in, activitySlotTime);
      departureId = saida ? saida.id : null;
      /* A quota do pickup verifica-se antes de substituir os lugares retidos do cliente */
      if (pickup && !(await pickupTemLugar(supabaseAdmin, saida, pickup.pickup_point_id, partyEfectivo, excluirRetidos))) {
        const { status, ...corpo } = erroDeLugar({ message: 'PICKUP_FULL' });
        return res.status(status).json(corpo);
      }
    }

    // Os lugares retidos antigos do mesmo cliente dao lugar a esta reserva (ja nao contaram nas vagas)
    if (recentes.retidosProprios.length) {
      const { data: substituidas, error: errSubstituir } = await supabaseAdmin
        .from('reservations')
        .update({ status: 'cancelled', cancel_reason: 'replaced', updated_at: new Date().toISOString() })
        .in('id', excluirRetidos)
        .eq('status', 'pending')
        .eq('payment_status', 'pending')
        .select('id');
      if (errSubstituir) throw errSubstituir;
      const ids = (substituidas || []).map((r) => r.id);
      reporRetidos = () => reporSubstituidas(ids, unit.id, operator.id);
      if (ids.length) avisarGyg(unit.id); // sao todas desta unidade (reservasRecentesDoCliente)
    }

    const { data, error } = await supabaseAdmin
      .from('reservations')
      .insert({
        operator_id: operator.id,
        unit_id: unit.id,
        customer_id: customer.id,
        customer_name,
        customer_email,
        customer_phone: customer_phone || null,
        customer_country: customer_country || null,
        check_in,
        check_out: effectiveCheckOut,
        guests: partyEfectivo,
        total_price: finalTotal,
        /* confirmacao automatica so para quem paga presencialmente (o pagamento online confirma ao capturar) */
        status: estadoInicialReserva({ autoConfirm: operator.auto_confirm_bookings, paymentMethod: payment_method }),
        source: 'public',
        notes: finalNotes,
        affiliate_id: affiliateId,
        start_time: isRestaurant ? reservation_time : activitySlotTime,
        /* duration_minutes fica sempre null para actividades, mesmo com
           slot escolhido -- reservations_no_overlap_time (048) so se aplica
           quando AMBOS start_time e duration_minutes estao preenchidos, e
           essa constraint é exclusiva (uma so reserva por intervalo), o que
           está certo para uma mesa mas errado para um slot de tour com
           capacidade partilhada. A verificacao de capacidade do slot ja foi
           feita acima (verificarDisponibilidadeSlot); a corrida pelo ultimo
           lugar fica com o gatilho da BD quando ha saida (departure_id) e
           com perdeuOLugar, depois do insert, nas restantes. */
        duration_minutes: isRestaurant ? DEFAULT_SEATING_MINUTES : null,
        driver_included: isRentacar ? !!driver_included && chauffeurPrice > 0 : false,
        chauffeur_price: chauffeurPrice,
        is_group_booking: isGroupBooking,
        // Consentimento para mensagens automaticas por WhatsApp: so com a caixa marcada pelo proprio cliente
        whatsapp_opt_in: whatsapp_opt_in === true,
        whatsapp_opt_in_source: whatsapp_opt_in === true ? 'form' : null,
        whatsapp_opt_in_at: whatsapp_opt_in === true ? new Date().toISOString() : null,
        voucher_id: voucherId,
        ...(departureId ? { departure_id: departureId } : {}),
        ...(pickup || {}),
        ...(adiar ? { payment_method, hold_expires_at: fimDaRetencao() } : {}),
      })
      .select()
      .single();

    if (error) {
      await reporRetidos();
      reporRetidos = async () => {};
      /* reservations_no_overlap (040) e reservations_no_overlap_time (048) --
         ganham a corrida a uma segunda reserva concorrente para a mesma
         unidade/datas/horario, mesmo que ambas tenham passado pela
         verificacao de disponibilidade acima. */
      if (error.code === '23P01') {
        return res.status(409).json({ error: isRestaurant ? 'Sem mesas disponíveis para esta data/hora' : 'Unidade indisponível nas datas seleccionadas', code: 'UNAVAILABLE' });
      }
      /* Saida cheia ou fechada, ou pickup sem lugares (gatilho da 085) */
      const semLugar = erroDeLugar(error);
      if (semLugar) {
        const { status, ...corpo } = semLugar;
        return res.status(status).json(corpo);
      }
      throw error;
    }
    avisarGyg(unit.id);

    /* Actividades sem saida (lugares partilhados, sem restricao na BD): duas reservas ao mesmo tempo podem
       passar a verificacao de vagas. Ja gravada, esta confirma que ficou com o lugar; se outra
       gravada antes o ocupou, e desfeita (ainda sem avisos, uso de voucher nem pagamento).
       Se a propria verificacao falhar, tambem: nunca fica uma reserva que o cliente nao sabe que tem. */
    if (!isRestaurant && !isEstadia && !departureId) {
      let perdeu;
      try {
        perdeu = await perdeuOLugar(supabaseAdmin, data, { slotTime: activitySlotTime, capacidade: capacidadeSlot });
      } catch (errVerificar) {
        await desfazerReserva(data, operator.id);
        throw errVerificar;
      }
      if (perdeu) {
        await desfazerReserva(data, operator.id);
        await reporRetidos();
        return res.status(409).json(activitySlotTime
          ? { error: 'Sem vagas neste horário', message_en: 'No places left at this time', code: 'UNAVAILABLE' }
          : { error: 'Unidade indisponível nas datas seleccionadas', message_en: 'Not available on the selected dates', code: 'UNAVAILABLE' });
      }
    }
    reporRetidos = async () => {}; // a nova reserva tem o lugar: as antigas ficam substituidas

    if (voucherId && !adiar) {
      registarUsoVoucher(voucherId).catch(err => console.error('[Voucher] Erro ao registar uso:', err.message));
    }

    /* Pre-pedido ligado a esta reserva -- ja validado (precos/quantidades)
       antes do insert acima. Se falhar aqui (raro, ex. corrida rara), a
       reserva mantem-se confirmada; a resposta sinaliza o pre-pedido
       falhado em vez de fingir sucesso ou perder o pedido silenciosamente. */
    let preOrder = null;
    if (isRestaurant && preOrderValidado) {
      const { cleanItems, dishMap, totalPrice } = preOrderValidado;
      try {
        const { data: order, error: orderErr } = await supabaseAdmin
          .from('orders')
          .insert({
            operator_id: operator.id,
            unit_id: unit.id,
            reservation_id: data.id,
            source: 'reservation',
            total_price: totalPrice,
          })
          .select('*')
          .single();
        if (orderErr) throw orderErr;

        const { error: itemsErr } = await supabaseAdmin
          .from('order_items')
          .insert(cleanItems.map(i => {
            const d = dishMap.get(i.unit_id);
            return { order_id: order.id, unit_id: d.id, unit_name: d.name, unit_price: d.base_price, quantity: i.quantity, notes: i.notes };
          }));
        if (itemsErr) throw itemsErr;

        preOrder = { created: true, order_id: order.id };
      } catch (preOrderErr) {
        console.error('[Reserva] Reserva confirmada mas pré-pedido falhou:', preOrderErr.message);
        preOrder = { created: false };
      }
    }

    /* Confirmacao automatica: a reserva ja nasceu confirmada -- o operador sabe que nao a tem de
       aceitar e o viajante recebe o mesmo aviso que teria se o operador a confirmasse a mao */
    const jaConfirmada = data.status === 'confirmed';
    if (jaConfirmada) {
      criarNotificacaoViajante(
        customer_email, 'booking_confirmed',
        `A sua reserva com ${operator.name || 'o operador'} foi confirmada.`,
        `${frontendBase()}/viajante`,
      ).catch(() => {});
    }

    if (!adiar) {
      await avisarNovaReserva({ reserva: data, operator, unitName: unit.name });
    }

    return res.status(201).json({
      data,
      pre_order: preOrder,
      message: jaConfirmada ? 'Reserva confirmada.' : 'Reserva submetida com sucesso. Aguarde confirmação.'
    });
  } catch (err) {
    await reporRetidos();
    next(err);
  }
}

/* ─── Discover — listagem pública de operadores ─── */
async function discover(req, res, next) {
  try {
    const { type, search, featured, limit } = req.query;

    let q = supabaseAdmin
      .from('operators')
      .select('id, name, slug, operator_type, description, address, phone, logo_url, cover_images, business_name, tagline, currency, created_at')
      .eq('onboarding_complete', true)
      .not('is_demo', 'is', true)
      .order('name');

    if (type && ['hotel', 'activity', 'rentacar', 'restaurant'].includes(type)) {
      q = q.eq('operator_type', type);
    }
    if (search && String(search).trim()) {
      q = q.or(filtroOrIlike(['name', 'description'], search));
    }
    if (featured === 'true') {
      const { data: featuredLinks } = await supabaseAdmin
        .from('cms_featured')
        .select('operator_id')
        .eq('is_active', true)
        .order('position');
      if (featuredLinks?.length > 0) {
        q = q.in('id', featuredLinks.map((f) => f.operator_id));
      }
    }
    /* limit aplicado no fim, depois do filtro de "tem servicos reservaveis"
       -- aplicado aqui na query directamente cortava a lista ANTES desse
       filtro (por ordem alfabetica), podendo devolver menos operadores
       (ou nenhum) do que os que realmente sao reservaveis. */

    const { data: operators, error } = await q;
    if (error) throw error;
    if (!operators?.length) return res.json({ data: [] });

    const ids = operators.map((o) => o.id);

    // Ratings agregadas
    const { data: ratings } = await supabaseAdmin
      .from('reviews')
      .select('operator_id, rating')
      .in('operator_id', ids)
      .eq('is_public', true)
      .not('rating', 'is', null);

    const ratingMap = {};
    (ratings || []).forEach((r) => {
      if (!ratingMap[r.operator_id]) ratingMap[r.operator_id] = [];
      ratingMap[r.operator_id].push(r.rating);
    });

    // Unidades activas por operador -- tambem usado para excluir do directorio
    // publico operadores sem nenhum servico configurado (o botao "Reservar"
    // abriria vazio, sem nada para o visitante reservar).
    const { data: activeUnits } = await supabaseAdmin
      .from('units')
      .select('operator_id, base_price')
      .in('operator_id', ids)
      .eq('status', 'active');

    const opsWithServices = new Set((activeUnits || []).map((u) => u.operator_id));
    const bookableOperators = operators.filter((o) => opsWithServices.has(o.id));
    if (!bookableOperators.length) return res.json({ data: [] });

    const priceMap = {};
    (activeUnits || []).forEach((p) => {
      if (p.base_price && (!priceMap[p.operator_id] || p.base_price < priceMap[p.operator_id])) {
        priceMap[p.operator_id] = p.base_price;
      }
    });

    // Reservas recentes (últimos 30 dias) por operador
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: recentRes } = await supabaseAdmin
      .from('reservations')
      .select('operator_id')
      .in('operator_id', ids)
      .gte('created_at', thirtyDaysAgo)
      .in('status', ['confirmed', 'checked_in', 'checked_out']);

    const bookingMap = {};
    (recentRes || []).forEach((r) => {
      bookingMap[r.operator_id] = (bookingMap[r.operator_id] || 0) + 1;
    });

    const enriched = bookableOperators.map((op) => {
      const opRatings = ratingMap[op.id] || [];
      return {
        ...op,
        avg_rating: opRatings.length
          ? parseFloat((opRatings.reduce((s, r) => s + r, 0) / opRatings.length).toFixed(1))
          : null,
        review_count: opRatings.length || 0,
        base_price: priceMap[op.id] || null,
        recent_bookings: bookingMap[op.id] || 0,
      };
    });

    const limited = limit ? enriched.slice(0, Math.min(parseInt(limit) || 9, 50)) : enriched;
    return res.json({ data: limited, message: 'Operadores listados' });
  } catch (err) {
    next(err);
  }
}

/* ─── Marcas dos operadores inscritos (marquee do site publico) ───
   Endpoint proprio e minimo (so name/slug/logo) em vez de reaproveitar
   discover() -- esse devolve morada/telefone/descricao (mais do que um
   marquee de logos precisa) e so inclui quem tem servicos reservaveis,
   o que excluiria operadores reais ja inscritos mas ainda sem unidades
   publicadas (a maioria, confirmado ao vivo nesta sessao). */
async function operatorLogos(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('operators')
      .select('name, slug, logo_url')
      .eq('onboarding_complete', true)
      .not('is_demo', 'is', true)
      .not('logo_url', 'is', null)
      .order('name');
    if (error) throw error;
    return res.json({ data: (data || []).filter((o) => o.logo_url) });
  } catch (err) {
    next(err);
  }
}

/* ─── Discover — lista achatada de servicos/unidades (nao operadores) ───
   Formato pensado para consumo directo em JS vanilla no website/discover/
   (uma entrada por servico, dados do operador ja denormalizados). Logica
   real vive em discoverCatalogService.js (partilhada com
   getRecommendations em travelerController.js). */
async function discoverUnits(req, res, next) {
  try {
    const { type, limit } = req.query;
    let enriched = await getDiscoverCatalog({ type });

    if (limit) {
      enriched = enriched.slice(0, Math.min(parseInt(limit) || 9, 50));
    }

    return res.json({ data: enriched, message: 'Serviços listados' });
  } catch (err) {
    next(err);
  }
}

/* ─── CMS público — experiências ─── */
async function cmsExperiences(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('cms_experiences')
      .select('id, title_pt, title_en, description_pt, description_en, includes_pt, includes_en, price_from, duration_days, theme')
      .eq('is_active', true)
      .order('sort_order');
    if (error) throw error;
    return res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
}

/* ─── CMS público — eventos ─── */
async function cmsEvents(req, res, next) {
  try {
    // cms_events representa epocas/eventos recorrentes por mes (month_start/
    // month_end, 1-12), nao datas especificas — nao ha "event_date" na tabela.
    const { data, error } = await supabaseAdmin
      .from('cms_events')
      .select('id, name_pt, name_en, description_pt, description_en, month_start, month_end, event_type')
      .eq('is_active', true)
      .order('month_start')
      .limit(12);
    if (error) throw error;
    return res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
}

/* ─── CMS público — banners ─── */
async function cmsBanners(req, res, next) {
  try {
    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from('cms_banners')
      .select('id, title, image_url, link_url, position')
      .eq('is_active', true)
      .lte('starts_at', now)
      .gte('ends_at', now)
      .order('position');
    if (error) throw error;
    return res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
}

/* ─── Avaliações públicas recentes ─── */
async function publicReviews(req, res, next) {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 6, 20);

    /* As avaliacoes das contas de demonstracao sao ficticias: nunca saem aqui. */
    const { data: demos, error: demosErr } = await supabaseAdmin
      .from('operators').select('id').eq('is_demo', true);
    if (demosErr) throw demosErr;

    let consulta = supabaseAdmin
      .from('reviews')
      .select('id, rating, comment, created_at, operator_id, customer_id')
      .eq('is_public', true)
      .not('rating', 'is', null)
      .not('comment', 'is', null)
      .neq('comment', '');
    if (demos?.length) consulta = consulta.not('operator_id', 'in', `(${demos.map((o) => o.id).join(',')})`);
    const { data: reviews, error } = await consulta
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    if (!reviews?.length) return res.json({ data: [] });

    const opIds = [...new Set(reviews.map((r) => r.operator_id))];
    const custIds = [...new Set(reviews.map((r) => r.customer_id).filter(Boolean))];

    const [{ data: operators }, { data: customers }] = await Promise.all([
      supabaseAdmin
        .from('operators')
        .select('id, name, operator_type, slug')
        .in('id', opIds),
      custIds.length
        ? supabaseAdmin
            .from('customers')
            /* customers so tem "name" (campo unico) -- "first_name" nunca
               existiu, o select falhava por inteiro (data undefined, error
               nunca verificado), por isso author_name caia sempre no
               fallback generico "Visitante" em vez do nome real do cliente. */
            .select('id, name, country_code')
            .in('id', custIds)
        : Promise.resolve({ data: [] }),
    ]);

    const opMap  = Object.fromEntries((operators  || []).map((o) => [o.id, o]));
    const custMap = Object.fromEntries((customers || []).map((c) => [c.id, c]));

    const enriched = reviews.map((r) => ({
      id:           r.id,
      rating:       r.rating,
      comment:      r.comment,
      created_at:   r.created_at,
      operator:     opMap[r.operator_id] || null,
      author_name:  nomePublico(custMap[r.customer_id]?.name) || 'Visitante',
      country_code: custMap[r.customer_id]?.country_code || null,
    }));

    return res.json({ data: enriched });
  } catch (err) {
    next(err);
  }
}

/* ─── Formulário de contacto / newsletter público ─── */
async function publicContact(req, res, next) {
  try {
    const { email, operator_type, language, source } = req.body;

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Email inválido', code: 'INVALID_EMAIL' });
    }

    await supabaseAdmin
      .from('leads')
      .upsert(
        {
          email:         email.trim().toLowerCase(),
          operator_type: operator_type || 'other',
          language:      language || 'pt',
          source:        source || 'website',
        },
        { onConflict: 'email', ignoreDuplicates: false }
      );

    return res.json({ message: 'Contacto recebido' });
  } catch (err) {
    next(err);
  }
}

/* ─── Avaliações públicas por operador (slug) ─── */
async function slugReviews(req, res, next) {
  try {
    const { data: operator, error: opErr } = await supabaseAdmin
      .from('operators')
      .select('id')
      .eq('slug', req.params.slug)
      .eq('onboarding_complete', true)
      .single();
    if (opErr || !operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    const { data, error } = await supabaseAdmin
      .from('reviews')
      .select('id, rating, comment, reply_text, replied_at, is_public, created_at, customer_id, reservations(customer_name)')
      .eq('operator_id', operator.id)
      .eq('is_public', true)
      .not('rating', 'is', null)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;

    const custIds = [...new Set((data || []).map(r => r.customer_id).filter(Boolean))];
    let custMap = {};
    if (custIds.length) {
      const { data: customers } = await supabaseAdmin
        .from('customers')
        .select('id, name, country_code')
        .in('id', custIds);
      (customers || []).forEach(c => { custMap[c.id] = c; });
    }

    const reviews = (data || []).map(r => ({
      id:           r.id,
      rating:       r.rating,
      comment:      r.comment,
      reply_text:   r.reply_text,
      replied_at:   r.replied_at,
      created_at:   r.created_at,
      /* nas paginas publicas so o primeiro nome e a inicial (sem ficha de cliente, o nome da reserva) */
      author_name:  nomePublico(custMap[r.customer_id]?.name || r.reservations?.customer_name) || 'Cliente',
      country_code: custMap[r.customer_id]?.country_code || null,
    }));

    return res.json({ data: reviews });
  } catch (err) { next(err); }
}

/* ─── Contacto directo ao operador ─── */
async function slugContact(req, res, next) {
  try {
    const { name, email, phone, message } = req.body;
    if (!email || !message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Email e mensagem são obrigatórios', message_en: 'Email and message are required', code: 'MISSING_FIELDS' });
    }
    if (!emailValido(email)) {
      return res.status(400).json({ error: 'Email inválido', message_en: 'Invalid email', code: 'INVALID_EMAIL' });
    }
    if (message.length > 5000 || (name && String(name).length > 120) || (phone && String(phone).length > 40)) {
      return res.status(400).json({ error: 'Mensagem demasiado longa', message_en: 'Message too long', code: 'MESSAGE_TOO_LONG' });
    }

    const { data: operator } = await supabaseAdmin
      .from('operators').select('name, email').eq('slug', req.params.slug).eq('onboarding_complete', true).maybeSingle();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    await supabaseAdmin
      .from('leads')
      .upsert({
        email:         email.trim().toLowerCase(),
        source:        'operator_page',
        language:      'pt',
        operator_type: 'other',
      }, { onConflict: 'email', ignoreDuplicates: false });

    /* A propria mensagem (nome/telefone/conteudo) nunca chegava ao operador
       -- so ficava um registo generico de "lead" (so email), sem o
       conteudo real do que o visitante queria dizer. O operador nunca via
       nada. Envia agora um email real, mesmo helper ja usado para as
       notificacoes de reserva. */
    if (operator.email) {
      /* Responder ao email chega ao visitante. Se o envio falhar, fica registado e e reenviado. */
      enviarEmail({
        to: operator.email,
        replyTo: email.trim(),
        subject: `Nova mensagem de ${name || email} — via a sua página SalDesk`,
        text: `Nome: ${name || 'Não indicado'}\nEmail: ${email}\nTelefone: ${phone || 'Não indicado'}\n\nMensagem:\n${message}`,
      }).catch((err) => console.error('[Contacto] Erro ao enviar email ao operador:', err.message));
    }

    return res.json({ message: 'Mensagem recebida com sucesso' });
  } catch (err) { next(err); }
}

/* ─── Chat publico a serio (widget da pagina do operador) ───
   Ao contrario de slugContact (formulario de contacto de uma via, so gera
   um lead/email), isto e uma conversa real guardada em messages, com o
   mesmo mecanismo ja usado por staff/gestor -- entrega imediata via
   emitToOperator para quem ja estiver com o painel de Mensagens aberto,
   e visivel no historico completo mesmo sem essa entrega em directo
   (o widget publico faz polling do historico, nao tem socket autenticado). */
/* Resposta automatica fora de horas (Definicoes > Perfil Publico). So responde se o operador a ligou, se agora
   esta fora do horario dele e se ele (ou o sistema) ainda nao falou com este hospede nas ultimas
   JANELA_SILENCIO_HORAS. Nunca deixa uma falha aqui afectar a mensagem do hospede. */

/* Duas mensagens do mesmo hospede em simultaneo liam "o sistema ainda nao falou" ao mesmo tempo e
   gravavam duas respostas. Por isso as respostas da mesma conversa (operador + hospede) correm em fila,
   uma de cada vez: a segunda ja ve a primeira. A API corre num so processo (pm2 em modo fork); com
   varias instancias isto teria de passar para a base de dados. */
const filaRespostaAutomatica = new Map();
function emFila(chave, tarefa) {
  const anterior = filaRespostaAutomatica.get(chave) || Promise.resolve();
  const atual = anterior.then(tarefa);
  /* a fila nunca fica presa: o que vem a seguir corre mesmo que esta tarefa falhe (nao falha: apanha tudo) */
  const fim = atual.catch(() => {});
  filaRespostaAutomatica.set(chave, fim);
  fim.then(() => { if (filaRespostaAutomatica.get(chave) === fim) filaRespostaAutomatica.delete(chave); });
  return atual;
}

function enviarRespostaAutomatica(operator, customer, lang) {
  return emFila(`${operator.id}:${customer.id}`, () => responderAutomaticamente(operator, customer, lang));
}

async function responderAutomaticamente(operator, customer, lang) {
  try {
    const config = operator.chat_auto_reply;
    if (!config || config.enabled !== true) return null;

    const desde = new Date(Date.now() - JANELA_SILENCIO_HORAS * 3600 * 1000).toISOString();
    const { data: recentes } = await supabaseAdmin
      .from('messages')
      .select('id')
      .eq('operator_id', operator.id)
      .eq('recipient_id', customer.id)
      .in('sender_type', ['manager', 'staff', 'system'])
      .gte('created_at', desde)
      .limit(1);
    if (!deveResponder({ config, jaFalouRecentemente: (recentes || []).length > 0 })) return null;

    const valida = validarConfig(config).config;
    const { data: msg, error } = await supabaseAdmin
      .from('messages')
      .insert({
        operator_id:    operator.id,
        sender_id:      operator.id,
        sender_type:    'system',
        recipient_id:   customer.id,
        recipient_type: 'guest',
        content:        textoDaResposta(valida, lang),
        message_type:   'direct',
        channel:        'internal',
      })
      .select('id, sender_type, content, channel, delivery_status, created_at')
      .single();
    if (error) throw error;

    emitToOperator(operator.id, 'message:new', { ...msg, sender_id: operator.id, recipient_id: customer.id, recipient_type: 'guest', operator_id: operator.id });
    return msg;
  } catch (err) {
    console.error('[ChatAutoReply] Erro na resposta automatica:', err.message);
    return null;
  }
}

/* Codigo de 6 digitos para quem escreve no chat com o email de um cliente que ja existe:
   so quem le esse email pode abrir a conversa (antes recebia o customer_id e lia tudo). */
function escaparHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function enviarCodigoChat(operator, customer, lang) {
  const chave = `${operator.id}:${customer.id}`;
  if (!chatSessao.podeEnviarCodigo(chave)) return;
  chatSessao.marcarEnvio(chave);
  const codigo = chatSessao.codigoVerificacao(operator.id, customer.id);
  const nome = operator.business_name || operator.name || 'SalDesk';
  const en = lang === 'en';
  const subject = en ? `Your code to continue the conversation with ${nome}` : `Código para continuar a conversa com ${nome}`;
  const linhas = en
    ? [`Your code is ${codigo}.`, 'Type it in the chat on the website to continue the conversation. It is valid for 10 minutes.', 'If you did not ask for this code, you can ignore this email.']
    : [`O seu código é ${codigo}.`, 'Escreva-o no chat da página para continuar a conversa. É válido durante 10 minutos.', 'Se não pediu este código, pode ignorar este email.'];
  const html = `<p>${escaparHtml(linhas[0]).replace(codigo, `<strong style="font-size:20px;letter-spacing:2px">${codigo}</strong>`)}</p><p>${escaparHtml(linhas[1])}</p><p style="color:#6B7280">${escaparHtml(linhas[2])}</p>`;
  try {
    await enviarEmail({ to: customer.email, subject, text: linhas.join('\n\n'), html, fromName: nome, kind: 'chat_codigo', segredos: [String(codigo)] });
  } catch (err) {
    console.error('[chat] codigo nao enviado:', err.message);
  }
}

async function sendGuestChatMessage(req, res, next) {
  try {
    const { slug } = req.params;
    const { customer_id, token, name, email, phone, content } = req.body;
    const lang = req.body.lang === 'en' ? 'en' : 'pt';
    const trimmedContent = String(content || '').trim();
    if (!trimmedContent) return res.status(400).json({ error: 'Mensagem obrigatória', code: 'MISSING_FIELDS' });
    if (trimmedContent.length > 4000) return res.status(400).json({ error: 'Mensagem demasiado longa', code: 'TOO_LONG' });

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, name, business_name, push_subscription, chat_auto_reply, language')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .maybeSingle();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    let customer;
    if (customer_id) {
      if (!chatSessao.chaveValida(operator.id, customer_id, token)) {
        return res.status(403).json({ error: 'Conversa não autorizada. Comece de novo com o seu email.', code: 'CHAT_FORBIDDEN' });
      }
      const { data: existente } = await supabaseAdmin
        .from('customers').select('*').eq('id', customer_id).eq('operator_id', operator.id).maybeSingle();
      if (!existente) return res.status(404).json({ error: 'Conversa não encontrada', code: 'NOT_FOUND' });
      customer = existente;
    } else {
      if (!email || !String(email).trim()) {
        return res.status(400).json({ error: 'Email obrigatório', code: 'MISSING_FIELDS' });
      }
      /* Email que ja e cliente: a mensagem nao e gravada e a conversa so abre com o
         codigo enviado para esse email (o widget guarda a mensagem e reenvia-a). */
      const jaCliente = await procurarClientePorEmail(operator.id, email);
      if (jaCliente) {
        await enviarCodigoChat(operator, jaCliente, lang);
        return res.status(202).json({
          data: { verification_required: true },
          message: lang === 'en' ? 'We sent a code to your email.' : 'Enviámos um código para o seu email.',
        });
      }
      customer = await obterOuCriarCliente(operator.id, {
        name: (name || '').trim() || email.trim(),
        email: email.trim(),
        phone: phone || null,
      });
    }

    /* calculada antes de gravar: sem segredo no servidor falha ja, sem mensagem orfa */
    const tokenConversa = chatSessao.chaveConversa(operator.id, customer.id);

    const { data: msg, error } = await supabaseAdmin
      .from('messages')
      .insert({
        operator_id:    operator.id,
        sender_id:      customer.id,
        sender_type:    'guest',
        recipient_id:   operator.id,
        recipient_type: 'manager',
        content:        trimmedContent,
        message_type:   'direct',
        channel:        'internal',
      })
      .select('id, sender_type, content, channel, delivery_status, created_at')
      .single();
    if (error) throw error;

    emitToOperator(operator.id, 'message:new', { ...msg, sender_id: customer.id, recipient_id: operator.id, recipient_type: 'manager', operator_id: operator.id });

    /* Deduplicacao simples (mesmo padrao de callWaiter) -- evita uma
       notificacao/push por cada mensagem numa rajada da mesma conversa. */
    const { data: recent } = await supabaseAdmin
      .from('notifications')
      .select('id')
      .eq('operator_id', operator.id)
      .eq('notification_type', 'new_message')
      .eq('link', '/mensagens')
      .gte('created_at', new Date(Date.now() - 60_000).toISOString())
      .limit(1);
    if (!recent?.length) {
      await criarAviso(supabaseAdmin, {
        operador: operator,
        tipo: 'new_message',
        chave: 'mensagem_chat',
        params: { cliente: customer.name },
        link: '/mensagens',
      });
      if (operator.push_subscription) {
        notifyOperator(operator, {
          title: 'Nova mensagem',
          body: `${customer.name}: ${trimmedContent.slice(0, 80)}`,
          tag: 'guest-chat',
          url: '/mensagens',
        }).catch(() => {});
      }
    }

    const autoReply = await enviarRespostaAutomatica(operator, customer, lang);

    return res.status(201).json({ data: { message: msg, customer_id: customer.id, token: tokenConversa, ...(autoReply ? { auto_reply: autoReply } : {}) }, message: 'Mensagem enviada' });
  } catch (err) { next(err); }
}

/* POST /:slug/chat/history { customer_id, token } -- a chave vai no corpo, nunca no endereco
   (os endereços ficam nos registos). O GET antigo cai aqui sem chave e e recusado. */
async function getGuestChatHistory(req, res, next) {
  try {
    const { slug } = req.params;
    const customer_id = req.body?.customer_id || req.query?.customer_id;
    const token = req.body?.token;
    if (!customer_id) return res.json({ data: [] });

    const { data: operator } = await supabaseAdmin
      .from('operators').select('id').eq('slug', slug).eq('onboarding_complete', true).maybeSingle();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    if (!chatSessao.chaveValida(operator.id, customer_id, token)) {
      return res.status(403).json({ error: 'Conversa não autorizada. Comece de novo com o seu email.', code: 'CHAT_FORBIDDEN' });
    }

    const { data: customer } = await supabaseAdmin
      .from('customers').select('id').eq('id', customer_id).eq('operator_id', operator.id).maybeSingle();
    if (!customer) return res.json({ data: [] });

    const { data, error } = await supabaseAdmin
      .from('messages')
      .select('id, sender_type, content, channel, delivery_status, created_at')
      .eq('operator_id', operator.id)
      .or(`sender_id.eq.${customer_id},recipient_id.eq.${customer_id}`)
      .order('created_at', { ascending: true })
      .limit(200);
    if (error) throw error;

    return res.json({ data: data || [] });
  } catch (err) { next(err); }
}

/* POST /:slug/chat/verify { email, code } -> { customer_id, token, name }
   Resposta igual para email desconhecido e codigo errado (nao revela quem e cliente).
   5 tentativas erradas por conversa bloqueiam durante 20 minutos. */
async function verifyGuestChat(req, res, next) {
  try {
    const { slug } = req.params;
    const email = String(req.body?.email ?? '').trim();
    const code = String(req.body?.code ?? '').trim();
    if (!email || !code) return res.status(400).json({ error: 'Email e código obrigatórios', code: 'MISSING_FIELDS' });

    const { data: operator } = await supabaseAdmin
      .from('operators').select('id').eq('slug', slug).eq('onboarding_complete', true).maybeSingle();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    const invalido = () => res.status(400).json({ error: 'Código inválido ou expirado.', code: 'INVALID_CODE' });
    const customer = await procurarClientePorEmail(operator.id, email);
    if (!customer) return invalido();

    const chave = `${operator.id}:${customer.id}`;
    if (chatSessao.bloqueado(chave)) {
      return res.status(429).json({ error: 'Demasiadas tentativas. Tente de novo daqui a 20 minutos.', code: 'TOO_MANY_ATTEMPTS' });
    }
    if (!chatSessao.codigoValido(operator.id, customer.id, code)) {
      chatSessao.registarFalha(chave);
      return invalido();
    }
    chatSessao.limparFalhas(chave);
    return res.json({ data: { customer_id: customer.id, token: chatSessao.chaveConversa(operator.id, customer.id), name: customer.name } });
  } catch (err) { next(err); }
}

/* ─── Cotacao de actividade (mesmo calculo que criarReserva) ───
   GET /:slug/units/:unitId/quote?adults=&children=&mode=&voucher=&option=&vehicles=&glang=&date=&time=&pickup=
   O valor mostrado na pagina tem de ser igual ao cobrado: usa precoActividade e
   escolhe entre a oferta (so com date) e o voucher por escolherDesconto, como criarReserva. O pickup
   soma-se depois do desconto. So leitura: nunca cria a saida. */
async function cotarActividade(req, res, next) {
  try {
    const { slug, unitId } = req.params;
    const inteiro = (v, omissao, minimo) => {
      const n = Math.floor(Number(v));
      return Number.isFinite(n) && n >= minimo ? n : omissao;
    };
    const adults = inteiro(req.query.adults, 1, 0);
    const children = inteiro(req.query.children, 0, 0);
    const mode = req.query.mode === 'private' ? 'private' : 'per_person';
    const voucherCode = typeof req.query.voucher === 'string' ? req.query.voucher.trim() : '';
    const texto = (v) => (typeof v === 'string' ? v.trim() : '');
    const optionId = texto(req.query.option);
    const vehicles = texto(req.query.vehicles);
    const guideLanguage = texto(req.query.glang);

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, operator_type')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .single();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('*, pricing_rules(*)')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .single();
    if (!unit || operator.operator_type !== 'activity') {
      return res.status(404).json({ error: 'Serviço não encontrado', code: 'NOT_FOUND' });
    }

    const meta = parseUnitMeta(unit);
    const { date, startTime, erro } = lerDataEHora(req.query, meta);
    if (erro) return res.status(400).json(erro);
    // Com opcoes o modo vem da opcao: o pedido privado sem tabela privada nao se recusa
    const temOpcoes = opcoesDaActividade(meta).length > 0;
    if (!temOpcoes && mode === 'private' && !temPrecoPrivadoConfigurado(meta)) {
      return res.json({ data: {
        lines: [], total: 0, before: null, voucher_ignored: false,
        error: { code: 'INVALID_BOOKING_MODE', message_pt: 'Esta actividade não tem reserva privada disponível', message_en: 'This activity has no private booking available' },
      } });
    }

    const preco = precoActividade(unit, meta, { adults, children, mode, optionId, vehicles, guideLanguage });
    if (preco.error) {
      return res.json({ data: { lines: preco.lines, total: 0, before: null, error: preco.error, voucher_ignored: false } });
    }

    // A oferta so se aplica com uma data escolhida
    const desconto = await escolherDesconto({
      operatorId: operator.id, unitId: unit.id, meta, total: preco.total, date, voucherCode,
    });
    const lines = desconto.line ? [...preco.lines, desconto.line] : [...preco.lines];

    const pessoas = adults + children;
    const porViatura = basePickup(preco) === 'vehicle';
    const { pickup, error: erroPickup } = await resolverPickup(supabaseAdmin, unit, meta, {
      pickupPointId: texto(req.query.pickup), startTime, pessoas, privado: porViatura, viaturas: preco.vehicles,
    });
    const comPickup = (valor) => (pickup ? Math.round((valor + pickup.pickup_total) * 100) / 100 : valor);
    if (pickup) {
      lines.push({ type: 'pickup', description: pickup.pickup_name, quantity: porViatura ? preco.vehicles || 1 : pessoas, total: pickup.pickup_total });
    }
    const mensagens = erroPickup && ERROS_PICKUP[erroPickup.code];
    const error = desconto.error
      || (mensagens ? { code: erroPickup.code, message_pt: mensagens.error, message_en: mensagens.message_en } : null);

    return res.json({ data: {
      lines, total: comPickup(desconto.total), before: desconto.before === null ? null : comPickup(desconto.before),
      error, voucher_ignored: desconto.voucherIgnored,
      voucher_error: desconto.voucherError || null,
    } });
  } catch (err) { next(err); }
}

/* ─── Cotacao de estadia (hotel e rent-a-car), mesmo calculo que criarReserva ───
   GET /:slug/units/:unitId/quote-stay?check_in=&check_out=&driver=1&voucher=
   A pagina mostra este total (regras de preco, motorista e codigo de desconto) em vez de
   calcular noites x preco base, para o turista ver o que vai pagar. */
async function cotarEstadia(req, res, next) {
  try {
    const { slug, unitId } = req.params;
    const texto = (v) => (typeof v === 'string' ? v.trim() : '');
    const checkIn = texto(req.query.check_in);
    const checkOut = texto(req.query.check_out);
    const voucherCode = texto(req.query.voucher);
    const driverIncluded = req.query.driver === '1' || req.query.driver === 'true';

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, operator_type')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .single();
    if (!operator || !['hotel', 'rentacar'].includes(operator.operator_type)) {
      return res.status(404).json({ error: 'Serviço não encontrado', code: 'NOT_FOUND' });
    }
    const rentacar = operator.operator_type === 'rentacar';

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('*, pricing_rules(*)')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .single();
    if (!unit) return res.status(404).json({ error: 'Serviço não encontrado', code: 'NOT_FOUND' });

    const errDatas = validarDatasEstadia(checkIn, checkOut, { rentacar });
    if (errDatas) {
      return res.json({ data: { lines: [], total: 0, before: null, dias: 0, error: errDatas, voucher_error: null } });
    }

    const estadia = precoEstadia(unit, checkIn, checkOut, { rentacar, driverIncluded });
    const desconto = await escolherDesconto({
      operatorId: operator.id, unitId: unit.id, meta: {}, total: estadia.total, date: checkIn, voucherCode,
    });
    const lines = desconto.line ? [...estadia.lines, desconto.line] : estadia.lines;
    return res.json({ data: {
      lines, total: desconto.total, before: desconto.before, dias: estadia.dias,
      error: desconto.error || null, voucher_error: desconto.voucherError || null,
    } });
  } catch (err) { next(err); }
}

/* ─── Unidade específica por slug + unitId ─── */
async function getUnit(req, res, next) {
  try {
    const { slug, unitId } = req.params;

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select(`id, name, slug, operator_type, email, phone, whatsapp, address, logo_url, cover_images, business_name, tagline, currency, description, page_config, brand_color, island_id, islands(name, slug, airport_code), cancellation_policy_pt, cancellation_policy_en, free_cancellation_hours, auto_confirm_bookings, custom_faqs, ${CAMPOS_PLANO}, ${CAMPOS_CREDENCIAIS}`)
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .single();

    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    const { data: unit, error: unitErr } = await supabaseAdmin
      .from('units')
      .select('*, pricing_rules(*)')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .single();

    if (unitErr || !unit) return res.status(404).json({ error: 'Serviço não encontrado', code: 'NOT_FOUND' });

    /* Mesas de restaurante nunca sao individualmente consultaveis pela API
       publica -- sao inventario interno, so acessiveis via o fluxo de
       reserva em criarReserva (a lista de mesas disponiveis vem de
       verificarDisponibilidadeRestaurantePublica, nunca desta rota), nunca
       como "produto" navegavel/indexavel. Pratos/menus de degustacao SAO
       consultaveis -- ganham ficha propria em ServiceDetail.jsx, com o
       widget de reserva completo embutido (pre-pedido ligado a essa mesma
       pagina). */
    const isRestaurantOperator = operator.operator_type === 'restaurant';
    if (isRestaurantOperator && !['menu_item', 'tasting_menu'].includes(unit.unit_type)) {
      return res.status(404).json({ error: 'Serviço não encontrado', code: 'NOT_FOUND' });
    }

    let relatedQuery = supabaseAdmin
      .from('units')
      .select('id, name, description, unit_type, base_price, price_unit, duration_minutes, capacity, images')
      .eq('operator_id', operator.id)
      .eq('status', 'active')
      .neq('id', unitId)
      .limit(3);
    if (isRestaurantOperator) {
      // Nunca sugerir uma mesa como "servico semelhante" -- daria 404 ao clicar.
      relatedQuery = relatedQuery.in('unit_type', ['menu_item', 'tasting_menu']);
    }
    const { data: related } = await relatedQuery;

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { count: recentBookings } = await supabaseAdmin
      .from('reservations')
      .select('id', { count: 'exact', head: true })
      .eq('unit_id', unitId)
      .gte('created_at', thirtyDaysAgo)
      .in('status', ['confirmed', 'checked_in', 'checked_out']);

    return res.json({
      data: { operator: paraPaginaPublica(operator), unit, related: related || [], recent_bookings: recentBookings || 0 },
      message: 'Serviço encontrado',
    });
  } catch (err) { next(err); }
}

/* ─── Chamar empregado (cliente já sentado à mesa, sem autenticação) ─── */
async function callWaiter(req, res, next) {
  try {
    const { slug, unitId } = req.params;

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id, name, operator_type, onboarding_complete, push_subscription, language')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .single();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });
    if (operator.operator_type !== 'restaurant') {
      return res.status(400).json({ error: 'Operador não é um restaurante', code: 'INVALID_OPERATOR_TYPE' });
    }

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('id, name, unit_type, status, operator_id')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .single();
    if (!unit || unit.status !== 'active' ||
        unit.unit_type === 'menu_item' || unit.unit_type === 'tasting_menu') {
      return res.status(404).json({ error: 'Mesa não encontrada', code: 'TABLE_NOT_FOUND' });
    }

    const link = `/unidades?mesa=${unit.id}`;

    /* Deduplicacao simples -- evita duplo-toque acidental a repetir a
       notificacao/push, sem precisar de tabela/coluna nova. */
    const { data: recent } = await supabaseAdmin
      .from('notifications')
      .select('id')
      .eq('operator_id', operator.id)
      .eq('notification_type', 'call_waiter')
      .eq('link', link)
      .gte('created_at', new Date(Date.now() - 90_000).toISOString())
      .limit(1);
    if (recent?.length) {
      return res.json({ data: { alreadyNotified: true }, message: 'Equipa já notificada' });
    }

    await criarAviso(supabaseAdmin, {
      operador: operator,
      tipo: 'call_waiter',
      chave: 'chamar_empregado',
      params: { mesa: unit.name },
      link,
    });

    const avisoChamada = {
      title: 'Mesa a chamar',
      body: `${unit.name} precisa de apoio`,
      tag: 'call-waiter',
      url: '/unidades',
    };
    if (operator.push_subscription) await notifyOperator(operator, avisoChamada);
    await avisarColaboradores(operator.id, avisoChamada);

    return res.status(201).json({ data: { alreadyNotified: false }, message: 'Equipa notificada' });
  } catch (err) { next(err); }
}

/* ─── Criar pedido (cliente sentado à mesa, sem autenticação) ─── */
async function createOrder(req, res, next) {
  try {
    const { slug, unitId } = req.params;
    const { items, notes } = req.body;

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select(`id, name, operator_type, onboarding_complete, push_subscription, language, ${CAMPOS_PLANO}`)
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .single();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });
    if (!reservasAbertas(operator)) return res.status(403).json(RESPOSTA_RESERVAS_FECHADAS);
    if (operator.operator_type !== 'restaurant') {
      return res.status(400).json({ error: 'Operador não é um restaurante', code: 'INVALID_OPERATOR_TYPE' });
    }

    const { data: table } = await supabaseAdmin
      .from('units')
      .select('id, name, unit_type, status, operator_id')
      .eq('id', unitId)
      .eq('operator_id', operator.id)
      .single();
    if (!table || table.status !== 'active' ||
        table.unit_type === 'menu_item' || table.unit_type === 'tasting_menu') {
      return res.status(404).json({ error: 'Mesa não encontrada', code: 'TABLE_NOT_FOUND' });
    }

    const validado = await validarItensPedido(operator.id, items);
    if (validado.error) return res.status(validado.error.status).json(validado.error.body);
    const { cleanItems, dishMap, totalPrice } = validado;

    const { data: order, error: orderErr } = await supabaseAdmin
      .from('orders')
      .insert({
        operator_id: operator.id,
        unit_id: table.id,
        source: 'qr',
        notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
        total_price: totalPrice,
      })
      .select('*')
      .single();
    if (orderErr) throw orderErr;

    const { data: orderItems, error: itemsErr } = await supabaseAdmin
      .from('order_items')
      .insert(cleanItems.map(i => {
        const d = dishMap.get(i.unit_id);
        return { order_id: order.id, unit_id: d.id, unit_name: d.name, unit_price: d.base_price, quantity: i.quantity, notes: i.notes };
      }))
      .select('*');
    if (itemsErr) {
      // Sem itens o pedido nao serve a cozinha: apaga-o para o cliente poder voltar a enviar
      const { error: errApagar } = await supabaseAdmin.from('orders').delete().eq('id', order.id).eq('operator_id', operator.id);
      if (errApagar) console.error('[Pedidos] Falha a apagar pedido sem itens:', errApagar.message);
      throw itemsErr;
    }

    await criarAviso(supabaseAdmin, {
      operador: operator,
      tipo: 'new_order',
      chave: 'novo_pedido',
      params: { mesa: table.name, itens: cleanItems.length },
      link: '/pedidos',
    });

    const avisoPedido = {
      title: 'Novo pedido',
      body: `${table.name} fez um novo pedido`,
      tag: 'new-order',
      url: '/pedidos',
    };
    if (operator.push_subscription) await notifyOperator(operator, avisoPedido);
    await avisarColaboradores(operator.id, avisoPedido);

    return res.status(201).json({ data: { order, items: orderItems }, message: 'Pedido enviado' });
  } catch (err) { next(err); }
}

/* ─── Avaliações de uma unidade específica ─── */
async function getUnitReviews(req, res, next) {
  try {
    const { slug, unitId } = req.params;

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .single();

    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    const { data: reservationIds } = await supabaseAdmin
      .from('reservations')
      .select('id')
      .eq('unit_id', unitId)
      .eq('operator_id', operator.id);

    const resIds = (reservationIds || []).map(r => r.id);
    let reviews = [];
    /* Classificacao propria desta experiencia, sobre TODAS as suas avaliacoes publicas (a lista
       abaixo so traz as 20 mais recentes). null quando so ha avaliacoes do operador (fallback) --
       o Google (dados estruturados) so pode usar esta. */
    let unitRating = null;

    if (resIds.length > 0) {
      const { data: notas } = await supabaseAdmin
        .from('reviews')
        .select('rating')
        .in('reservation_id', resIds)
        .eq('is_public', true);
      const validas = (notas || []).map(n => Number(n.rating)).filter(n => n >= 1 && n <= 5);
      if (validas.length) {
        unitRating = { avg: Math.round((validas.reduce((s, n) => s + n, 0) / validas.length) * 10) / 10, count: validas.length };
      }

      const { data: unitReviews } = await supabaseAdmin
        .from('reviews')
        .select('id, rating, comment, reply_text, created_at, customer_id, helpful_count, reservations(customer_name)')
        .in('reservation_id', resIds)
        .eq('is_public', true)
        .not('rating', 'is', null)
        .order('created_at', { ascending: false })
        .limit(20);
      reviews = unitReviews || [];
    }
    const daUnidade = reviews.length > 0;

    if (reviews.length === 0) {
      const { data: opReviews } = await supabaseAdmin
        .from('reviews')
        .select('id, rating, comment, reply_text, created_at, customer_id, helpful_count, reservations(customer_name)')
        .eq('operator_id', operator.id)
        .eq('is_public', true)
        .not('rating', 'is', null)
        .order('created_at', { ascending: false })
        .limit(20);
      reviews = opReviews || [];
    }

    const custIds = [...new Set(reviews.map(r => r.customer_id).filter(Boolean))];
    let custMap = {};
    if (custIds.length) {
      const { data: customers } = await supabaseAdmin
        .from('customers')
        .select('id, name, country_code')
        .in('id', custIds);
      (customers || []).forEach(c => { custMap[c.id] = c; });
    }

    const enriched = reviews.map(r => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      reply_text: r.reply_text,
      created_at: r.created_at,
      author_name: nomePublico(custMap[r.customer_id]?.name || r.reservations?.customer_name) || 'Cliente',
      country_code: custMap[r.customer_id]?.country_code || null,
      helpful_count: r.helpful_count || 0,
    }));

    return res.json({
      data: enriched,
      scope: daUnidade ? 'unit' : (enriched.length ? 'operator' : null),
      unit_rating: unitRating,
    });
  } catch (err) { next(err); }
}

/* ─── Marcar avaliacao como util (visitante anonimo) ───
   Sem conta necessaria -- o frontend impede votos repetidos no mesmo
   browser via localStorage (mesmo padrao ja usado pela wishlist anonima
   do Conect). Aqui so confirmamos que a avaliacao pertence mesmo ao
   operador/unidade do slug antes de incrementar, nunca um id solto. */
async function marcarReviewUtil(req, res, next) {
  try {
    const { slug, unitId, reviewId } = req.params;

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('id')
      .eq('slug', slug)
      .eq('onboarding_complete', true)
      .single();
    if (!operator) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    const { data: review } = await supabaseAdmin
      .from('reviews')
      .select('id, helpful_count, reservation_id, operator_id')
      .eq('id', reviewId)
      .eq('operator_id', operator.id)
      .eq('is_public', true)
      .maybeSingle();
    if (!review) return res.status(404).json({ error: 'Avaliação não encontrada', code: 'NOT_FOUND' });

    const { data: updated, error } = await supabaseAdmin
      .from('reviews')
      .update({ helpful_count: (review.helpful_count || 0) + 1 })
      .eq('id', reviewId)
      .select('helpful_count')
      .single();
    if (error) throw error;

    return res.json({ data: { helpful_count: updated.helpful_count } });
  } catch (err) { next(err); }
}

/* ─── Estado do site publico (modo manutencao) ───
   O toggle "Modo manutencao" (Sistema -> Definicoes, chave coming_soon_mode)
   so gravava em cms_settings -- nada no site estatico alguma vez lia isto,
   por isso liga-lo nao mostrava pagina nenhuma aos visitantes. website/index.html
   consulta este endpoint (sem auth, tem de responder rapido e nunca bloquear
   o site se falhar). */
async function getSiteStatus(req, res, next) {
  try {
    const { data } = await supabaseAdmin
      .from('cms_settings')
      .select('key, value')
      .in('key', ['coming_soon_mode', 'maintenance_message', 'invite_only']);
    const map = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
    return res.json({
      data: {
        maintenance_mode:    map.coming_soon_mode === 'true',
        maintenance_message: map.maintenance_message || '',
        invite_only:         map.invite_only === 'true',
      },
    });
  } catch (err) { next(err); }
}

/* ─── Relatório de impacto público (sem auth) ─── */
async function getImpact(req, res, next) {
  try {
    /* Operadores de demonstracao (dados fabricados para visitantes experimentarem)
       nunca podem entrar nestas estatisticas -- partilhadas publicamente, incluindo
       com o Ministerio do Turismo. */
    const { data: demoOps } = await supabaseAdmin.from('operators').select('id').eq('is_demo', true);
    const demoIds = (demoOps || []).map((o) => o.id);
    const excludeDemo = (query) => (demoIds.length ? query.not('operator_id', 'in', `(${demoIds.join(',')})`) : query);

    const { count: operatorsTotal } = await supabaseAdmin
      .from('operators')
      .select('*', { count: 'exact', head: true })
      .eq('onboarding_complete', true)
      .eq('is_demo', false);

    const { data: opTypes } = await supabaseAdmin
      .from('operators')
      .select('operator_type')
      .eq('onboarding_complete', true)
      .eq('is_demo', false);

    const { data: opIslands } = await supabaseAdmin
      .from('operators')
      .select('island_id')
      .eq('onboarding_complete', true)
      .eq('is_demo', false)
      .not('island_id', 'is', null);
    const islandsCount = new Set((opIslands || []).map((o) => o.island_id)).size || 1;

    const typeMap = {};
    (opTypes || []).forEach((o) => {
      typeMap[o.operator_type] = (typeMap[o.operator_type] || 0) + 1;
    });

    const { count: reservationsTotal } = await excludeDemo(
      supabaseAdmin
        .from('reservations')
        .select('*', { count: 'exact', head: true })
        .in('status', ['confirmed', 'checked_in', 'checked_out', 'cancelled'])
    );

    const { count: clientsTotal } = await excludeDemo(
      supabaseAdmin
        .from('customers')
        .select('*', { count: 'exact', head: true })
    );

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const cutoff = sixMonthsAgo.toISOString();

    const { data: opMonthly } = await supabaseAdmin
      .from('operators')
      .select('created_at')
      .eq('onboarding_complete', true)
      .eq('is_demo', false)
      .gte('created_at', cutoff);

    const { data: resMonthly } = await excludeDemo(
      supabaseAdmin
        .from('reservations')
        .select('created_at, operator_id')
        .gte('created_at', cutoff)
        .in('status', ['confirmed', 'checked_in', 'checked_out'])
    );

    function aggregateByMonth(rows) {
      const map = {};
      (rows || []).forEach((r) => {
        const m = r.created_at.substring(0, 7);
        map[m] = (map[m] || 0) + 1;
      });
      const result = [];
      for (let i = 5; i >= 0; i--) {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - i);
        const key = d.toISOString().substring(0, 7);
        result.push({ month: key, count: map[key] || 0 });
      }
      return result;
    }

    return res.json({
      data: {
        operators_total:      operatorsTotal  || 0,
        reservations_total:   reservationsTotal || 0,
        clients_total:        clientsTotal    || 0,
        islands_count:        islandsCount,
        operator_types:       typeMap,
        monthly_operators:    aggregateByMonth(opMonthly),
        monthly_reservations: aggregateByMonth(resMonthly),
      }
    });
  } catch (err) {
    next(err);
  }
}

/* ─── Submissão de candidatura de operador (website) ─── */
async function submitLead(req, res, next) {
  try {
    const {
      nome, email, telefone, whatsapp, funcao,
      nome_negocio, tipo_negocio, localizacao, anos_operacao, clientes_mes,
      tem_site, url_site, como_gere_reservas, desafios, num_funcionarios, otas, volume_mensal,
      plano_interesse, quando_comecar, como_soube, disponivel_demo, horario_contacto,
      comentarios, aceita_termos, aceita_comunicacoes, ref,
    } = req.body;

    if (!nome || !email || !email.includes('@')) {
      return res.status(400).json({ error: 'Nome e email são obrigatórios', code: 'MISSING_FIELDS' });
    }
    if (!aceita_termos) {
      return res.status(400).json({ error: 'Deve aceitar os termos e condições', code: 'TERMS_REQUIRED' });
    }

    /* Programa de referencia entre operadores -- "ref" e o slug do operador
       que partilhou o link (saldesk.cv/operadores.html?ref={slug}), nunca
       o proprio slug de quem se candidata (nao faz sentido um operador
       "indicar-se a si proprio"). Falha silenciosa se o slug nao existir --
       nunca bloquear a candidatura por causa de um link de indicacao
       invalido/copiado errado. */
    let referredByOperatorId = null;
    if (ref && typeof ref === 'string') {
      const { data: referrer } = await supabaseAdmin
        .from('operators')
        .select('id')
        .eq('slug', ref.trim().toLowerCase())
        .maybeSingle();
      if (referrer) referredByOperatorId = referrer.id;
    }

    /* operator_leads, nao leads -- e a tabela que TODO o painel de pipeline
       do fundador (AdminPipeline.jsx/adminController.js) realmente le e
       escreve. Gravar em "leads" (tabela diferente, nunca lida pelo painel)
       deixava candidaturas reais de operadores completamente invisiveis ao
       fundador -- confirmado ao vivo: operator_leads parada desde 2026-07-02,
       leads a receber candidaturas reais ate hoje, sem ninguem dar por isso. */
    const { error } = await supabaseAdmin
      .from('operator_leads')
      .insert({
        email:               email.trim().toLowerCase(),
        nome:                nome,
        operator_type:       tipo_negocio || 'other',
        language:            'pt',
        source:              'operadores_form',
        telefone,
        whatsapp:            whatsapp || null,
        funcao:              funcao || null,
        nome_negocio:        nome_negocio || null,
        tipo_negocio:        tipo_negocio || null,
        localizacao:         localizacao || null,
        anos_operacao:       anos_operacao || null,
        clientes_mes:        clientes_mes || null,
        tem_site:            !!tem_site,
        url_site:            url_site || null,
        como_gere_reservas:  Array.isArray(como_gere_reservas) ? como_gere_reservas : [],
        desafios:            Array.isArray(desafios) ? desafios : [],
        num_funcionarios:    num_funcionarios || null,
        otas:                Array.isArray(otas) ? otas : [],
        volume_mensal:       volume_mensal || null,
        plano_interesse:     plano_interesse || null,
        quando_comecar:      quando_comecar || null,
        como_soube:          como_soube || null,
        disponivel_demo:     !!disponivel_demo,
        horario_contacto:    horario_contacto || null,
        comentarios:         comentarios || null,
        aceita_termos:       !!aceita_termos,
        aceita_comunicacoes: !!aceita_comunicacoes,
        status:              'novo',
        referred_by_operator_id: referredByOperatorId,
      });

    if (error) throw error;

    const linha = (l, v) => v ? `<tr><td style="padding:4px 12px 4px 0;color:#6B7280;font-size:13px">${l}</td><td style="padding:4px 0;font-size:13px;font-weight:500">${Array.isArray(v) ? v.join(', ') : v}</td></tr>` : '';
    const html = `
<div style="font-family:sans-serif;max-width:600px">
  <h2 style="color:#0D5470">Nova candidatura — SalDesk</h2>
  <table>
    ${linha('Nome', nome)}
    ${linha('Email', email)}
    ${linha('Telefone', telefone)}
    ${linha('Função', funcao)}
    ${linha('Negócio', nome_negocio)}
    ${linha('Tipo', tipo_negocio)}
    ${linha('Localização', localizacao)}
    ${linha('Há quanto tempo', anos_operacao)}
    ${linha('Clientes/mês', clientes_mes)}
    ${linha('Site', url_site || (tem_site ? 'Sim' : 'Não'))}
    ${linha('Gere reservas via', Array.isArray(como_gere_reservas) ? como_gere_reservas : [])}
    ${linha('Desafios', Array.isArray(desafios) ? desafios : [])}
    ${linha('Funcionários', num_funcionarios)}
    ${linha('OTAs', Array.isArray(otas) ? otas : [])}
    ${linha('Volume mensal', volume_mensal)}
    ${linha('Plano de interesse', plano_interesse)}
    ${linha('Quando começar', quando_comecar)}
    ${linha('Como soube', como_soube)}
    ${linha('Demo disponível', disponivel_demo ? 'Sim' : 'Não')}
    ${linha('Horário preferido', horario_contacto)}
    ${linha('Comentários', comentarios)}
  </table>
</div>`;

    enviarEmail({
      to: process.env.CONTACT_EMAIL || 'contacto@saldesk.cv',
      subject: `[Candidatura] ${nome_negocio || nome} — ${tipo_negocio || 'Novo operador'}`,
      html,
      text: `Nova candidatura de ${nome} (${email}) — ${nome_negocio || ''} [${tipo_negocio || ''}]`,
    }).catch(err => console.error('[Email] Erro ao enviar notificação de lead:', err.message));
    enviarEmail({
      to: email,
      subject: 'Recebemos a sua candidatura — SalDesk',
      html: `<div style="font-family:sans-serif;max-width:600px">
  <h2 style="color:#0D5470">Olá ${nome},</h2>
  <p>Recebemos a sua candidatura para aderir à SalDesk.</p>
  <p>A nossa equipa irá entrar em contacto consigo em até 24 horas.</p>
  <p>Enquanto isso, pode explorar a plataforma em <a href="https://saldesk.cv" style="color:#0D5470">saldesk.cv</a>.</p>
  <br/><p style="color:#6B7280;font-size:13px">Rits Delgado, Founder · hello@saldesk.cv</p>
</div>`,
      text: `Olá ${nome}, recebemos a sua candidatura. Entraremos em contacto em até 24 horas. Rits Delgado, Founder.`,
    }).catch(err => console.error('[Email] Erro ao enviar confirmacao ao candidato:', err.message));

    return res.json({ message: 'Candidatura recebida com sucesso' });
  } catch (err) { next(err); }
}

/* Conect: lista de categorias para filtros do catalogo publico e para o
   Select de categoria no UnitForm do operador (ambos consomem a mesma
   tabela em vez de listas hardcoded duplicadas). */
async function getExperienceCategories(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('experience_categories')
      .select('id, slug, label_pt, label_en, parent_id')
      .order('label_pt');
    if (error) throw error;
    return res.json({ data: data || [], message: 'Categorias listadas' });
  } catch (err) { next(err); }
}

/* Lista de ilhas de Cabo Verde -- usada no picker do onboarding, na
   previsao meteorologica por operador e na lista de recolha do rent-a-car. */
async function listIslands(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('islands')
      .select('id, name, slug, lat, lng, airport_code')
      .order('name');
    if (error) throw error;
    return res.json({ data: data || [] });
  } catch (err) { next(err); }
}

/* Pontos turisticos de Cabo Verde (cms_landmarks) -- conteudo editorial,
   sem ligacao a operador/reserva. ?island=<slug> filtra por ilha. */
async function listLandmarks(req, res, next) {
  try {
    let q = supabaseAdmin.from('cms_landmarks').select('*').order('name_pt');
    if (req.query.island) q = q.eq('island_slug', req.query.island);
    if (req.query.slug) q = q.eq('slug', req.query.slug);
    const { data, error } = await q;
    if (error) throw error;
    return res.json({ data: data || [] });
  } catch (err) { next(err); }
}

module.exports = {
  cotarEstadia,
  getOperador,
  listIslands,
  listLandmarks,
  trackView,
  verificarDisponibilidadePublica,
  getSlotAvailability,
  getAvailabilityMonth,
  getPickups,
  verificarDisponibilidadeRestaurantePublica,
  criarReserva,
  discover,
  discoverUnits,
  operatorLogos,
  cmsExperiences,
  cmsEvents,
  cmsBanners,
  publicReviews,
  publicContact,
  slugReviews,
  slugContact,
  sendGuestChatMessage,
  getGuestChatHistory,
  verifyGuestChat,
  getUnit,
  cotarActividade,
  callWaiter,
  createOrder,
  getUnitReviews,
  marcarReviewUtil,
  submitLead,
  getImpact,
  getSiteStatus,
  getExperienceCategories,
};

/* ─── CMS público para o website ─────────────────────────────── */
async function getCmsPublic(req, res) {
  try {
    const [pricing, testimonials, faqs, hero] = await Promise.all([
      supabaseAdmin.from('cms_pricing').select('*').order('price_eur'),
      supabaseAdmin.from('cms_testimonials').select('*').order('order_index'),
      supabaseAdmin.from('cms_faqs').select('*').order('order_index'),
      supabaseAdmin.from('cms_settings').select('*').in('key', [
        'hero_title_pt','hero_title_en','hero_subtitle_pt','hero_subtitle_en',
        'site_launch_date','site_operators_count','site_revenue_saved'
      ]),
    ]);

    const heroMap = {};
    (hero.data || []).forEach(r => { heroMap[r.key] = r.value; });

    return res.json({
      data: {
        pricing:      pricing.data || [],
        testimonials: testimonials.data || [],
        faqs:         faqs.data || [],
        hero:         heroMap,
      }
    });
  } catch (err) {
    return res.status(500).json({ error: 'Erro interno' });
  }
}

module.exports = Object.assign(module.exports, { getCmsPublic });
