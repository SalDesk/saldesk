/* API "Supplier API" (fornecedor unico) da GetYourGuide -- os 6 endpoints obrigatorios
   listados no FAQ publico deles (Availability Query, Reservation,
   Reservation Cancellation, Booking, Booking Cancellation, Notify
   Availability). Regras de contrato confirmadas na documentacao oficial
   (Integrator Portal, pagina "Overview", lida em 2026-08-18):
   - Autenticacao: HTTP Basic Auth (ver verifyGygIntegrator.js).
   - TODA a resposta e HTTP 200 -- qualquer outro status e tratado pela GYG
     como falha de transporte/servidor. O corpo tem OU {data: ...} (sucesso)
     OU {errorCode, errorMessage} (falha), nunca os dois.
   - Catalogo real de errorCode confirmado: AUTHORIZATION_FAILURE,
     INVALID_PRODUCT, VALIDATION_FAILURE, INTERNAL_SYSTEM_FAILURE,
     NO_AVAILABILITY, INVALID_TICKET_CATEGORY,
     INVALID_PARTICIPANTS_CONFIGURATION, INVALID_RESERVATION,
     INVALID_BOOKING, INVALID_SUPPLIER.
   - Tempo de retencao: desejado 60min, minimo 15min.

   get-availabilities: path confirmado ao vivo pelo self-testing tool do
   Integrator Portal (2026-08-18) -- GET /1/get-availabilities?productId=...&
   fromDateTime=...&toDateTime=.... O nome do campo da resposta e
   "availabilities" (plural), tal como o spec publico sempre descreveu --
   uma leitura anterior desta mesma sessao (2026-08-18) tinha concluido o
   contrario a partir de uma rejeicao do self-testing tool, mas o suporte da
   GYG confirmou por email (Ahmed, Equipe de Conectividade, 2026-08-20) que
   "availability" (singular) e invalido e a causa exacta da rejeicao. Corrigido
   de volta para "availabilities".

   Integrator Portal, "Set up your testing configuration" -- decisao final
   confirmada por dois emails do Ahmed (Equipe de Conectividade GYG):
   - 2026-08-25 (1o email): sugeriu System Type = "custom system build for
     a single supplier" em vez de "Reservation System".
   - Questionamos: o SalDesk serve VARIOS operadores reais (Zy Tours,
     Global Africa, etc.), todos atras de uma UNICA ligacao/credencial do
     Integrator Portal (ver verifyGygIntegrator.js) -- nao pareceria mais
     correcto "Reservation System" (multiplos operadores)?
   - 2026-08-25 (2o email, resposta): "Reservation System" OBRIGA a passar
     o self-testing tool do Sandbox para os 4 tipos de disponibilidade
     (Time point/Time period x Individuals/Groups); se nao suportar todos,
     tem de mudar para "Supplier API". Ou seja, a classificacao da GYG e
     sobre CAPACIDADE TECNICA da integracao, nao sobre a estrutura do
     negocio por tras -- um sistema pode servir varios operadores reais e
     ainda assim ser "Supplier API" se so implementar um subconjunto dos
     4 tipos.
   - Como o codigo so implementa "Time period for Individuals" (sem slots
     de hora, sem groupSize/preco fixo por grupo -- ver comentarios
     abaixo), o SalDesk falharia os testes de Sandbox dos outros 3 tipos
     se ficasse em "Reservation System". Decisao final (nessa altura):
     System Type = "Supplier API" (custom system build for a single
     supplier), e das 4 configuracoes de produto so "Time period for
     Individuals" ficou marcada.

   2026-08-25 (mais tarde, mesmo dia): "Time point for Individuals" foi
   implementado a serio (ver TourForm's TimeSlotsEditor, units.description
   ganha time_slots:[{time,capacity}], reservations.start_time passa a ser
   preenchido para actividades com slot escolhido). queryAvailability/
   createReservation/createBooking/notifyAvailabilityChanged ramificam
   agora consoante a unidade ligada ao productId TEM ou NAO time_slots
   configurado -- sem nenhum slot, o caminho "Time period" mantem-se
   byte-a-byte igual ao que ja estava confirmado pelo self-testing tool;
   com slots, entra o caminho novo "Time point" (uma entrada de
   disponibilidade por slot, dateTime com a hora real, sem openingTimes --
   confirmado no spec publico OpenAPI, nao no self-testing tool).
   Bug real encontrado a testar directamente contra este endpoint (curl
   com as credenciais reais do integrador, 2026-08-25): reserve() so
   verificava reservations CONFIRMADAS antes de criar o hold -- dois
   reserve concorrentes para o mesmo slot podiam juntos exceder a
   capacidade, ja que a reservation definitiva so nasce em book(). Corrigido
   com ocupacaoSlotComHolds(), que soma tambem holds 'held' ainda nao
   expirados do mesmo unit_id/dia/hora antes de aceitar um novo reserve.
   Certificacao no Sandbox, sequencia real (2026-08-25):
   1. Primeira corrida (config ainda "Time period" no ecra de teste, antes
      deste trabalho): 17/23 success, 6/23 skipped (casos de "Groups", por
      implementar), 0/23 failed -- OK, mas nao testava Time point nenhum.
   2. Mudado o ecra de teste para "Time point": falhou (produto respondia
      Time Period, tinha sido apanhado sem slots configurados na unidade
      real de certificacao "SALDESK-GYG-CERT-1").
   3. Configurados slots nessa MESMA unidade -- novo falhou, agora ao
      contrario ("expected Period, got Point"): confirmado que o Integrator
      Portal so permite declarar UM tipo por productId (radio, nao
      checkbox) -- um so produto nao pode certificar os dois em simultaneo,
      mesmo o SalDesk suportando ambos por unidade.
   4. Solucao: segundo productId dedicado. "SALDESK-GYG-CERT-1" reposto sem
      slots (Time Period, como na 1a corrida); nova unidade "SALDESK-GYG-
      CERT-2" criada com slots, dedicada a certificar "Time point".
   5. Corrida contra CERT-2: falhou o caso "Get-Availabilities for dates
      with no vacancies" -- bug real encontrado: um dia bloqueado
      (blocked_dates) nunca zerava os slots, so a ocupacao de reservations
      confirmadas era considerada. Corrigido (ver bookingHelpers.js:
      verificarDisponibilidadeSlot/listarSlotsComDisponibilidade/
      diasBloqueadosEmLote) e replicado em queryAvailability/
      notifyAvailabilityChanged/createReservation.
   6. Corrida final contra CERT-2, apos o fix: "Success -- 23/23 success,
      0/23 skipped, 0/23 failed." CONFIRMADO -- "Time point for
      Individuals" pode ficar marcado no Integrator Portal (usando
      CERT-2), a par de "Time period for Individuals" (CERT-1) -- os dois
      coexistem, cada unidade real usa o que tiver configurado.

   2026-08-25 (mais tarde, mesmo dia): "Groups" (preco fixo por grupo, os
   2 combos que faltavam na tabela de testes -- Time point for Groups e
   Time period for Groups) tambem implementado a serio, reaproveitando
   unitMeta.price_private (TourForm, ate agora so recolhido e nunca usado
   em lado nenhum) como o preco fixo. Confirmado no spec publico OpenAPI:
   bookingItems de grupo levam sempre {category:"GROUP", count:1,
   groupSize:N} (groupSize a par de category/count, nunca em vez deles);
   vacancies para um produto de grupo representa GRUPOS disponiveis (0 ou
   1), nao lugares individuais. Uma reserva de grupo ocupa o slot/dia
   inteiro em exclusivo -- nova coluna reservations.is_group_booking (e
   ota_reservation_holds.is_group_booking para o hold transportar a flag
   ate ao booking definitivo, migracao 059). Sinal de "este productId e
   de grupo": unitMeta.tour_type==='privado' + price_private configurado
   -- mesma logica de "um so tipo por productId" ja confirmada para Time
   Period/Time point (o ecra de teste tem tambem um radio exclusivo
   "Price per individual"/"Price per group"). Testado via curl directo
   contra os 2 productIds dedicados (CERT-3: Time point+Groups, CERT-4:
   Time Period+Groups) -- get-availabilities, reserve (exclusividade e
   bloqueio cruzado com individuais), book, cancel-booking, todos OK.
   Dado real encontrado e corrigido nesta ronda: get-availabilities NAO
   reflectia um hold pendente (ota_reservation_holds) logo a seguir a um
   reserve() -- bug universal (afecta tambem Individuals, nao so Groups),
   corrigido em ocupacaoSlotsEmLote (bookingHelpers.js) e
   diasIndisponiveisEmLote (Time Period) para tambem somarem holds activos
   (status='held', expires_at no futuro). AINDA NAO exercitado pelo
   self-testing tool oficial do Sandbox -- correr esse teste contra
   CERT-3/CERT-4 antes de marcar "Time point for Groups"/"Time period for
   Groups" como certificado no Integrator Portal.

   reserve/cancel-reservation/book/cancel-booking: ainda NAO exercitados
   individualmente pelo self-testing tool. Reescritos em 2026-08-18 a partir
   do spec OpenAPI publico e oficial da GYG (nao um resumo nem um PDF --
   o proprio ficheiro fonte):
   https://integrator.getyourguide.com/assets/api_documentation/supplier-api-supplier-endpoints.yaml
   Diferencas importantes face ao esqueleto anterior (que era so inferencia):
   - Corpo do pedido vem SEMPRE dentro de {data: {...}} em JSON, nao em
     query string nem campos soltos.
   - reserve/book usam um "dateTime" UNICO (nao fromDateTime/toDateTime) --
     para produtos "Time Period" como os nossos, representa sempre as
     00:00:00 do dia reservado.
   - Participantes vao em "bookingItems": [{category, count, groupSize?}],
     nao um "participants" solto.
   - reserve e cancel-reservation exigem sempre "gygBookingReference".
   - book devolve "tickets": [{category, ticketCode, ticketCodeType}], nao
     so um status.
   - cancel-reservation e cancel-booking devolvem {data:{}} vazio no
     sucesso, nao um objecto com reservationReference/status.
   Ajustar assim que o self-testing tool os confirmar ou contradisser --
   mesma metodologia usada em get-availabilities.

   2026-12-24, saidas (migracao 085): o contrato com a GYG nao mudou. Por dentro:
   - As vagas saem todas de vagasAnunciadas() (get-availabilities e notify) e o reserve aplica as
     regras dos outros canais (verificarDisponibilidadeSlot e verificarLugarDia, bookingHelpers.js),
     que substituem ocupacaoSlotComHolds e diasIndisponiveisEmLote, citadas acima.
   - Actividade sem horarios: uma reserva ja nao ocupa o dia inteiro, as vagas sao a capacidade menos
     os ocupados. Quartos, viaturas e mesas ligados a GYG continuam com uma reserva por periodo.
   - Retidos e reservas de actividades gravam check_out = check_in (com o dia seguinte, reservations_no_overlap
     recusava a segunda reserva do dia, mesmo noutro horario).
   - Com uses_departures, retido e reserva levam departure_id e o gatilho da BD confirma os lugares;
     sem saida, o reserve volta a contar depois de gravar o retido.
   - book repetido para o mesmo retido devolve a reserva ja feita (reservations.ota_hold_id e unico). */

const crypto = require('crypto');
const axios = require('axios');
const { avisarNovaReserva } = require('../helpers/avisosReserva');
const { supabaseAdmin } = require('../config/supabase');
const { cancelarAtribuicoesDaReserva } = require('../helpers/atribuicoesReserva');
const {
  verificarDisponibilidade, calcularPreco, parseUnitMeta, normalizarHora, ocupacaoSlotsEmLote, ocupacaoDiasEmLote, diasBloqueadosEmLote,
  capacidadeDoDia, ocupaDiaInteiro, verificarDisponibilidadeSlot, verificarLugarDia,
} = require('../helpers/bookingHelpers');
const { saidasEmLote, obterOuCriarSaida, capacidadeEfectiva, erroDeLugar } = require('../helpers/saidas');
const { obterOuCriarCliente } = require('../helpers/customerHelper');
const { criarNotificacaoViajante } = require('../helpers/travelerNotificationHelper');
const { aoCancelarReservaDoVendedor } = require('../helpers/cancelamentoParceiro');
const { frontendBase } = require('../utils/urls');
const { criarAviso } = require('../helpers/textosAvisos');
const { avisarGyg } = require('../services/gygAviso');

const HOLD_MINUTES = 60;
const ESTADOS_ACTIVOS = ['pending', 'confirmed', 'checked_in'];

/* Extrai data+hora LOCAL directamente da string "YYYY-MM-DDTHH:MM..." sem
   passar por new Date()/.toISOString() -- essa conversao normaliza para
   UTC, e como o offset que sempre usamos e -01:00 (Ilha do Sal, sem
   horario de verao), um slot perto da meia-noite (ex. 23:30) podia
   atravessar para o dia seguinte em UTC e devolver a data errada. Como o
   dateTime que recebemos em reserve/book e sempre o MESMO valor que nos
   proprios geramos em queryAvailability, parse-lo como string simples e
   sempre fiavel, nunca precisa de conversao de fuso. */
function extrairDataHoraLocal(dateTimeStr) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(dateTimeStr || ''));
  return m ? { date: m[1], time: m[2] } : { date: null, time: null };
}

/* Categorias de bilhete que o SalDesk aceita hoje -- confirmado ao operador
   no formulario de configuracao do Integrator Portal (suporta CHILD alem
   de ADULT; nao suporta MILITARY nem as restantes ainda). Ajustar aqui se
   o suporte real mudar. */
const SUPPORTED_TICKET_CATEGORIES = ['ADULT', 'CHILD'];

/* Servicos de parceiros juntos a uma reserva que a GYG cancelou seguem a regra do vendedor
   (antes do prazo cai a reserva do parceiro, depois so e avisado). Corre em fundo: nunca
   atrasa nem faz falhar a resposta a GYG. */
function cancelarServicosDeParceiroEmFundo(operatorId, reservationId) {
  (async () => {
    const { data: operador, error } = await supabaseAdmin
      .from('operators').select('id, name').eq('id', operatorId).maybeSingle();
    if (error) throw error;
    await aoCancelarReservaDoVendedor({ id: operatorId, name: operador?.name || 'Um parceiro' }, reservationId);
  })().catch((err) => console.error('[Parceiros] Erro ao tratar servicos de parceiro da reserva cancelada pela GYG:', err.message));
}

function erro(res, errorCode, errorMessage, extra = {}) {
  return res.status(200).json({ errorCode, errorMessage, ...extra });
}

async function encontrarUnidadePorProduto(productId) {
  const { data } = await supabaseAdmin
    .from('units')
    .select('*, pricing_rules(*), operators!inner(id, currency, operator_type)')
    .eq('status', 'active')
    .contains('ota_product_ids', { getyourguide: productId })
    .maybeSingle();
  return data || null;
}

function diaSeguinte(dataStr) {
  const d = new Date(dataStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().split('T')[0];
}

/* So as actividades partilham lugares e duram um dia. Um quarto, uma viatura ou uma mesa tambem pode ter
   codigo da GYG: ai uma reserva ocupa a unidade inteira, do check_in ao check_out. */
function eActividade(unit) {
  return unit?.operators?.operator_type === 'activity';
}

/* Dias ocupados de uma unidade que nao e actividade: { 'YYYY-MM-DD': Infinity }, contando cada noite das
   reservas activas e dos retidos validos. Sem check_out posterior conta o proprio dia. */
async function noitesOcupadasEmLote(supabase, unitId, dataInicio, dataFimExclusiva) {
  const [reservas, retidos] = await Promise.all([
    supabase.from('reservations').select('check_in, check_out')
      .eq('unit_id', unitId).in('status', ESTADOS_ACTIVOS).lt('check_in', dataFimExclusiva),
    supabase.from('ota_reservation_holds').select('check_in, check_out')
      .eq('unit_id', unitId).eq('status', 'held').gt('expires_at', new Date().toISOString()).lt('check_in', dataFimExclusiva),
  ]);
  const erroLeitura = reservas.error || retidos.error;
  if (erroLeitura) throw erroLeitura;

  const mapa = {};
  for (const r of [...(reservas.data || []), ...(retidos.data || [])]) {
    const fim = r.check_out > r.check_in ? r.check_out : diaSeguinte(r.check_in);
    for (let d = r.check_in < dataInicio ? dataInicio : r.check_in; d < fim && d < dataFimExclusiva; d = diaSeguinte(d)) {
      mapa[d] = Infinity;
    }
  }
  return mapa;
}

/* Vagas de uma unidade em cada um dos `dias` (YYYY-MM-DD, seguidos), por ordem: [{ dateTime, vacancies }].
   Fonte unica de get-availabilities e de notify-availability-update. Com horarios ha uma entrada por
   dia e hora; sem horarios, uma por dia, a meia-noite. Uma consulta por tabela para o intervalo
   inteiro, nunca uma por dia: a GYG exige resposta em 3-15s consoante o intervalo.
   "Groups" -- confirmado no spec publico OpenAPI (2026-08-25): vacancies
   para um produto de grupo representa o numero de GRUPOS disponiveis,
   nao lugares individuais ("total number of available groups, not the
   total number of individual vacancies"). Como uma reserva de grupo
   ocupa sempre o slot/dia inteiro em exclusivo, so ha 0 ou 1 grupo
   disponivel de cada vez. Sinal: tour_type==='privado' com
   price_private configurado (o mesmo par ja usado pelo motor interno) --
   um productId so pode ser um tipo (Individual OU Group), tal como
   Time Period/Time point (confirmado no Integrator Portal, radio
   exclusivo "Price per individual"/"Price per group").
   Bug real encontrado pelo self-testing tool do Sandbox (2026-08-25,
   teste "Get-Availabilities for dates with no vacancies"): um dia
   bloqueado pelo operador (blocked_dates -- ferias, manutencao, etc.)
   nunca zerava os slots. Um dia bloqueado zera TODOS os slots desse dia,
   independentemente de quantas reservas ja existem. */
async function vagasAnunciadas(unit, meta, dias) {
  if (!dias.length) return [];
  const parada = unit.status !== 'active'; // uma actividade inactiva nao se vende: 0 em todas as datas
  const slots = Array.isArray(meta.time_slots) ? meta.time_slots : [];
  const isGroupsProduct = meta.tour_type === 'privado' && !!meta.price_private;
  const vagas = (capacidade, ocupados) => (isGroupsProduct
    ? (ocupados === 0 ? 1 : 0)
    : Math.max(0, capacidade - ocupados));
  const ocupadosNoDia = (dia) => (ocupacao[dia] && ocupaDiaInteiro(meta) ? Infinity : ocupacao[dia] || 0);

  const ocupacaoSemHorarios = eActividade(unit) ? ocupacaoDiasEmLote : noitesOcupadasEmLote;
  const intervalo = [supabaseAdmin, unit.id, dias[0], diaSeguinte(dias[dias.length - 1])];
  const [bloqueados, ocupacao, saidas] = await Promise.all([
    diasBloqueadosEmLote(...intervalo),
    slots.length ? ocupacaoSlotsEmLote(...intervalo) : ocupacaoSemHorarios(...intervalo),
    slots.length && unit.uses_departures ? saidasEmLote(...intervalo) : {},
  ]);

  return dias.flatMap((dia) => {
    if (!slots.length) {
      return [{
        dateTime:  `${dia}T00:00:00-01:00`,
        vacancies: parada || bloqueados.has(dia) ? 0 : vagas(capacidadeDoDia(unit), ocupadosNoDia(dia)),
      }];
    }
    return slots.map((slot) => {
      const hora = normalizarHora(slot.time);
      const { capacity, closed } = capacidadeEfectiva(slot, (saidas[dia] || {})[hora]);
      return {
        dateTime:  `${dia}T${hora}:00-01:00`,
        vacancies: parada || bloqueados.has(dia) || closed ? 0 : vagas(Number(capacity) || 0, (ocupacao[dia] || {})[hora] || 0),
      };
    });
  });
}

/* 1. Availability Query -- GET /1/get-availabilities?productId=...&
   fromDateTime=...&toDateTime=... (confirmado ao vivo). */
async function queryAvailability(req, res, next) {
  try {
    const { productId, fromDateTime, toDateTime } = req.query;

    if (!productId || !fromDateTime || !toDateTime) {
      return erro(res, 'VALIDATION_FAILURE', 'productId, fromDateTime and toDateTime are required.');
    }

    const unit = await encontrarUnidadePorProduto(productId);
    if (!unit) {
      return erro(res, 'INVALID_PRODUCT', 'This product does not exist or is not sellable.');
    }

    const cur = new Date(fromDateTime);
    const fim = new Date(toDateTime);
    if (isNaN(cur) || isNaN(fim)) {
      return erro(res, 'VALIDATION_FAILURE', 'fromDateTime and toDateTime must be valid ISO 8601 datetimes.');
    }

    const dias = [];
    for (const dia = new Date(cur); dia <= fim; dia.setDate(dia.getDate() + 1)) {
      dias.push(dia.toISOString().split('T')[0]);
    }

    /* Unidade com horarios configurados (TourForm's TimeSlotsEditor) --
       produto "Time point": uma entrada por (dia x slot), dateTime com a
       HORA especifica do slot (nao meia-noite), sem openingTimes (essa
       chave e exclusiva de "Time Period" -- confirmado no spec publico da
       GYG, ver comentario no topo do ficheiro).
       productId vai DENTRO de cada item (nao uma vez so no topo), e produtos
       "Time Period" tem de incluir openingTimes por item -- confirmado ao
       vivo pelo self-testing tool (2026-08-18). O SalDesk nao guarda
       horario de funcionamento por unidade, por isso usa-se sempre o dia
       inteiro (00:00-23:59), tal como a propria documentacao descreve
       para "opening times spanning the full day". O nome do campo e
       "availabilities" (plural) -- ver comentario do topo do ficheiro.
       openingTimes e um ARRAY de intervalos (nao um objecto unico) --
       confirmado pelo erro exacto de desserializacao Jackson do
       self-testing tool (2026-08-20): DTO real e
       ArrayList<SupplierApiAvailabilityOpeningTimesDTO>.
       CUT_OFF_OVER_API (Integrator Portal, "Test additional features") --
       falhou pelo self-testing tool (2026-08-31): "Cut off information
       is missing in get-availabilities response". Campo confirmado no
       spec publico OpenAPI: cutoffSeconds (inteiro, pode ser 0). O
       SalDesk nao impoe nenhuma antecedencia minima de reserva em
       lado nenhum do codigo -- 0 e o valor honesto, nunca inventado. */
    const unitMeta = parseUnitMeta(unit);
    const temHorarios = Array.isArray(unitMeta.time_slots) && unitMeta.time_slots.length > 0;
    const availabilities = (await vagasAnunciadas(unit, unitMeta, dias)).map(({ dateTime, vacancies }) => ({
      productId,
      dateTime,
      vacancies,
      ...(temHorarios ? {} : { openingTimes: [{ fromTime: '00:00', toTime: '23:59' }] }),
      cutoffSeconds: 0,
    }));

    return res.status(200).json({ data: { availabilities } });
  } catch (err) {
    next(err);
  }
}

/* Reserva ainda activa que ja tem esta referencia da GYG, ou null. Existe no fluxo "mudar quantidade de
   bilhetes": a GYG volta a chamar reserve e book com o MESMO gygBookingReference. Uma reserva ja
   cancelada nao conta: e um pedido novo.
   Procura por ota_hold_id em todos os retidos da referencia, seja qual for o estado: a actualizacao do
   retido depois do book pode ter falhado, e a GYG, que recebeu sucesso, nao repete. As reservas
   anteriores a 085 nao tem ota_hold_id: para essas vale o reservation_id do retido.
   excluirRetidoId: o retido a confirmar, que um pedido repetido em paralelo pode ja ter confirmado. */
async function reservaDaReferencia(operatorId, gygBookingReference, excluirRetidoId = null) {
  let query = supabaseAdmin
    .from('ota_reservation_holds')
    .select('id, unit_id, status, reservation_id')
    .eq('operator_id', operatorId)
    .eq('channel', 'getyourguide')
    .eq('external_ref', gygBookingReference);
  if (excluirRetidoId) query = query.neq('id', excluirRetidoId);
  const { data: retidos, error } = await query;
  if (error) throw error;

  const activaPor = async (coluna, ids) => {
    if (!ids.length) return null;
    const { data, error: errReserva } = await supabaseAdmin
      .from('reservations')
      .select('id, operator_id, unit_id, status, departure_id, ota_hold_id')
      .eq('operator_id', operatorId)
      .in(coluna, ids)
      .in('status', ESTADOS_ACTIVOS)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (errReserva) throw errReserva;
    return data;
  };
  const lista = retidos || [];
  const reserva = await activaPor('ota_hold_id', lista.map((h) => h.id))
    || await activaPor('id', lista.map((h) => h.reservation_id).filter(Boolean));
  if (!reserva) return null;

  const retido = lista.find((h) => h.id === reserva.ota_hold_id) || lista.find((h) => h.reservation_id === reserva.id);
  /* Um retido ainda 'held' ocupava os lugares outra vez, ao lado da sua reserva (tambem no gatilho da BD) */
  if (retido.status === 'held') {
    const errRetido = await marcarRetidoConfirmado(retido, reserva.id);
    if (errRetido) throw errRetido;
  }
  return { ...reserva, hold_id: retido.id };
}

/* Soma os "count" de bookingItems e valida que todas as categorias sao
   vendiveis -- usado por reserve e por book (o spec garante que os
   bookingItems de book replicam os de reserve, por isso a mesma validacao
   serve para os dois). total:null indica falha; invalidCategory identifica
   qual categoria foi rejeitada -- o self-testing tool da GYG (2026-08-20)
   confirmou que a resposta INVALID_TICKET_CATEGORY exige um campo
   "ticketCategory" com esse valor, nao so o errorCode/errorMessage. */
/* "Groups" -- confirmado no spec publico OpenAPI (2026-08-25): bookingItems
   leva sempre category:"GROUP", count:1 (sempre 1, nunca o tamanho do
   grupo), e groupSize:N A PAR desses dois campos, nao em vez deles.
   Uma reserva de grupo e sempre UMA so linha (nao faz sentido "2 grupos"
   na mesma chamada, dado que o slot fica exclusivo para um so grupo). */
function validarBookingItems(bookingItems) {
  if (!Array.isArray(bookingItems) || bookingItems.length === 0) {
    return { total: null, invalidCategory: null, isGroup: false, groupSize: null };
  }

  const temGrupo = bookingItems.some((item) => item.category === 'GROUP');
  if (temGrupo) {
    if (bookingItems.length !== 1) return { total: null, invalidCategory: 'GROUP', isGroup: true, groupSize: null };
    const groupSize = Number(bookingItems[0].groupSize) || 0;
    if (groupSize <= 0) return { total: null, invalidCategory: 'GROUP', isGroup: true, groupSize: null };
    return { total: groupSize, invalidCategory: null, isGroup: true, groupSize };
  }

  let total = 0;
  for (const item of bookingItems) {
    if (!SUPPORTED_TICKET_CATEGORIES.includes(item.category)) return { total: null, invalidCategory: item.category, isGroup: false, groupSize: null };
    total += Number(item.count) || 0;
  }
  if (total <= 0) return { total: null, invalidCategory: null, isGroup: false, groupSize: null };
  return { total, invalidCategory: null, isGroup: false, groupSize: null };
}

/* 2. Reservation ("reserve") -- retencao temporaria antes do booking final.
   Corpo confirmado pelo spec OpenAPI publico da GYG (ver comentario no
   topo do ficheiro): POST /1/reserve/, {data:{productId, dateTime,
   bookingItems, gygBookingReference}}. */
async function createReservation(req, res, next) {
  try {
    const corpo = req.body?.data || {};
    const { productId, dateTime, bookingItems, gygBookingReference } = corpo;

    if (!productId || !dateTime || !gygBookingReference) {
      return erro(res, 'VALIDATION_FAILURE', 'productId, dateTime and gygBookingReference are required.');
    }

    const { total: totalParticipantes, invalidCategory, isGroup, groupSize } = validarBookingItems(bookingItems);
    if (totalParticipantes === null) {
      return erro(res, 'INVALID_TICKET_CATEGORY', 'One or more requested ticket categories are not sellable.',
        invalidCategory ? { ticketCategory: invalidCategory } : {});
    }

    const unit = await encontrarUnidadePorProduto(productId);
    if (!unit) {
      return erro(res, 'INVALID_PRODUCT', 'This product does not exist or is not sellable.');
    }

    /* "Groups" so e valido para unidades com preco privado configurado
       (unitMeta.price_private, TourForm) -- nunca inventar um preco fixo. */
    const unitMetaGroup = parseUnitMeta(unit);
    const isGroupsProductReserve = unitMetaGroup.tour_type === 'privado' && !!unitMetaGroup.price_private;
    if (isGroup && !isGroupsProductReserve) {
      return erro(res, 'INVALID_PRODUCT', 'This product does not support group bookings.');
    }
    /* Simetrico ao caso acima: um productId "Groups" (Price per group, radio
       exclusivo do Integrator Portal) so aceita bookingItems no formato
       {category:"GROUP", ...} -- enviar ADULT/CHILD contra ele tem de ser
       rejeitado como categoria invalida, nao aceite silenciosamente. Achado
       real pelo self-testing tool (CERT-4, 2026-08-25): reserve com
       category:"ADULT" contra um produto de grupo devolvia 200 em vez de
       INVALID_TICKET_CATEGORY. */
    if (isGroupsProductReserve && !isGroup) {
      return erro(res, 'INVALID_TICKET_CATEGORY', 'This product only accepts GROUP booking items.',
        { ticketCategory: bookingItems?.[0]?.category });
    }

    /* dateTime chega como string, ex. "2026-09-01T00:00:00-01:00" (Time
       Period, sempre meia-noite) ou "2026-09-01T14:00:00-01:00" (Time
       point, hora real do slot). Extraido directamente da string (ver
       extrairDataHoraLocal) -- nunca via new Date().toISOString(), que
       normaliza para UTC e podia devolver o dia errado perto da meia-noite. */
    const { date: dateFrom, time: horaPedida } = extrairDataHoraLocal(dateTime);
    if (!dateFrom) {
      return erro(res, 'VALIDATION_FAILURE', 'dateTime must be a valid ISO 8601 datetime.');
    }

    /* "Change ticket quantities on existing Booking" -- a GYG reserva de novo
       (novo hold) com o MESMO gygBookingReference de uma reserva ja
       confirmada, para depois chamar /book outra vez com a quantidade
       actualizada. Sem excluir a reserva actual dessa mesma referencia da
       verificacao de disponibilidade, isto colidia sempre consigo mesmo
       (NO_AVAILABILITY) -- confirmado pelo self-testing tool (2026-08-20). */
    const existente = await reservaDaReferencia(unit.operator_id, gygBookingReference);

    /* Time point -- o slot pedido tem de bater certo com um dos horarios
       configurados da unidade, com capacidade partilhada (varias reservas
       cabem ate ao limite do slot), mesma logica ja usada no motor interno
       (publicController.criarReserva) e no booking do staff. */
    const activitySlotsReserve = Array.isArray(unitMetaGroup.time_slots) ? unitMetaGroup.time_slots : [];
    const actividade = eActividade(unit);
    const checkOut = actividade ? dateFrom : diaSeguinte(dateFrom);
    let holdStartTime = null;
    let temLugar; // (retido) => ha lugar? Com o retido ja gravado, conta so o que veio antes dele
    if (activitySlotsReserve.length > 0) {
      const slotEscolhido = activitySlotsReserve.find((s) => normalizarHora(s.time) === normalizarHora(horaPedida));
      if (!slotEscolhido) {
        return erro(res, 'NO_AVAILABILITY', 'This time slot is not available for this activity.');
      }
      holdStartTime = slotEscolhido.time;
      /* Dia bloqueado, estado e capacidade da saida, reservas e retidos activos: as mesmas regras
         dos outros canais e das vagas anunciadas. Um grupo ocupa o slot inteiro em exclusivo e, com
         saidas, tem de caber na capacidade. */
      temLugar = (retido) => verificarDisponibilidadeSlot(
        supabaseAdmin, unit.id, dateFrom, slotEscolhido.time, totalParticipantes, slotEscolhido.capacity, existente?.id, isGroup, retido,
      );
    } else if (actividade) {
      /* Sem slots (Time Period): soma das pessoas do dia contra a capacidade da unidade; um grupo
         precisa do dia vazio. */
      temLugar = (retido) => verificarLugarDia(supabaseAdmin, unit, dateFrom, totalParticipantes, isGroup, existente?.id, retido);
    } else {
      temLugar = () => verificarDisponibilidade(supabaseAdmin, unit.id, dateFrom, checkOut, existente?.id);
    }
    if (!(await temLugar())) {
      return erro(res, 'NO_AVAILABILITY', 'This activity is sold out for the requested date.');
    }

    /* Grupo: preco fixo (unitMetaGroup.price_private, ja validado acima).
       calcularPreco devolve o preco de UM dia para a unidade (nao multiplica
       por pessoas) -- mesma convencao ja usada em publicController.criarReserva
       e reservationsController.criar. O intervalo vai ate ao dia seguinte: com datas iguais
       calcularPreco devolve 0. */
    const total = isGroup
      ? Number(unitMetaGroup.price_private)
      : Math.round(calcularPreco(unit, dateFrom, diaSeguinte(dateFrom)).total * totalParticipantes * 100) / 100;
    /* .toISOString() traz milissegundos (".388Z"); a BD depois devolve isto
       reformatado como "+00:00" em vez de "Z" ao ler de volta -- o self-testing
       tool da GYG rejeitou esse formato como "Invalid datetime string" para
       reservationExpiration. Corta os milissegundos aqui e usa este MESMO
       valor (nunca o devolvido pela BD) tanto para gravar como para responder,
       igual ao formato ja aceite pela GYG em queryAvailability's dateTime. */
    const expiresAt = new Date(Date.now() + HOLD_MINUTES * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

    /* Saida: criada so agora, com tudo o resto verificado. Numa mudanca de quantidade o retido fica
       sem saida, para o gatilho nao contar a reserva antiga e a nova: a conta faz-se no book. */
    const saida = holdStartTime && !existente
      ? await obterOuCriarSaida(supabaseAdmin, unit, unitMetaGroup, dateFrom, holdStartTime)
      : null;

    const { data: hold, error } = await supabaseAdmin
      .from('ota_reservation_holds')
      .insert({
        operator_id:  unit.operators.id,
        unit_id:      unit.id,
        channel:      'getyourguide',
        external_ref: gygBookingReference,
        check_in:     dateFrom,
        check_out:    checkOut,
        start_time:   holdStartTime,
        departure_id: saida?.id || null,
        participants: totalParticipantes,
        total_price:  total,
        currency:     unit.operators?.currency || 'EUR',
        status:       'held',
        expires_at:   expiresAt,
        is_group_booking: isGroup,
      })
      .select()
      .single();

    if (error) {
      if (erroDeLugar(error)) {
        return erro(res, 'NO_AVAILABILITY', 'This activity is sold out for the requested date.');
      }
      throw error;
    }
    avisarGyg(unit.id);

    /* Sem saida no retido nao ha gatilho: dois reserve ao mesmo tempo podem passar ambos a verificacao.
       Ja gravado, este volta a contar; se perdeu o lugar, ou se a conta falhar, e cancelado. */
    if (actividade && !hold.departure_id) {
      let ficou = false;
      try {
        ficou = await temLugar(hold);
      } finally {
        if (!ficou) {
          const { error: errCancelar } = await supabaseAdmin.from('ota_reservation_holds')
            .update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('id', hold.id);
          if (errCancelar) console.error(`[GYG] Retido ${hold.id} sem lugar nao foi cancelado, ocupa ate expirar:`, errCancelar.message);
          else avisarGyg(unit.id);
        }
      }
      if (!ficou) {
        return erro(res, 'NO_AVAILABILITY', 'This activity is sold out for the requested date.');
      }
    }

    return res.status(200).json({
      data: {
        reservationReference:  hold.id,
        reservationExpiration: expiresAt,
      },
    });
  } catch (err) {
    next(err);
  }
}

/* 3. Reservation Cancellation -- confirmado pelo spec: POST
   /1/cancel-reservation/, {data:{gygBookingReference, reservationReference}},
   sucesso devolve {data:{}} vazio. */
async function cancelReservation(req, res, next) {
  try {
    const { reservationReference, gygBookingReference } = req.body?.data || {};
    if (!reservationReference || !gygBookingReference) {
      return erro(res, 'VALIDATION_FAILURE', 'reservationReference and gygBookingReference are required.');
    }

    const { data, error } = await supabaseAdmin
      .from('ota_reservation_holds')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', reservationReference)
      .in('status', ['held', 'expired']) // um retido vencido continua a poder ser cancelado depois de o cron o marcar
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return erro(res, 'INVALID_RESERVATION', 'The specified reservation does not exist or is not in a valid state.');
    }
    avisarGyg(data.unit_id);

    return res.status(200).json({ data: {} });
  } catch (err) {
    next(err);
  }
}

/* Avisa o operador (notificacao e email) de uma reserva feita na GetYourGuide. Em fundo: nunca
   atrasa nem faz falhar a resposta a GYG. */
function avisarOperadorDaReserva(reserva) {
  Promise.all([
    supabaseAdmin.from('operators').select('id, name, email, currency').eq('id', reserva.operator_id).maybeSingle(),
    supabaseAdmin.from('units').select('name').eq('id', reserva.unit_id).maybeSingle(),
  ]).then(([{ data: operator }, { data: unit }]) => operator && avisarNovaReserva({
    reserva, operator, unitName: unit?.name || '', canal: 'GetYourGuide',
  })).catch((err) => console.error('[GYG] Erro ao avisar o operador da reserva:', err.message));
}

/* Saida da reserva a confirmar: { id } (null quando a actividade ou o retido nao usam saidas) ou
   { recusa: true }. Se o horario ja saiu da actividade, vale a saida do retido ou, numa mudanca de
   quantidade, a da reserva antiga. Uma saida fechada depois do reserve ainda recebe o retido que ja la
   tem os lugares, porque a GYG ja os vendeu (o gatilho da 085 aceita o mesmo); uma cancelada nunca. */
async function saidaDoRetido(unit, hold, antiga) {
  if (!unit?.uses_departures || !hold.start_time) return { id: null };
  const recebe = (saida) => saida?.status === 'open' || (saida?.status === 'closed' && saida.id === hold.departure_id);

  try {
    const saida = await obterOuCriarSaida(supabaseAdmin, unit, parseUnitMeta(unit), hold.check_in, hold.start_time);
    return recebe(saida) ? { id: saida.id } : { recusa: true };
  } catch (err) {
    if (err.code !== 'INVALID_TIME_SLOT') throw err;
  }

  const id = hold.departure_id || antiga?.departure_id;
  if (!id) return { recusa: true };
  const { data: saida, error: errSaida } = await supabaseAdmin
    .from('departures').select('id, status').eq('id', id).eq('operator_id', hold.operator_id).maybeSingle();
  if (errSaida) throw errSaida;
  return recebe(saida) ? { id } : { recusa: true };
}

/* Mudanca de quantidade que nao se completou: a reserva antiga volta ao estado que tinha. O gatilho
   da saida tambem corre aqui e pode recusar (outro cliente ficou com o lugar, ou a saida fechou):
   nesse caso volta sem departure_id, porque o cliente nunca pode ficar sem reserva. hold: o retido novo. */
async function reporReservaAntiga(antiga, hold) {
  const repor = (extra = {}) => supabaseAdmin.from('reservations')
    .update({ status: antiga.status, updated_at: new Date().toISOString(), ...extra })
    .eq('id', antiga.id)
    .eq('operator_id', antiga.operator_id)
    .eq('status', 'cancelled') // se afinal continuava activa, nada muda
    .select('id');

  let { data, error } = await repor();
  if (error) {
    const recusada = erroDeLugar(error);
    console.error(`[GYG] Reserva ${antiga.id} nao voltou a primeira${recusada ? ', fica sem saida' : ''}:`, error.message);
    ({ data, error } = await repor(recusada ? { departure_id: null } : {}));
  }
  if (error) {
    console.error(`[GYG] Reserva ${antiga.id} ficou cancelada sem substituta, repor a mao:`, error.message);
    return;
  }
  avisarGyg(antiga.unit_id);
  if (data?.length) return;

  /* Nenhuma linha mudou: so esta certo se a reserva estiver activa */
  const { data: actual, error: errLeitura } = await supabaseAdmin.from('reservations')
    .select('status').eq('id', antiga.id).eq('operator_id', antiga.operator_id).maybeSingle();
  if (errLeitura || !ESTADOS_ACTIVOS.includes(actual?.status)) {
    console.error(`[GYG] Reserva ${antiga.id} (retido ${antiga.hold_id}) nao foi reposta depois de falhar o book do retido ${hold.id}; estado: ${
      actual?.status || errLeitura?.message || 'nao encontrada'}. Verificar a mao.`);
  }
}

/* Reserva que nasceu deste retido, em qualquer estado, ou null. As anteriores a 085 nao tem ota_hold_id:
   para essas vale o reservation_id do retido. */
async function reservaDoRetido(hold) {
  const procurar = async (coluna, valor) => {
    const { data, error } = await supabaseAdmin
      .from('reservations').select('*').eq(coluna, valor).eq('operator_id', hold.operator_id).maybeSingle();
    if (error) throw error;
    return data;
  };
  return await procurar('ota_hold_id', hold.id)
    || (hold.reservation_id ? procurar('id', hold.reservation_id) : null);
}

/* Grava a reserva de um retido e, numa mudanca de quantidade, cancela antes a antiga. Devolve
   { reserva, nova, substituida } ou { semLugar: true }; lanca os outros erros. nova: false quando outro
   pedido igual ja a tinha gravado. substituida: a reserva antiga, se foi este pedido a cancela-la.
   Um erro do supabase-js nao quer dizer que a escrita falhou (a resposta pode ter-se perdido): antes de
   repor a antiga procura-se sempre a reserva deste retido, e a antiga nunca volta ao lado da nova. */
async function gravarReserva(hold, antiga, linha) {
  let porRepor = null;
  let falha;
  try {
    if (antiga) {
      porRepor = antiga;
      const { data: canceladas, error } = await supabaseAdmin.from('reservations')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', antiga.id)
        .eq('operator_id', hold.operator_id)
        .in('status', ESTADOS_ACTIVOS)
        .select('id');
      if (error) throw error;
      if (!canceladas?.length) {
        porRepor = null; // outro pedido cancelou-a entretanto: nao e este que a repoe
        const outra = await reservaDoRetido(hold);
        if (outra) return { reserva: outra, nova: false, substituida: null };
      } else {
        avisarGyg(antiga.unit_id);
      }
    }
    const { data, error } = await supabaseAdmin.from('reservations').insert(linha).select().single();
    if (error) throw error;
    return { reserva: data, nova: true, substituida: porRepor };
  } catch (err) {
    falha = err;
  }

  let gravada;
  try {
    gravada = await reservaDoRetido(hold);
  } catch (errLeitura) {
    console.error(`[GYG] Retido ${hold.id}: nao se sabe se a reserva ${linha.id} ficou gravada${
      porRepor ? ` e a reserva antiga ${porRepor.id} pode estar cancelada` : ''}, verificar a mao:`, errLeitura.message);
    avisarGyg(hold.unit_id);
    throw falha;
  }
  if (gravada) return { reserva: gravada, nova: gravada.id === linha.id, substituida: porRepor };
  if (porRepor) await reporReservaAntiga(porRepor, hold);
  /* reservations_no_overlap (database/040), ou a saida cheia ou fechada (gatilho da 085) -- a
     unidade ficou indisponivel entre o hold ser criado e este booking ser confirmado. */
  if (falha.code === '23P01' || erroDeLugar(falha)) return { semLugar: true };
  throw falha;
}

// Devolve o erro (ja no log), se houver
async function marcarRetidoConfirmado(hold, reservaId) {
  const { error } = await supabaseAdmin
    .from('ota_reservation_holds')
    .update({ status: 'booked', reservation_id: reservaId, updated_at: new Date().toISOString() })
    .eq('id', hold.id);
  if (error) console.error(`[GYG] Retido ${hold.id} da reserva ${reservaId} nao ficou como confirmado:`, error.message);
  else avisarGyg(hold.unit_id); // deixou de ocupar lugares ao lado da reserva
  return error;
}

/* A substituicao ficou feita: so agora o retido antigo, as atribuicoes e os servicos de parceiros da
   reserva antiga caem com ela (se a nova falhasse, ficavam como estavam). */
async function limparReservaSubstituida(antiga) {
  const { error } = await supabaseAdmin.from('ota_reservation_holds')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('id', antiga.hold_id);
  if (error) console.error(`[GYG] Retido ${antiga.hold_id} da reserva substituida nao foi cancelado:`, error.message);
  cancelarAtribuicoesDaReserva(antiga.operator_id, antiga.id)
    .catch((e) => console.error('[GYG] Erro ao cancelar atribuicoes da reserva substituida:', e.message));
  cancelarServicosDeParceiroEmFundo(antiga.operator_id, antiga.id);
}

/* Resposta de sucesso do book. Nao ha sistema de bilhetes/QR real -- gera-se um codigo TEXT interno
   por participante, um por cada bookingItem.count, tal como o schema
   Ticket exige (category+ticketCode+ticketCodeType por participante). */
function responderReserva(res, reservaId, bookingItems) {
  const tickets = [];
  let n = 0;
  for (const item of bookingItems) {
    for (let i = 0; i < item.count; i++) {
      n += 1;
      tickets.push({
        category: item.category,
        ticketCode: `SALDESK-${reservaId}-${n}`,
        ticketCodeType: 'TEXT',
      });
    }
  }
  return res.status(200).json({ data: { bookingReference: reservaId, tickets } });
}

/* book repetido pela GYG para um retido que ja deu uma reserva: a mesma resposta, sem avisos novos, e
   o retido fica corrigido se a primeira vez o deixou por confirmar. */
async function responderReservaRepetida(res, hold, reserva, { gygBookingReference, bookingItems }) {
  if (hold.external_ref !== gygBookingReference || !ESTADOS_ACTIVOS.includes(reserva.status)) {
    return erro(res, 'INVALID_RESERVATION', 'The specified reservation does not exist or is not in a valid state.');
  }
  if (hold.status !== 'booked') await marcarRetidoConfirmado(hold, reserva.id);
  return responderReserva(res, reserva.id, bookingItems);
}

/* 4. Booking -- confirmado pelo spec: POST /1/book/, {data:{productId,
   reservationReference, gygBookingReference, currency, dateTime,
   bookingItems, travelers, comment}}, sucesso devolve {data:{bookingReference,
   tickets:[{category, ticketCode, ticketCodeType}]}}. */
async function createBooking(req, res, next) {
  try {
    const corpo = req.body?.data || {};
    const { reservationReference, gygBookingReference, bookingItems, travelers, comment } = corpo;

    if (!reservationReference || !gygBookingReference || !comment) {
      return erro(res, 'VALIDATION_FAILURE', 'reservationReference, gygBookingReference and comment are required.');
    }
    if (!Array.isArray(travelers) || travelers.length === 0 || !travelers[0]?.email) {
      return erro(res, 'VALIDATION_FAILURE', 'travelers[] with at least one entry (email, firstName, lastName, phoneNumber) is required.');
    }
    const { total: totalBook, invalidCategory: invalidCategoryBook } = validarBookingItems(bookingItems);
    if (totalBook === null) {
      return erro(res, 'INVALID_TICKET_CATEGORY', 'One or more requested ticket categories are not sellable.',
        invalidCategoryBook ? { ticketCategory: invalidCategoryBook } : {});
    }

    const { data: hold, error: errHold } = await supabaseAdmin
      .from('ota_reservation_holds')
      .select('*')
      .eq('id', reservationReference)
      .maybeSingle();
    if (errHold && errHold.code !== '22P02') throw errHold; // 22P02: a referencia nem e um id nosso

    const repetida = hold && await reservaDoRetido(hold);
    if (repetida) return responderReservaRepetida(res, hold, repetida, corpo);

    /* 'expired': a mesma resposta antes e depois de o cron marcar o retido vencido */
    if (!hold || !['held', 'expired'].includes(hold.status)) {
      return erro(res, 'INVALID_RESERVATION', 'The specified reservation does not exist or is not in a valid state.');
    }
    if (hold.status === 'expired' || new Date(hold.expires_at) < new Date()) {
      await supabaseAdmin.from('ota_reservation_holds').update({ status: 'expired' }).eq('id', hold.id);
      avisarGyg(hold.unit_id); // o cron ja nao o encontra
      return erro(res, 'INVALID_RESERVATION', `Expired reservation; ${HOLD_MINUTES}min hold time was exceeded.`);
    }

    /* Se ja existia uma reserva confirmada com este MESMO gygBookingReference
       (fluxo "mudar quantidade de bilhetes"), esta nova reserva substitui-a --
       cancela a antiga ANTES de inserir a nova (senao os lugares das duas contavam em dobro na
       saida, e reservations_no_overlap, database/040, rejeitava a insercao quando a antiga tem
       check_out no dia seguinte -- confirmado pelo self-testing
       tool, 2026-08-20). reservations nao tem estado "superseded", so
       "cancelled", que reflecte com precisao suficiente o resultado real.
       Tudo o que pode falhar ou recusar sem isso corre antes do cancelamento. */
    const antiga = await reservaDaReferencia(hold.operator_id, gygBookingReference, hold.id);

    const { data: unit, error: errUnidade } = await supabaseAdmin
      .from('units')
      .select('id, operator_id, uses_departures, pickup_mode, description, operators(operator_type)')
      .eq('id', hold.unit_id)
      .eq('operator_id', hold.operator_id)
      .maybeSingle();
    if (errUnidade) throw errUnidade;

    const saida = await saidaDoRetido(unit, hold, antiga);
    if (saida.recusa) {
      return erro(res, 'NO_AVAILABILITY', 'This activity is no longer available for the requested date.');
    }

    const traveller = travelers[0];
    const nomeCompleto = [traveller.firstName, traveller.lastName].filter(Boolean).join(' ') || 'GetYourGuide Guest';

    const customer = await obterOuCriarCliente(hold.operator_id, {
      name:  nomeCompleto,
      email: traveller.email || null,
      phone: traveller.phoneNumber || null,
      country_code: null,
    });

    const { reserva, nova, substituida, semLugar } = await gravarReserva(hold, antiga, {
      id:             crypto.randomUUID(), // reconhece a reserva deste pedido se a resposta do insert se perder
      operator_id:    hold.operator_id,
      unit_id:        hold.unit_id,
      customer_id:    customer.id,
      customer_name:  nomeCompleto,
      customer_email: traveller.email,
      customer_phone: traveller.phoneNumber || null,
      check_in:       hold.check_in,
      check_out:      eActividade(unit) ? hold.check_in : hold.check_out, // actividade: um so dia, tambem com retidos antigos
      start_time:     hold.start_time,
      guests:         hold.participants,
      total_price:    hold.total_price,
      status:         'confirmed',
      source:         'getyourguide',
      notes:          `GYG booking ref: ${gygBookingReference}. Comment: ${comment}`,
      is_group_booking: hold.is_group_booking,
      departure_id:   saida.id,
      ota_hold_id:    hold.id, // um retido, uma reserva; e o gatilho da saida nao conta o retido que ela converte
    });
    if (semLugar) {
      return erro(res, 'NO_AVAILABILITY', 'This activity is no longer available for the requested date.');
    }
    avisarGyg(hold.unit_id);
    if (substituida) await limparReservaSubstituida(substituida);
    if (!nova) return responderReservaRepetida(res, hold, reserva, corpo);

    await marcarRetidoConfirmado(hold, reserva.id);

    avisarOperadorDaReserva(reserva);
    /* So dispara se o email da reserva GYG coincidir com uma conta de
       viajante SalDesk ja existente -- normalmente nao coincide, ja que
       clientes da GYG reservam inteiramente dentro da plataforma deles. */
    criarNotificacaoViajante(
      traveller.email, 'booking_confirmed', 'A sua reserva foi confirmada.', `${frontendBase()}/viajante`,
    ).catch(() => {});

    return responderReserva(res, reserva.id, bookingItems);
  } catch (err) {
    next(err);
  }
}

/* 5. Booking Cancellation -- confirmado pelo spec: POST /1/cancel-booking/,
   {data:{bookingReference, gygBookingReference, productId}}, sucesso
   devolve {data:{}} vazio. */
async function cancelBooking(req, res, next) {
  try {
    const { bookingReference, gygBookingReference, productId } = req.body?.data || {};
    if (!bookingReference || !gygBookingReference || !productId) {
      return erro(res, 'VALIDATION_FAILURE', 'bookingReference, gygBookingReference and productId are required.');
    }

    const { data, error } = await supabaseAdmin
      .from('reservations')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', bookingReference)
      .eq('source', 'getyourguide')
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return erro(res, 'INVALID_BOOKING', 'The booking does not exist or is not in a valid state.');
    }

    avisarGyg(data.unit_id);
    cancelarServicosDeParceiroEmFundo(data.operator_id, data.id);
    /* Guia e condutor deixam de ver o servico */
    cancelarAtribuicoesDaReserva(data.operator_id, data.id)
      .catch((e) => console.error('[GYG] Erro ao cancelar atribuicoes da reserva:', e.message));
    /* na lingua do operador (uma consulta leve; falha = portugues) */
    criarAviso(supabaseAdmin, {
      operador: data.operator_id,
      tipo: 'cancellation',
      chave: 'reserva_cancelada_gyg',
      params: { cliente: data.customer_name, data: data.check_in },
      link: `/reservas/${data.id}`,
    }).then(({ error: notifErr }) => {
      if (notifErr) console.error('[Notificacao] Erro ao criar notificacao:', notifErr.message);
    });
    criarNotificacaoViajante(
      data.customer_email, 'cancelled', 'A sua reserva foi cancelada.', `${frontendBase()}/viajante`,
    ).catch(() => {});

    return res.status(200).json({ data: {} });
  } catch (err) {
    next(err);
  }
}

/* 6. Notify Availability -- direccao SalDesk -> GYG (nos e que chamamos),
   nao uma rota. Credenciais desta direccao sao dadas pela GYG, distintas
   das que a GYG usa para nos chamar.
   Schema confirmado ao vivo contra o sandbox oficial (2026-08-18, via as
   mensagens de validacao devolvidas ao enviar payloads incompletos de
   proposito): { data: { productId, availabilities: [{ dateTime, vacancies }] } }.
   dateTime tem de estar dentro dos proximos 90 dias. Ilha do Sal nao tem
   horario de verao, por isso o offset -01:00 e sempre correcto. */
async function notifyAvailabilityChanged(unitId) {
  const url      = process.env.GYG_NOTIFY_AVAILABILITY_URL;
  const username = process.env.GYG_NOTIFY_USERNAME;
  const password = process.env.GYG_NOTIFY_PASSWORD;
  if (!url || !username || !password) return;

  const { data: unit, error } = await supabaseAdmin
    .from('units')
    .select('id, status, capacity, uses_departures, ota_product_ids, description, operators(operator_type)')
    .eq('id', unitId)
    .maybeSingle();
  if (error) throw error;

  const productId = unit?.ota_product_ids?.getyourguide;
  if (!productId) return; // unidade nao ligada ao GYG

  const agora = Date.now();
  const dias = Array.from({ length: 90 }, (_, i) => new Date(agora + i * 86400000).toISOString().split('T')[0]);
  const availabilities = await vagasAnunciadas(unit, parseUnitMeta(unit), dias);

  await axios.post(url, { data: { productId, availabilities } }, { auth: { username, password }, timeout: 15000 });
}

module.exports = {
  queryAvailability,
  createReservation,
  cancelReservation,
  createBooking,
  cancelBooking,
  notifyAvailabilityChanged,
};
