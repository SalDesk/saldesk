const { supabaseAdmin } = require('../config/supabase');
const { cancelarPorReserva: cancelarMensagensDaReserva } = require('../messaging/outbox');
const { addDays, verificarDisponibilidade, calcularPreco, verificarDisponibilidadeMesa, DEFAULT_SEATING_MINUTES, parseUnitMeta, verificarDisponibilidadeSlot, calcularPrecoPrivado, temPrecoPrivadoConfigurado, precoActividade, normalizarHora, hojeEHoraCaboVerde, diaBloqueado, verificarLugarDia, perdeuOLugar, ocupaDiaInteiro, modoPorDefeito } = require('../helpers/bookingHelpers');
const { obterOuCriarSaida, saidasEmLote, resolverPickup, basePickup, precoPickup, horaRecolha, erroDeLugar, ERROS_PICKUP } = require('../helpers/saidas');
const { opcoesDaActividade, opcaoEscolhida, opcaoMaisBarata, linhasNotasOpcao } = require('../helpers/opcoesActividade');
const { obterOuCriarCliente, actualizarStatsCheckout } = require('../helpers/customerHelper');
const { enviarEmail } = require('../helpers/emailHelper');
const { confirmacaoClienteEmail, notificacaoOperadorEmail } = require('../helpers/emailTemplates');
const { criarNotificacaoViajante } = require('../helpers/travelerNotificationHelper');
const { frontendBase } = require('../utils/urls');
const { lerFiltrosDeData, aplicarFiltrosDeData } = require('../helpers/reservationFilters');
const { aoCancelarReservaDoVendedor, aoCancelarReservaDoPrestador } = require('../helpers/cancelamentoParceiro');
const { verificarViatura } = require('../helpers/viaturaReserva');
const { cancelarAtribuicoesDaReserva } = require('../helpers/atribuicoesReserva');
const { cancelarPrePedidosDaReserva, entregarPrePedidosDaReserva } = require('../helpers/prePedidosReserva');
const { criarAviso } = require('../helpers/textosAvisos');
const { hotelDoCliente } = require('../helpers/hotelCliente');
const { avisarGyg } = require('../services/gygAviso');

const STATUS_NOTIFICACAO = {
  confirmed:   (opName) => `A sua reserva com ${opName} foi confirmada.`,
  checked_in:  (opName) => `Bom check-in! A sua estadia/actividade com ${opName} começou.`,
  checked_out: (opName) => `A sua reserva com ${opName} terminou. Já pode deixar uma avaliação.`,
  cancelled:   (opName) => `A sua reserva com ${opName} foi cancelada.`,
};

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

const TRANSICOES = {
  pending:    ['confirmed', 'cancelled', 'no_show'],
  confirmed:  ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['checked_out', 'cancelled'],
  checked_out: [],
  cancelled:  [],
  no_show:    [],
};

async function listar(req, res, next) {
  try {
    const { status, unit_id, seller_id, payment_status, order_by, limit } = req.query;
    const filtros = lerFiltrosDeData(req.query);

    /* payment_status: um valor ou varios separados por virgula (ex.: 'pending,partial' = por regularizar) */
    let estadosPagamento = null;
    if (payment_status !== undefined && payment_status !== '') {
      estadosPagamento = typeof payment_status === 'string'
        ? payment_status.split(',').map((v) => v.trim())
        : [];
      if (!estadosPagamento.length || !estadosPagamento.every((v) => /^[a-z_]+$/.test(v))) {
        return res.status(400).json({ error: `payment_status inválido: ${String(payment_status).slice(0, 60)}`, code: 'INVALID_PAYMENT_STATUS' });
      }
    }

    /* order_by: 'check_in' (omissao) ou 'created_at' (as criadas mais recentemente, ex.: "Reservas recentes");
       limit: inteiro 1-500 (sem limit devolve tudo, como antes) */
    if (order_by !== undefined && order_by !== '' && !['check_in', 'created_at'].includes(order_by)) {
      return res.status(400).json({ error: 'order_by inválido (check_in ou created_at)', code: 'INVALID_ORDER_BY' });
    }
    let limite = null;
    if (limit !== undefined && limit !== '') {
      limite = typeof limit === 'string' && /^\d+$/.test(limit) ? Number(limit) : NaN;
      if (!Number.isInteger(limite) || limite < 1 || limite > 500) {
        return res.status(400).json({ error: 'limit inválido (inteiro entre 1 e 500)', code: 'INVALID_LIMIT' });
      }
    }

    let q = supabaseAdmin
      .from('reservations')
      .select('*, units(name, unit_type), fleet(name, capacity)')
      .eq('operator_id', getOperatorId(req))
      .order(order_by === 'created_at' ? 'created_at' : 'check_in', { ascending: false });

    /* esconde as reservas que o proprio cliente substituiu por uma nova (retencao antiga) */
    q = q.or('cancel_reason.is.null,cancel_reason.neq.replaced');
    if (status) q = q.eq('status', status);
    if (estadosPagamento) q = q.in('payment_status', estadosPagamento);
    if (unit_id) q = q.eq('unit_id', unit_id);
    q = aplicarFiltrosDeData(q, filtros);
    // Vendedor so pode ver as suas proprias reservas; operador pode filtrar por qualquer vendedor
    if (req.staff && !req.operator) q = q.eq('seller_id', req.staff.id);
    else if (seller_id) q = q.eq('seller_id', seller_id);
    if (limite) q = q.limit(limite);

    const { data, error } = await q;
    if (error) throw error;

    return res.json({ data, message: 'Reservas listadas' });
  } catch (err) {
    if (err.status === 400 && (err.code === 'INVALID_DATE' || err.code === 'INVALID_RANGE')) {
      return res.status(400).json({ error: err.message, code: err.code });
    }
    next(err);
  }
}

/* Apaga uma reserva acabada de gravar que nao pode ficar (perdeu o lugar, ou falhou a verificacao) */
async function desfazerReserva(operatorId, { id, unit_id: unitId }) {
  const { error } = await supabaseAdmin.from('reservations').delete().eq('id', id).eq('operator_id', operatorId);
  if (error) throw error;
  avisarGyg(unitId);
}

/* Corpo do 409 quando nao ha lugar porque a saida desse dia e hora esta fechada ou cancelada; senao null */
async function recusaSaidaFechada(unit, date, time) {
  if (!unit.uses_departures) return null;
  const saida = ((await saidasEmLote(supabaseAdmin, unit.id, date, addDays(date, 1)))[date] || {})[normalizarHora(time)];
  if (!saida || saida.status === 'open') return null;
  const { status, ...corpo } = erroDeLugar({ message: 'DEPARTURE_CLOSED' });
  return corpo;
}

async function criar(req, res, next) {
  try {
    const { unit_id, customer_name, customer_email, customer_phone, customer_country,
            check_in, check_out, guests, notes, notes_internal, notes_guest,
            total_amount, source, payment_method, payment_status, fleet_id,
            start_time, duration_minutes, driver_included, booking_mode, whatsapp_opt_in,
            option_id, vehicles, pickup_point_id } = req.body;

    if (!unit_id || !customer_name || !customer_email || !check_in || !check_out) {
      return res.status(400).json({ error: 'Campos obrigatórios em falta', code: 'MISSING_FIELDS' });
    }
    if (check_out < check_in) {
      return res.status(400).json({ error: 'Checkout não pode ser anterior ao check-in', code: 'INVALID_DATES' });
    }

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('*, pricing_rules(*), operators(operator_type)')
      .eq('id', unit_id)
      .eq('operator_id', getOperatorId(req))
      .single();

    if (!unit) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }
    /* Pratos/menus de degustacao do Menu Digital sao guardados como "units"
       (unit_type 'menu_item'/'tasting_menu') do mesmo operador -- nunca sao
       mesas reservaveis. O dropdown do staff ja os exclui; isto e so defesa
       em profundidade contra um pedido directo a API. */
    if (unit.unit_type === 'menu_item' || unit.unit_type === 'tasting_menu') {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    /* Reserva de restaurante criada pelo staff (ex. por telefone) tem de
       carregar uma hora real, tal como o fluxo publico -- caso contrario
       fica invisivel a reservations_no_overlap_time (048) e a atribuicao
       automatica do cliente podia reservar a mesma mesa por cima sem
       detectar conflito. Staff continua a escolher a mesa directamente. */
    const isRestaurant = unit.operators?.operator_type === 'restaurant';
    const isRentacar   = unit.operators?.operator_type === 'rentacar';
    const isActivity   = unit.operators?.operator_type === 'activity';
    /* Uma actividade e de um so dia, seja qual for o check_out enviado: com noites, o preco passava
       a ser por dia em vez de por pessoa. */
    const checkOut = isActivity ? check_in : check_out;
    if (isRestaurant && !start_time) {
      return res.status(400).json({ error: 'Hora da reserva é obrigatória', code: 'MISSING_FIELDS' });
    }
    const finalDuration = isRestaurant ? (Number(duration_minutes) || DEFAULT_SEATING_MINUTES) : null;

    /* Actividade com slots de hora configurados (TourForm's TimeSlotsEditor)
       -- staff tem de escolher um slot real, tal como o fluxo publico
       (publicController.criarReserva), para as duas vias competirem pela
       mesma capacidade em vez de o staff conseguir sobrepor-se ao limite. */
    const unitMetaCriar = parseUnitMeta(unit);
    const activitySlots = Array.isArray(unitMetaCriar.time_slots) ? unitMetaCriar.time_slots : [];

    /* Reserva de grupo/privada -- preco fixo (unitMeta.price_private) ou por
       escaloes de numero de pessoas (unitMeta.price_tiers), ocupa o slot/dia
       inteiro em exclusivo. Mesmo mecanismo do lado publico
       (publicController.criarReserva) -- so permitido se a unidade tiver
       mesmo algum preco privado configurado. */
    const numPessoas = guests || 1;
    /* Actividade com opcoes (variantes): o preco e o modo vem da opcao escolhida; sem opcao
       (ou desconhecida -- clientes antigos) usa-se a mais barata. Operadores nunca sao
       recusados pelo preco (R1) e o suplemento de idioma nao se aplica neste caminho. */
    const temOpcoes = !isRestaurant && opcoesDaActividade(unitMetaCriar).length > 0;
    let precoOpcao = null;
    let isGroupBooking = false;
    if (temOpcoes) {
      const opcaoId = opcaoEscolhida(unitMetaCriar, option_id) ? option_id : opcaoMaisBarata(unitMetaCriar).id;
      precoOpcao = precoActividade(unit, unitMetaCriar, {
        adults: numPessoas, children: 0, optionId: opcaoId, vehicles, semSuplemento: true,
      });
      isGroupBooking = precoOpcao.mode === 'private';
    } else if (!isRestaurant && (booking_mode || (isActivity && modoPorDefeito(unit, unitMetaCriar))) === 'private') {
      if (!temPrecoPrivadoConfigurado(unitMetaCriar)) {
        return res.status(400).json({ error: 'Esta actividade não tem reserva privada disponível', code: 'INVALID_BOOKING_MODE' });
      }
      isGroupBooking = true;
    }

    let activitySlotTime = null;
    let capacidadeLugar = ocupaDiaInteiro(unitMetaCriar) ? 0 : Number(unit.capacity) || 0; // a do horario, quando ha horarios
    let disponivel;
    if (isRestaurant) {
      disponivel = await verificarDisponibilidadeMesa(supabaseAdmin, unit_id, check_in, start_time, finalDuration);
    } else if (activitySlots.length > 0) {
      const slotEscolhido = activitySlots.find((s) => String(s.time).slice(0, 5) === String(start_time || '').slice(0, 5));
      if (!slotEscolhido) {
        return res.status(400).json({ error: 'Horário inválido para esta actividade', code: 'INVALID_TIME_SLOT' });
      }
      activitySlotTime = slotEscolhido.time;
      capacidadeLugar = Number(slotEscolhido.capacity) || 0;
      disponivel = await verificarDisponibilidadeSlot(supabaseAdmin, unit_id, check_in, slotEscolhido.time, Number(guests || 1), capacidadeLugar, null, isGroupBooking);
    } else if (isActivity) {
      /* Actividade sem horarios: varias reservas no mesmo dia ate a capacidade */
      disponivel = await verificarLugarDia(supabaseAdmin, unit, check_in, Number(numPessoas), isGroupBooking);
    } else {
      disponivel = await verificarDisponibilidade(supabaseAdmin, unit_id, check_in, checkOut, null, { comHolds: true });
    }
    if (!disponivel) {
      const fechada = activitySlotTime && await recusaSaidaFechada(unit, check_in, activitySlotTime);
      if (fechada) return res.status(409).json(fechada);
      return res.status(409).json({ error: isRestaurant ? 'Mesa indisponível nesse horário' : activitySlots.length ? 'Sem vagas neste horário' : 'Unidade indisponível nas datas seleccionadas', code: 'UNAVAILABLE' });
    }

    // calcularPreco e por noite/dia (hotel, rent-a-car) — reservas de um so dia
    // (tours/actividades, cobrados por pessoa) ficariam sempre a 0 nesse calculo,
    // por isso usam antes base_price * numero de pessoas (mesma logica de
    // publicController.criarReserva, para o motor de precos nao divergir consoante
    // quem cria a reserva).
    let dias = 0;
    let total;
    if (precoOpcao || isGroupBooking || checkOut === check_in) {
      const precoAct = precoOpcao
        || precoActividade(unit, unitMetaCriar, { adults: numPessoas, children: 0, mode: isGroupBooking ? 'private' : 'per_person', semSuplemento: true });
      /* O dono nunca e recusado pelo preco (pode escrever o total). Um colaborador nao pode: sem
         preco valido a reserva dele ficava confirmada a 0. */
      if (req.staff && isActivity && precoAct.error) {
        const { code, message_pt, message_en } = precoAct.error;
        return res.status(400).json({ error: message_pt, message_en, code });
      }
      total = precoAct.total;
    } else {
      const calc = calcularPreco(unit, check_in, checkOut);
      total = calc.total;
      dias = calc.dias;
    }

    /* Motorista incluido -- mesma sobretaxa real do lado publico
       (publicController.criarReserva), para o preco nao divergir consoante
       quem cria a reserva. */
    let chauffeurPrice = 0;
    if (isRentacar && driver_included && dias > 0) {
      const vehicleMeta = parseUnitMeta(unit);
      if (vehicleMeta.chauffeur_daily_rate) {
        chauffeurPrice = Math.round(Number(vehicleMeta.chauffeur_daily_rate) * dias * 100) / 100;
        total = Math.round((total + chauffeurPrice) * 100) / 100;
      }
    }

    /* Local de recolha (so actividades). No painel nunca e obrigatorio: so se recusa um local que a
       actividade nao tem. O preco e por pessoa ou por viatura (basePickup). */
    let pickup = null;
    if (isActivity && pickup_point_id) {
      const base = precoOpcao || { mode: isGroupBooking ? 'private' : 'per_person', vehicles: null };
      const escolha = await resolverPickup(supabaseAdmin, unit, unitMetaCriar, {
        pickupPointId: pickup_point_id, startTime: activitySlotTime, pessoas: Number(numPessoas),
        privado: basePickup(base) === 'vehicle', viaturas: base.vehicles,
      });
      if (escolha.error) {
        return res.status(400).json({ ...ERROS_PICKUP[escolha.error.code], code: escolha.error.code });
      }
      pickup = escolha.pickup;
      total = arred2(total + pickup.pickup_total);
    }

    /* So o dono da conta pode escrever outro total (final, ja com a recolha). O de um colaborador
       e sempre o do servidor. */
    const finalPrice = (req.operator && total_amount !== undefined && total_amount !== null) ? Number(total_amount) : total;
    const finalSource = source || 'admin';
    // Opcao e veiculos escritos pelo servidor, a seguir as notas do operador (mesmo formato da reserva publica)
    const finalNotes = [notes, ...linhasNotasOpcao(precoOpcao)].filter(Boolean).join(' | ') || null;

    /* A viatura tem de ser do operador e estar livre nesse dia */
    const falhaViatura = await verificarViatura({ operatorId: getOperatorId(req), fleetId: fleet_id, checkIn: check_in });
    if (falhaViatura) return res.status(falhaViatura.status).json({ error: falhaViatura.error, code: falhaViatura.code });

    // Criar ou obter cliente CRM
    const customer = await obterOuCriarCliente(getOperatorId(req), {
      name: customer_name,
      email: customer_email,
      phone: customer_phone,
      country_code: customer_country
    });

    /* Saida (actividade + dia + hora): so se cria agora, quando a reserva vai mesmo ser gravada.
       Com ela, os lugares e a quota da recolha sao verificados pelo gatilho da BD (migracao 085). */
    let departureId = null;
    if (isActivity && unit.uses_departures && activitySlotTime) {
      departureId = (await obterOuCriarSaida(supabaseAdmin, unit, unitMetaCriar, check_in, activitySlotTime)).id;
    }

    const { data, error } = await supabaseAdmin
      .from('reservations')
      .insert({
        operator_id: getOperatorId(req),
        unit_id,
        customer_id: customer.id,
        customer_name,
        customer_email,
        customer_phone: customer_phone || null,
        customer_country: customer_country || null,
        check_in,
        check_out: checkOut,
        guests: guests || 1,
        total_price: finalPrice,
        status: 'confirmed',
        source: finalSource,
        notes: finalNotes,
        notes_internal: notes_internal || null,
        notes_guest: notes_guest || null,
        fleet_id: fleet_id || null,
        seller_id: req.staff?.id || null,
        start_time: isRestaurant ? start_time : activitySlotTime,
        duration_minutes: finalDuration,
        driver_included: isRentacar ? !!driver_included && chauffeurPrice > 0 : false,
        chauffeur_price: chauffeurPrice,
        is_group_booking: isGroupBooking,
        // O operador regista que o cliente aceitou receber mensagens automaticas por WhatsApp
        whatsapp_opt_in: whatsapp_opt_in === true,
        whatsapp_opt_in_source: whatsapp_opt_in === true ? 'operator' : null,
        whatsapp_opt_in_at: whatsapp_opt_in === true ? new Date().toISOString() : null,
        ...(departureId ? { departure_id: departureId } : {}),
        ...(pickup || {}),
      })
      .select('*, units(name, unit_type), fleet(name, capacity)')
      .single();

    if (error) {
      /* reservations_no_overlap (040) e reservations_no_overlap_time (048) --
         ganham a corrida a uma segunda reserva concorrente para a mesma
         unidade/datas/horario, mesmo que ambas tenham passado pela
         verificacao de disponibilidade acima. */
      if (error.code === '23P01') {
        return res.status(409).json({ error: isRestaurant ? 'Mesa indisponível nesse horário' : 'Unidade indisponível nas datas seleccionadas', code: 'UNAVAILABLE' });
      }
      /* Saida cheia ou fechada, ou recolha sem lugares (gatilho da 085) */
      const semLugar = erroDeLugar(error);
      if (semLugar) {
        const { status, ...corpo } = semLugar;
        return res.status(status).json(corpo);
      }
      throw error;
    }
    avisarGyg(unit_id);

    /* Actividade sem saida (lugares partilhados, sem restricao na BD): duas reservas ao mesmo tempo
       podem passar a verificacao. Ja gravada, esta confirma que ficou com o lugar; senao e desfeita
       antes da comissao, dos avisos e dos emails. */
    if (isActivity && !departureId) {
      let perdeu;
      try {
        perdeu = await perdeuOLugar(supabaseAdmin, data, { slotTime: activitySlotTime, capacidade: capacidadeLugar });
      } catch (errVerificar) {
        await desfazerReserva(getOperatorId(req), data)
          .catch((e) => console.error('[Reserva] Falha ao desfazer a reserva', data.id, e.message));
        throw errVerificar;
      }
      if (perdeu) {
        await desfazerReserva(getOperatorId(req), data);
        return res.status(409).json({ error: activitySlotTime ? 'Sem vagas neste horário' : 'Unidade indisponível nas datas seleccionadas', code: 'UNAVAILABLE' });
      }
    }

    // Comissao automatica se quem criou a reserva for um vendedor com % definida
    if (req.staff?.id && req.staff?.commission_pct) {
      const pct = Number(req.staff.commission_pct);
      await supabaseAdmin.from('seller_commissions').insert({
        operator_id:    getOperatorId(req),
        seller_id:      req.staff.id,
        reservation_id: data.id,
        amount:         Math.round(finalPrice * pct) / 100,
        percentage:     pct,
        status:         'pending',
      }).then(({ error: commErr }) => {
        if (commErr) console.error('[Comissao] Erro ao criar comissao:', commErr.message);
      });
    }

    // Buscar dados do operador para os emails (idioma, moeda, nome, email)
    const { data: operatorData } = await supabaseAdmin
      .from('operators')
      .select('name, email, currency, language')
      .eq('id', getOperatorId(req))
      .single();

    const idioma = operatorData?.language || 'pt';
    const currency = operatorData?.currency || 'EUR';

    // Notificacao para o operador, na lingua dele (sem lingua fica em portugues)
    criarAviso(supabaseAdmin, {
      operador: { id: getOperatorId(req), language: idioma },
      tipo: 'new_booking',
      chave: 'nova_reserva',
      params: { cliente: customer_name, unidade: unit.name },
      link: `/reservas/${data.id}`,
    }).then(({ error: notifErr }) => {
      if (notifErr) console.error('[Notificacao] Erro ao criar notificacao:', notifErr.message);
    });

    /* Hotel do cliente -- so faz sentido para actividades (passeios com
       recolha no alojamento), e so quando o hotel foi mesmo recolhido (ex.
       BeachSale, que pergunta hotel/quarto ao cliente) -- nunca inventado
       para outros tipos de operador ou quando o campo nao foi preenchido.
       O operador recebe-o sempre; o cliente so sem um local de recolha
       escolhido. */
    const hotel = isActivity ? hotelDoCliente(notes_guest) : undefined;

    // Email de confirmacao ao cliente
    const clienteEmail = confirmacaoClienteEmail({
      idioma,
      customerName: customer_name,
      tourName: unit.name,
      checkIn: check_in,
      checkOut,
      guests: guests || 1,
      total: finalPrice,
      currency,
      operator: operatorData,
      status: data.status,
      pickupName: data.pickup_name,
      pickupTime: data.pickup_time,
      startTime: data.start_time,
      pickupLocation: hotel,
    });
    enviarEmail({
      to: customer_email,
      subject: clienteEmail.subject,
      html: clienteEmail.html,
      text: clienteEmail.text,
    }).catch((err) => console.error('[Email] Erro ao enviar confirmacao ao cliente:', err.message));

    // Email de notificacao ao operador (com nome do vendedor, se aplicavel)
    if (operatorData?.email) {
      const sellerName = req.staff?.name || null;
      const operadorEmail = notificacaoOperadorEmail({
        operatorName: operatorData.name,
        tourName: unit.name,
        checkIn: check_in,
        checkOut,
        guests: guests || 1,
        total: finalPrice,
        currency,
        customer: {
          name: customer_name,
          email: customer_email,
          phone: customer_phone,
          country: customer_country,
        },
        notes: finalNotes,
        sellerName,
        pickupName: data.pickup_name,
        pickupTime: data.pickup_time,
        startTime: data.start_time,
        hotel,
      });
      enviarEmail({
        to: operatorData.email,
        subject: operadorEmail.subject,
        html: operadorEmail.html,
        text: operadorEmail.text,
      }).catch((err) => console.error('[Email] Erro ao enviar notificacao ao operador:', err.message));
    }

    return res.status(201).json({ data, message: 'Reserva criada com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function obter(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir esta reserva', code: 'OPERATOR_ONLY' });
    }

    const { data, error } = await supabaseAdmin
      .from('reservations')
      .select('*, units(name, unit_type, base_price), fleet(name, capacity)')
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    }

    return res.json({ data, message: 'Reserva encontrada' });
  } catch (err) {
    next(err);
  }
}

/* ─── Editar ─────────────────────────────────────────────────
   Mudar pessoas, data, hora ou unidade segue as mesmas regras de lugares da criacao (mesa,
   horario com capacidade, ou dia/noites exclusivos), sem contar a propria reserva, e o preco
   e recalculado com o mesmo motor (decisao do dono 2026-12-14). Mantem o preco: reservas de
   parceiro e OTA (preco do canal), com voucher (o desconto nao fica guardado) e actividades com
   opcoes (a opcao escolhida nao fica guardada). Antes editar nao verificava lugares (overbooking),
   reagendar passeios usava a regra de hotel e arrastar no Calendario ignorava a unidade.
   Saidas e recolha: uma mudanca de data, hora ou servico (ou mais pessoas) liga a reserva a saida
   certa; o local de recolha nao se escolhe aqui, so acompanha as pessoas, a hora e o servico. */
const FONTES_PRECO_DO_CANAL = ['partner', 'viator', 'getyourguide', 'booking_com', 'airbnb', 'conect'];
const ESTADOS_QUE_OCUPAM = ['pending', 'confirmed', 'checked_in'];
const arred2 = (n) => Math.round(n * 100) / 100;
const diaDe = (v) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, 10));
const diasEntre = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
function somarDiasData(d, n) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
const SEM_PICKUP = { pickup_point_id: null, pickup_name: null, pickup_time: null, pickup_price: null, pickup_total: null };
const falha = (status, error, code) => ({ falha: { status, corpo: { error, code } } });

/* Hora de recolha depois de mudar a hora do servico: os minutos que a reserva ja tinha; sem eles
   (reserva que nao tinha hora) os do local nesta actividade. */
async function novaHoraRecolha(actual, unit, meta, hora) {
  if (!hora) return null;
  if (actual.start_time && actual.pickup_time) {
    const min = (t) => { const [h, m] = normalizarHora(t).split(':').map(Number); return h * 60 + m; };
    return horaRecolha(hora, (min(actual.start_time) - min(actual.pickup_time) + 1440) % 1440);
  }
  if (!actual.pickup_point_id) return null;
  const { pickup } = await resolverPickup(supabaseAdmin, unit, meta, { pickupPointId: actual.pickup_point_id, startTime: hora });
  return pickup ? pickup.pickup_time : null;
}

/* So le: a saida nova vai em `saida` (argumentos de obterOuCriarSaida) para quem grava a criar.
   A pre-visualizacao do preco usa este mesmo plano. */
async function planearEdicao(operatorId, id, body) {
  const { check_in, check_out, guests, start_time, unit_id } = body;
  const { data: actual, error: errActual } = await supabaseAdmin
    .from('reservations')
    .select('id, unit_id, source, status, check_in, check_out, guests, start_time, duration_minutes, is_group_booking, total_price, amount_paid, payment_status, voucher_id, driver_included, departure_id, pickup_point_id, pickup_name, pickup_time, pickup_price')
    .eq('id', id)
    .eq('operator_id', operatorId)
    .single();
  if (errActual && errActual.code !== 'PGRST116') throw errActual;
  if (!actual) return falha(404, 'Reserva não encontrada', 'NOT_FOUND');

  const anterior = Number(actual.total_price) || 0;

  /* Reserva de parceiro: data, pessoas e hora vem do servico reservado, nao se editam. O
     formulario envia sempre estes campos: so recusa quando um valor muda mesmo. */
  if (actual.source === 'partner') {
    const mudou = (check_in !== undefined && diaDe(check_in) !== diaDe(actual.check_in))
      || (check_out !== undefined && diaDe(check_out) !== diaDe(actual.check_out))
      || (guests !== undefined && Number(guests) !== Number(actual.guests))
      || (unit_id && unit_id !== actual.unit_id)
      || (start_time && normalizarHora(String(start_time)) !== normalizarHora(actual.start_time));
    if (mudou) {
      return falha(409, 'Numa reserva de parceiro, a data e as pessoas não se mudam. O vendedor pode cancelar e reservar de novo.', 'PARTNER_BOOKING_LOCKED');
    }
    return { updates: {}, preco: { anterior, novo: anterior, recalculado: false, motivo: 'source' } };
  }

  const novoCheckIn = check_in !== undefined && diaDe(check_in) ? diaDe(check_in) : actual.check_in;
  const duracao = Math.max(0, diasEntre(actual.check_in, actual.check_out));
  /* so com check_in, mantem-se a duracao (0 nos passeios, as noites no hotel) */
  const novoCheckOut = check_out !== undefined && diaDe(check_out) ? diaDe(check_out) : somarDiasData(novoCheckIn, duracao);
  const novasPessoas = guests !== undefined && guests !== null && guests !== '' ? Number(guests) : Number(actual.guests);
  const novaUnidade = unit_id ? unit_id : actual.unit_id;
  /* Hora vazia = sem mudanca (o formulario manda null nos servicos sem horarios) */
  const horaPedida = start_time ? normalizarHora(String(start_time)) : normalizarHora(actual.start_time);

  if (!Number.isInteger(novasPessoas) || novasPessoas < 1 || novasPessoas > 500) {
    return falha(400, 'Número de pessoas inválido', 'INVALID_GUESTS');
  }
  if (novoCheckOut < novoCheckIn) {
    return falha(400, 'Checkout não pode ser anterior ao check-in', 'INVALID_DATES');
  }

  const mudouData = novoCheckIn !== actual.check_in || novoCheckOut !== actual.check_out;
  const mudouPessoas = novasPessoas !== Number(actual.guests);
  const mudouUnidade = novaUnidade !== actual.unit_id;
  const mudouHora = horaPedida !== normalizarHora(actual.start_time);
  const preco = { anterior, novo: anterior, recalculado: false, motivo: null };

  if (!mudouData && !mudouPessoas && !mudouUnidade && !mudouHora) return { updates: {}, preco };

  const { data: unit } = await supabaseAdmin
    .from('units')
    .select('*, pricing_rules(*), operators(operator_type)')
    .eq('id', novaUnidade)
    .eq('operator_id', operatorId)
    .single();
  if (!unit || unit.unit_type === 'menu_item' || unit.unit_type === 'tasting_menu') {
    return falha(404, 'Unidade não encontrada', 'NOT_FOUND');
  }
  const meta = parseUnitMeta(unit);
  const isRestaurant = unit.operators?.operator_type === 'restaurant';
  const isActivity = unit.operators?.operator_type === 'activity';
  const slots = !isRestaurant && Array.isArray(meta.time_slots) ? meta.time_slots : [];
  const updates = {};

  let slot = null;
  /* Reserva antiga ou importada (Viator) com hora que nao e um horario actual, ou sem hora: se
     a hora e a unidade nao mudam, edita-se sem exigir horario (so se verifica o dia bloqueado) */
  let horaLegada = false;
  if (slots.length > 0) {
    slot = slots.find((s) => normalizarHora(String(s.time)) === horaPedida);
    if (!slot) {
      if (mudouHora || mudouUnidade) return falha(400, 'Horário inválido para esta actividade', 'INVALID_TIME_SLOT');
      horaLegada = true;
    }
  }
  if (isRestaurant && !horaPedida) return falha(400, 'Hora da reserva é obrigatória', 'MISSING_FIELDS');

  /* O que obriga a verificar lugares: num horario ou num dia de passeio, outro lugar (dia, hora,
     servico) ou mais pessoas -- baixar ou manter no mesmo lugar nunca e recusado, como no gatilho
     da 085; numa mesa, a hora; nas noites/dias exclusivos (hotel, rent-a-car), so datas e unidade */
  const mudouLugar = novoCheckIn !== actual.check_in || mudouUnidade || (mudouHora && !!slot);
  const maisPessoas = novasPessoas > Number(actual.guests);
  const ocupa = ESTADOS_QUE_OCUPAM.includes(actual.status);
  const diaPartilhado = isActivity && slots.length === 0;
  const precisaVerificar = isRestaurant
    ? (mudouData || mudouUnidade || mudouHora)
    : slot || diaPartilhado
      ? (mudouLugar || maisPessoas)
      : (mudouData || mudouUnidade);

  /* Uma reserva cancelada/terminada nao ocupa lugares: muda sem verificar */
  if (ocupa && precisaVerificar) {
    let disponivel;
    if (isRestaurant) {
      disponivel = await verificarDisponibilidadeMesa(supabaseAdmin, novaUnidade, novoCheckIn, horaPedida, Number(actual.duration_minutes) || DEFAULT_SEATING_MINUTES, id);
    } else if (slot) {
      disponivel = await verificarDisponibilidadeSlot(supabaseAdmin, novaUnidade, novoCheckIn, normalizarHora(String(slot.time)), novasPessoas, Number(slot.capacity) || 0, id, actual.is_group_booking === true);
    } else if (horaLegada) {
      disponivel = !(await diaBloqueado(supabaseAdmin, novaUnidade, novoCheckIn));
    } else if (diaPartilhado) {
      disponivel = await verificarLugarDia(supabaseAdmin, unit, novoCheckIn, novasPessoas, actual.is_group_booking === true, id);
    } else {
      disponivel = await verificarDisponibilidade(supabaseAdmin, novaUnidade, novoCheckIn, novoCheckOut, id, { comHolds: true });
    }
    if (!disponivel) {
      const fechada = slot && await recusaSaidaFechada(unit, novoCheckIn, slot.time);
      if (fechada) return { falha: { status: 409, corpo: fechada } };
      return falha(409, isRestaurant ? 'Mesa indisponível nesse horário' : slot ? 'Sem vagas neste horário' : 'Unidade indisponível nas datas seleccionadas', 'UNAVAILABLE');
    }
  }

  if (mudouData) { updates.check_in = novoCheckIn; updates.check_out = novoCheckOut; }
  if (mudouPessoas) updates.guests = novasPessoas;
  if (mudouUnidade) updates.unit_id = novaUnidade;
  if (mudouHora && (isRestaurant || slot)) updates.start_time = isRestaurant ? horaPedida : normalizarHora(String(slot.time));

  /* Saida: com outro dia, hora ou servico passa a nova; uma reserva ainda sem saida ganha-a tambem
     ao aumentar as pessoas (ao baixar fica como esta). Hora antiga, servico sem saidas ou estado que
     nao ocupa lugar: sem saida. O gatilho nao ve mudancas de data ou hora, por isso o departure_id
     antigo nunca pode ficar. */
  let saida = null;
  if (mudouLugar || maisPessoas) {
    if (isActivity && unit.uses_departures && slot && ocupa) {
      if (mudouLugar || !actual.departure_id) saida = { unit, meta, date: novoCheckIn, time: slot.time };
    } else if (actual.departure_id && (mudouLugar || !unit.uses_departures)) {
      updates.departure_id = null;
    }
  }

  /* Recolha: ao mudar de servico so fica se o novo tiver o mesmo local. O preco e o total dela so
     mudam com o total da reserva (mais abaixo): ate la fazem parte do total ja combinado. */
  const porViatura = basePickup({ mode: actual.is_group_booking ? 'private' : 'per_person' }) === 'vehicle';
  const horaFinal = updates.start_time || normalizarHora(actual.start_time);
  let pickupNovo = null; // preco e total da recolha se o preco for refeito
  if (mudouUnidade && (actual.pickup_point_id || actual.pickup_name)) {
    const { pickup } = actual.pickup_point_id
      ? await resolverPickup(supabaseAdmin, unit, meta, {
        pickupPointId: actual.pickup_point_id, startTime: horaFinal, pessoas: novasPessoas, privado: porViatura,
      })
      : { pickup: null };
    if (pickup) {
      updates.pickup_name = pickup.pickup_name;
      updates.pickup_time = pickup.pickup_time;
      pickupNovo = { pickup_price: pickup.pickup_price, pickup_total: pickup.pickup_total };
    } else {
      Object.assign(updates, SEM_PICKUP);
      preco.pickup_removido = true;
    }
  } else if (actual.pickup_name) {
    if (updates.start_time) updates.pickup_time = await novaHoraRecolha(actual, unit, meta, updates.start_time);
    if (actual.pickup_price !== null && actual.pickup_price !== undefined) {
      pickupNovo = { pickup_total: precoPickup({ price: actual.pickup_price }, { pessoas: novasPessoas, privado: porViatura }) };
    }
  }

  /* Preco: muda com pessoas ou unidade, e com as datas so quando ha noites/dias a contar. Uma
     actividade cobra-se sempre por pessoa ou grupo, mesmo numa reserva antiga ou da GYG gravada
     com mais de um dia: a data nao muda o preco. Mesas nao tem preco. */
  const semNoites = isActivity || novoCheckOut === novoCheckIn;
  if ((mudouPessoas || mudouUnidade || (mudouData && !semNoites)) && !isRestaurant) {
    if (FONTES_PRECO_DO_CANAL.includes(actual.source)) preco.motivo = 'source';
    else if (!ocupa) preco.motivo = 'status';
    /* A pagina publica cobra criancas, ofertas e idioma, que nao ficam guardados: nao se refaz */
    else if (actual.source === 'public' && semNoites) preco.motivo = 'public';
    else if (actual.voucher_id) preco.motivo = 'voucher';
    else if (opcoesDaActividade(meta).length > 0) preco.motivo = 'options';
    else {
      let total;
      let dias = 0;
      let semPreco = false;
      if (actual.is_group_booking || semNoites) {
        const calc = precoActividade(unit, meta, { adults: novasPessoas, children: 0, mode: actual.is_group_booking ? 'private' : 'per_person', semSuplemento: true });
        /* Grupo privado sem escalao para este numero de pessoas: o motor da 0, mantem-se o preco */
        semPreco = calc.error?.code === 'NO_PRICE_FOR_GROUP';
        total = calc.total;
      } else {
        const calc = calcularPreco(unit, novoCheckIn, novoCheckOut);
        total = calc.total;
        dias = calc.dias;
      }
      if (actual.driver_included && dias > 0 && meta.chauffeur_daily_rate) {
        const motorista = arred2(Number(meta.chauffeur_daily_rate) * dias);
        updates.chauffeur_price = motorista;
        total += motorista;
      }
      if (!semPreco && Number.isFinite(Number(total))) {
        if (pickupNovo) {
          Object.assign(updates, pickupNovo);
          total += pickupNovo.pickup_total;
        }
        preco.novo = arred2(Number(total));
        preco.recalculado = true;
        updates.total_price = preco.novo;
        let pago = Number(actual.amount_paid) || 0;
        /* Marcada como paga sem o valor: pagou o preco que tinha ate agora */
        if (pago <= 0 && actual.payment_status === 'paid' && anterior > 0) {
          pago = anterior;
          updates.amount_paid = anterior;
        }
        if (pago > 0 && ['paid', 'partial'].includes(actual.payment_status)) {
          updates.payment_status = pago >= preco.novo ? 'paid' : 'partial';
        }
      } else {
        preco.motivo = 'no_price';
      }
    }
  }
  return { updates, preco, saida, unidades: [...new Set([actual.unit_id, novaUnidade])] };
}

/* A comissao do vendedor e uma percentagem do preco: se o preco da reserva muda, a comissao ainda
   por pagar acompanha-o. As ja pagas ficam como estao. Uma falha aqui nao desfaz a edicao. */
async function acertarComissoes(operatorId, reservationId, novoPreco) {
  const { data: comissoes, error } = await supabaseAdmin
    .from('seller_commissions')
    .select('id, percentage')
    .eq('operator_id', operatorId)
    .eq('reservation_id', reservationId)
    .eq('status', 'pending');
  if (error) throw error;
  for (const c of comissoes || []) {
    if (c.percentage === null || c.percentage === undefined) continue;
    const { error: erro } = await supabaseAdmin
      .from('seller_commissions')
      .update({ amount: Math.round(novoPreco * Number(c.percentage)) / 100 })
      .eq('id', c.id)
      .eq('status', 'pending');
    if (erro) throw erro;
  }
}

/* Reserva cancelada: o vendedor ja nao recebe a comissao por pagar (decisao do dono 2026-12-16).
   Uma ja paga fica como esta. */
async function cancelarComissoes(operatorId, reservationId) {
  const { error } = await supabaseAdmin
    .from('seller_commissions')
    .update({ status: 'cancelled' })
    .eq('operator_id', operatorId)
    .eq('reservation_id', reservationId)
    .eq('status', 'pending');
  if (error) throw error;
}

async function actualizar(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir esta reserva', code: 'OPERATOR_ONLY' });
    }

    const { customer_name, customer_email, customer_phone, customer_country,
            notes, notes_internal, notes_guest, fleet_id } = req.body;

    /* So se le a reserva quando o pedido mexe em datas, pessoas, hora ou unidade */
    const CAMPOS_DE_LUGAR = ['check_in', 'check_out', 'guests', 'start_time', 'unit_id'];
    const plano = CAMPOS_DE_LUGAR.some((c) => req.body[c] !== undefined)
      ? await planearEdicao(getOperatorId(req), req.params.id, req.body)
      : { updates: {}, preco: null };
    if (plano.falha) return res.status(plano.falha.status).json(plano.falha.corpo);

    const updates = { ...plano.updates, updated_at: new Date().toISOString() };
    if (customer_name !== undefined) updates.customer_name = customer_name;
    if (customer_email !== undefined) updates.customer_email = customer_email;
    if (customer_phone !== undefined) updates.customer_phone = customer_phone;
    if (customer_country !== undefined) updates.customer_country = customer_country;
    if (notes !== undefined) updates.notes = notes;
    if (notes_internal !== undefined) updates.notes_internal = notes_internal;
    if (notes_guest !== undefined) updates.notes_guest = notes_guest;
    if (fleet_id !== undefined) updates.fleet_id = fleet_id || null;

    /* Viatura nova ou data nova: a viatura tem de ser do operador e estar livre nesse dia */
    if (fleet_id || (updates.check_in && fleet_id !== null)) {
      const { data: actual, error: erroActual } = await supabaseAdmin
        .from('reservations').select('check_in, fleet_id')
        .eq('id', req.params.id).eq('operator_id', getOperatorId(req)).maybeSingle();
      if (erroActual && erroActual.code !== '22P02') throw erroActual;
      const viatura = fleet_id || actual?.fleet_id;
      if (actual && viatura) {
        const falhaViatura = await verificarViatura({
          operatorId: getOperatorId(req), fleetId: viatura,
          checkIn: updates.check_in || actual.check_in, ignorarReservaId: req.params.id,
        });
        if (falhaViatura) return res.status(falhaViatura.status).json({ error: falhaViatura.error, code: falhaViatura.code });
      }
    }

    if (plano.saida) {
      const { unit, meta, date, time } = plano.saida;
      updates.departure_id = (await obterOuCriarSaida(supabaseAdmin, unit, meta, date, time)).id;
    }

    const { data, error } = await supabaseAdmin
      .from('reservations')
      .update(updates)
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .select('*, units(name, unit_type), fleet(name, capacity)')
      .single();

    if (error) {
      if (error.code === '23P01') {
        return res.status(409).json({ error: 'Unidade indisponível nas datas seleccionadas', code: 'UNAVAILABLE' });
      }
      /* Saida cheia ou fechada, ou recolha sem lugares (gatilho da 085) */
      const semLugar = erroDeLugar(error);
      if (semLugar) {
        const { status, ...corpo } = semLugar;
        return res.status(status).json(corpo);
      }
      throw error;
    }
    if (!data) {
      return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    }
    // So quando mudaram lugares: o servico antigo e o novo
    (plano.unidades || []).forEach((id) => avisarGyg(id));

    if (plano.preco?.recalculado && plano.preco.novo !== plano.preco.anterior) {
      await acertarComissoes(getOperatorId(req), req.params.id, plano.preco.novo)
        .catch((e) => console.error('[Comissao] Erro ao acertar comissao:', e.message));
    }

    return res.json({ data, preco: plano.preco, message: 'Reserva actualizada' });
  } catch (err) {
    next(err);
  }
}

/* Pre-visualizacao do preco ao editar (nao grava nada) */
async function orcamentoEdicao(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir esta reserva', code: 'OPERATOR_ONLY' });
    }
    const plano = await planearEdicao(getOperatorId(req), req.params.id, req.body || {});
    if (plano.falha) return res.status(plano.falha.status).json(plano.falha.corpo);
    return res.json({ data: plano.preco });
  } catch (err) {
    next(err);
  }
}

/* Enviar voucher: reenvia ao cliente a confirmacao da reserva (antes a rota nao existia e o
   botao falhava em silencio) */
async function enviarVoucher(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir esta reserva', code: 'OPERATOR_ONLY' });
    }
    const { data: reserva, error } = await supabaseAdmin
      .from('reservations')
      .select('id, status, customer_name, customer_email, check_in, check_out, guests, total_price, start_time, pickup_name, pickup_time, notes_guest, units(name)')
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .single();
    if (error && error.code !== 'PGRST116') throw error;
    if (!reserva) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    if (!['pending', 'confirmed', 'checked_in'].includes(reserva.status)) {
      return res.status(409).json({ error: 'Só se envia o voucher de reservas activas.', code: 'VOUCHER_NOT_AVAILABLE' });
    }
    if (!reserva.customer_email) {
      return res.status(400).json({ error: 'A reserva não tem email do cliente.', code: 'NO_CUSTOMER_EMAIL' });
    }

    const { data: operatorData } = await supabaseAdmin
      .from('operators')
      .select('name, email, currency, language, operator_type')
      .eq('id', getOperatorId(req))
      .single();
    const email = confirmacaoClienteEmail({
      idioma: operatorData?.language || 'pt',
      customerName: reserva.customer_name,
      tourName: reserva.units?.name,
      checkIn: reserva.check_in,
      checkOut: reserva.check_out,
      guests: reserva.guests || 1,
      total: Number(reserva.total_price) || 0,
      currency: operatorData?.currency || 'EUR',
      operator: operatorData,
      status: reserva.status,
      pickupName: reserva.pickup_name,
      pickupTime: reserva.pickup_time,
      startTime: reserva.start_time,
      pickupLocation: operatorData?.operator_type === 'activity' ? hotelDoCliente(reserva.notes_guest) : undefined,
    });
    try {
      await enviarEmail({ to: reserva.customer_email, subject: email.subject, html: email.html, text: email.text });
    } catch (errEnvio) {
      console.error('[Email] Erro ao enviar voucher:', errEnvio.message);
      return res.status(502).json({ error: 'Não foi possível enviar o email. Tente novamente.', code: 'EMAIL_FAILED' });
    }
    return res.json({ data: null, message: 'Voucher enviado' });
  } catch (err) {
    next(err);
  }
}

async function mudarStatus(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir esta reserva', code: 'OPERATOR_ONLY' });
    }

    const { status } = req.body;

    if (!Object.keys(TRANSICOES).includes(status)) {
      return res.status(400).json({ error: 'Status inválido', code: 'INVALID_STATUS' });
    }

    const { data: reserva } = await supabaseAdmin
      .from('reservations')
      .select('unit_id, status, customer_id, total_price, source, check_in')
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .single();

    if (!reserva) {
      return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    }

    if (!TRANSICOES[reserva.status].includes(status)) {
      return res.status(400).json({
        error: `Transição de "${reserva.status}" para "${status}" não permitida`,
        code: 'INVALID_TRANSITION'
      });
    }

    /* Check-in so no proprio dia ou depois (hora de Cabo Verde); antes aceitava-se dias futuros */
    if (status === 'checked_in' && reserva.check_in && String(reserva.check_in).slice(0, 10) > hojeEHoraCaboVerde().hoje) {
      return res.status(400).json({ error: 'O check-in só se faz no dia da reserva.', code: 'CHECKIN_TOO_EARLY' });
    }

    // Reservas entre parceiros: o prestador cancela pela rpc (ja muda a reserva); o vendedor
    // trata primeiro as ligacoes e, se isso falhar, a reserva nao e cancelada
    let jaCanceladaPelaRpc = false;
    if (status === 'cancelled') {
      if (reserva.source === 'partner') {
        jaCanceladaPelaRpc = await aoCancelarReservaDoPrestador(req.operator, req.params.id);
      } else {
        await aoCancelarReservaDoVendedor(req.operator, req.params.id);
      }
    }

    const campos = '*, units(name, unit_type), operators(name)';
    const { data, error } = jaCanceladaPelaRpc
      // A rpc ja cancelou: so se rele a reserva para a resposta
      ? await supabaseAdmin
        .from('reservations')
        .select(campos)
        .eq('id', req.params.id)
        .eq('operator_id', getOperatorId(req))
        .single()
      : await supabaseAdmin
        .from('reservations')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', req.params.id)
        .eq('operator_id', getOperatorId(req))
        .select(campos)
        .single();

    // Pela rpc a reserva ja caiu, mesmo que a releitura falhe
    if (jaCanceladaPelaRpc || !error) avisarGyg(reserva.unit_id);
    if (error) throw error;

    // Actualizar stats do cliente após checkout
    if (status === 'checked_out' && reserva.customer_id) {
      await actualizarStatsCheckout(getOperatorId(req), reserva.customer_id, reserva.total_price, reserva.source, req.params.id);
    }

    // Reserva cancelada: comissoes, atribuicoes e mensagens pendentes caem com ela
    if (status === 'cancelled') {
      await cancelarComissoes(getOperatorId(req), req.params.id)
        .catch((err) => console.error('[Comissao] Erro ao cancelar comissao:', err.message));
      // Guias e condutores atribuidos deixam de ter o servico (uma falha nao desfaz o cancelamento)
      await cancelarAtribuicoesDaReserva(getOperatorId(req), req.params.id)
        .catch((err) => console.error('[Atribuicoes] Erro ao cancelar atribuicoes da reserva:', err.message));
      // Mensagens de WhatsApp ainda por enviar desta reserva deixam de fazer sentido
      cancelarMensagensDaReserva(getOperatorId(req), req.params.id)
        .catch((err) => console.error('[Messaging] Falha a cancelar mensagens da reserva:', err.message));
    }

    // Restaurante: os pre-pedidos de uma reserva cancelada ou que faltou nao vao para a cozinha
    if (status === 'cancelled' || status === 'no_show') {
      await cancelarPrePedidosDaReserva(getOperatorId(req), req.params.id)
        .catch((err) => console.error('[Pedidos] Erro ao cancelar pre-pedidos da reserva:', err.message));
    }
    // ...e os de uma reserva terminada que ficaram por acabar passam a entregues (nunca trava o check-out)
    if (status === 'checked_out') {
      await entregarPrePedidosDaReserva(getOperatorId(req), req.params.id)
        .catch((err) => console.error('[Pedidos] Erro ao entregar pre-pedidos da reserva:', err.message));
    }

    // Reserva de parceiro: o cliente e o operador vendedor, sem notificacao de viajante
    if (STATUS_NOTIFICACAO[status] && reserva.source !== 'partner') {
      criarNotificacaoViajante(
        data.customer_email, status === 'confirmed' ? 'booking_confirmed' : status,
        STATUS_NOTIFICACAO[status](data.operators?.name || 'o operador'),
        `${frontendBase()}/viajante`,
      ).catch(() => {});
    }

    return res.json({ data, message: `Status actualizado para "${status}"` });
  } catch (err) {
    next(err);
  }
}

async function eliminar(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir esta reserva', code: 'OPERATOR_ONLY' });
    }

    // Reserva ligada a um servico de parceiro: cancela-se, nao se apaga
    const { data: ligacoes, error: errLig } = await supabaseAdmin
      .from('partner_bookings')
      .select('id')
      .or(`seller_reservation_id.eq.${req.params.id},provider_reservation_id.eq.${req.params.id}`)
      .limit(1);
    if (errLig) throw errLig;
    if (ligacoes && ligacoes.length > 0) {
      return res.status(409).json({ error: 'Esta reserva está ligada a um serviço de parceiro. Cancele-a em vez de a apagar.', code: 'PARTNER_BOOKING_LINKED' });
    }

    const { data: apagada, error: errLer } = await supabaseAdmin
      .from('reservations')
      .select('unit_id, status, customer_id, total_price')
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .single();
    if (errLer && errLer.code !== 'PGRST116') throw errLer;
    if (!apagada) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });

    const { error } = await supabaseAdmin
      .from('reservations')
      .delete()
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req));

    if (error) throw error;
    avisarGyg(apagada.unit_id);

    /* Reserva terminada contou uma visita e o gasto no checkout: desconta-se (nunca abaixo de 0).
       Os pontos de fidelidade ficam como estao (podem ja ter sido usados). */
    if (apagada.status === 'checked_out' && apagada.customer_id) {
      const { data: cliente } = await supabaseAdmin
        .from('customers')
        .select('total_visits, total_spent')
        .eq('id', apagada.customer_id)
        .eq('operator_id', getOperatorId(req))
        .single();
      if (cliente) {
        await supabaseAdmin
          .from('customers')
          .update({
            total_visits: Math.max(0, (Number(cliente.total_visits) || 0) - 1),
            total_spent: Math.max(0, arred2((Number(cliente.total_spent) || 0) - (Number(apagada.total_price) || 0))),
            updated_at: new Date().toISOString(),
          })
          .eq('id', apagada.customer_id)
          .eq('operator_id', getOperatorId(req));
      }
    }

    return res.json({ data: null, message: 'Reserva eliminada' });
  } catch (err) {
    next(err);
  }
}

module.exports = { listar, criar, obter, actualizar, orcamentoEdicao, enviarVoucher, mudarStatus, eliminar };
