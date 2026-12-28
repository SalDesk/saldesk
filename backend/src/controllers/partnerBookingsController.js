// Reservas entre parceiros: o vendedor junta um servico de um parceiro SalDesk a uma reserva sua.
// O prestador recebe uma reserva confirmada (source 'partner') em nome do vendedor;
// o turista nunca e contactado nem os seus dados de contacto chegam ao prestador.
const { supabaseAdmin } = require('../config/supabase');
const {
  parseUnitMeta, verificarDisponibilidadeSlot, hojeEHoraCaboVerde, slotJaComecou,
} = require('../helpers/bookingHelpers');
const { obterOuCriarCliente } = require('../helpers/customerHelper');
const { obterOuCriarSaida, erroDeLugar } = require('../helpers/saidas');
const { saoParceiros, prazoCancelamento, totalParceiro } = require('../helpers/parceiros');
const { avisarOperador, dataCurta, horaCurta } = require('../helpers/avisosParceiro');
const { avisarPrestadorCancelado, avisarGygDoPrestador, passouPrazo, ligacaoJaCancelada } = require('../helpers/cancelamentoParceiro');
const { retencaoActiva } = require('../helpers/lugarRetido');
const { cancelarAtribuicoesDaReserva } = require('../helpers/atribuicoesReserva');
const { avisarGyg } = require('../services/gygAviso');

const SEM_VAGAS = { error: 'O parceiro não tem vagas suficientes neste horário', code: 'PARTNER_UNAVAILABLE' };
const RESERVA_NAO_ELEGIVEL = { error: 'Só pode juntar serviços de parceiros a reservas pendentes ou confirmadas, de hoje em diante', code: 'PARTNER_RESERVATION_NOT_ELIGIBLE' };
const OFERTA_INDISPONIVEL = { error: 'Este serviço já não está disponível para parceiros', code: 'PARTNER_OFFER_UNAVAILABLE' };
const LIGACAO_NAO_ACTIVA = { error: 'Este serviço de parceiro já foi cancelado', code: 'PARTNER_BOOKING_NOT_ACTIVE' };

function getOperatorId(req) {
  return req.operator?.id;
}

// Numero vindo do corpo (number ou texto numerico); NaN para o resto.
function numero(valor) {
  if (typeof valor === 'number') return valor;
  if (typeof valor === 'string' && valor.trim() !== '') return Number(valor);
  return NaN;
}

// Data YYYY-MM-DD existente no calendario.
function dataValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [a, m, d] = valor.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// 'Ana Ferreira' -> 'Ana'
function primeiroNome(nome) {
  return String(nome || '').trim().split(/\s+/)[0] || '';
}

// Notas para o prestador: so o primeiro nome do turista, as pessoas e a recolha (se houver hotel).
function notasParaPrestador(reserva, guests) {
  let notas = `Cliente: ${primeiroNome(reserva.customer_name)} | ${guests} pessoas`;
  let meta = {};
  try { meta = JSON.parse(reserva.notes_guest || '{}') || {}; } catch { /* texto livre antigo, ignora */ }
  if (meta.hotel) {
    notas += ` | Recolha: ${meta.hotel}${meta.room ? ' — Quarto/Apto ' + meta.room : ''}`;
  }
  return notas;
}

async function criar(req, res, next) {
  try {
    const me = getOperatorId(req);
    const { seller_reservation_id, offer_id, service_date, start_time } = req.body || {};
    const guests = numero(req.body?.guests);
    const salePrice = numero(req.body?.sale_price);

    // 1. Campos
    if (!seller_reservation_id || !offer_id || !dataValida(service_date)
      || typeof start_time !== 'string' || !start_time.trim()
      || !Number.isInteger(guests) || guests < 1
      || !Number.isFinite(salePrice) || salePrice < 0) {
      return res.status(400).json({ error: 'Campos obrigatórios em falta ou inválidos', code: 'MISSING_FIELDS' });
    }

    // 2. Reserva do vendedor
    const { data: reserva, error: resErr } = await supabaseAdmin
      .from('reservations')
      .select('id, status, source, check_in, check_out, customer_name, notes_guest, payment_status, payment_method, hold_expires_at')
      .eq('id', seller_reservation_id).eq('operator_id', me).maybeSingle();
    if (resErr) throw resErr;
    if (!reserva) return res.status(404).json({ error: 'Não encontrado', code: 'NOT_FOUND' });

    // 3. So reservas pendentes ou confirmadas que ainda nao terminaram. Nunca uma reserva de
    // parceiro (nao se revende) nem um lugar retido por pagar com cartao (pode expirar ou ser
    // substituido sem passar pelo cancelamento do vendedor).
    const { hoje } = hojeEHoraCaboVerde();
    const inicioEstadia = reserva.check_in;
    const fimEstadia = reserva.check_out || reserva.check_in;
    if (!['pending', 'confirmed'].includes(reserva.status) || fimEstadia < hoje
      || reserva.source === 'partner' || retencaoActiva(reserva)) {
      return res.status(409).json(RESERVA_NAO_ELEGIVEL);
    }

    // 4. Data do servico dentro da estadia, de hoje em diante
    if (service_date < hoje || service_date < inicioEstadia || service_date > fimEstadia) {
      return res.status(400).json({ error: 'A data do serviço tem de estar dentro das datas da reserva', code: 'PARTNER_DATE_OUT_OF_STAY' });
    }

    // 5. Oferta activa, com a unidade activa
    const { data: oferta, error: ofErr } = await supabaseAdmin
      .from('partner_offers').select('*').eq('id', offer_id).maybeSingle();
    if (ofErr) throw ofErr;
    if (!oferta || oferta.active !== true) return res.status(404).json(OFERTA_INDISPONIVEL);
    const { data: unidade, error: unErr } = await supabaseAdmin
      .from('units').select('id, operator_id, name, description, status, uses_departures, pickup_mode')
      .eq('id', oferta.unit_id).eq('operator_id', oferta.operator_id).maybeSingle();
    if (unErr) throw unErr;
    if (!unidade || unidade.status !== 'active') return res.status(404).json(OFERTA_INDISPONIVEL);

    const { data: ops, error: opsErr } = await supabaseAdmin
      .from('operators').select('id, name, email, phone, currency').in('id', [me, oferta.operator_id]);
    if (opsErr) throw opsErr;
    const vendedor = (ops || []).find((o) => o.id === me);
    const prestador = (ops || []).find((o) => o.id === oferta.operator_id);
    if (!vendedor || !prestador) return res.status(404).json(OFERTA_INDISPONIVEL);

    // 6. Parceria aceite e activa
    if (!(await saoParceiros(me, prestador.id))) {
      return res.status(403).json({ error: 'Este operador não é seu parceiro', code: 'PARTNER_NOT_PARTNER' });
    }

    // 7. Mesma moeda
    const moeda = vendedor.currency || 'EUR';
    if ((prestador.currency || 'EUR') !== moeda) {
      return res.status(409).json({ error: 'Este parceiro usa outra moeda. Por agora, só é possível reservar serviços de parceiros com a mesma moeda.', code: 'PARTNER_CURRENCY_MISMATCH' });
    }

    // 8. Horario configurado
    const meta = parseUnitMeta(unidade);
    const slots = meta.time_slots;
    const slot = (Array.isArray(slots) ? slots : [])
      .find((s) => horaCurta(s.time) === horaCurta(start_time));
    if (!slot) {
      return res.status(400).json({ error: 'Horário inválido para esta actividade', code: 'INVALID_TIME_SLOT' });
    }
    const hora = horaCurta(slot.time);
    const capacidade = Number(slot.capacity) || 0;

    // 9. Vagas (a rpc volta a contar depois de trancar a unidade)
    if (slotJaComecou(service_date, hora)
      || !(await verificarDisponibilidadeSlot(supabaseAdmin, unidade.id, service_date, hora, guests, capacidade))) {
      return res.status(409).json(SEM_VAGAS);
    }

    // Com saidas, so depois de tudo o resto passar: valem a capacidade e o estado da saida (que pode
    // ter fechado desde a contagem). As reservas de parceiro nao levam recolha.
    const saida = await obterOuCriarSaida(supabaseAdmin, unidade, meta, service_date, hora);
    if (saida && saida.status !== 'open') return res.status(409).json(SEM_VAGAS);

    // 10. O cliente do prestador e o vendedor, nunca o turista
    const cliente = await obterOuCriarCliente(prestador.id, { name: vendedor.name, email: vendedor.email, phone: vendedor.phone });

    // 11-12. Reserva no prestador + ligacao + total do vendedor, numa so transaccao
    const { data: id, error: rpcErr } = await supabaseAdmin.rpc('criar_reserva_parceiro', {
      p_provider_operator_id: prestador.id,
      p_unit_id: unidade.id,
      p_customer_id: cliente.id,
      p_customer_name: vendedor.name,
      p_customer_email: vendedor.email,
      p_customer_phone: vendedor.phone || null,
      p_service_date: service_date,
      p_start_time: hora,
      p_guests: guests,
      p_capacity: saida ? saida.capacity : capacidade,
      ...(saida ? { p_departure_id: saida.id } : {}),
      p_partner_total: totalParceiro(oferta, guests),
      p_notes: notasParaPrestador(reserva, guests),
      p_seller_operator_id: me,
      p_seller_reservation_id: reserva.id,
      p_offer_id: oferta.id,
      p_unit_name: unidade.name,
      p_sale_price: Math.round(salePrice * 100) / 100,
      p_currency: moeda,
      p_cancel_deadline: prazoCancelamento(service_date, hora, oferta.cancel_hours).toISOString(),
    });
    if (rpcErr) {
      const msg = String(rpcErr.message || '');
      // Saida cheia ou fechada: recusa do gatilho da 085
      if (msg.includes('PARTNER_UNAVAILABLE') || ['DEPARTURE_FULL', 'DEPARTURE_CLOSED'].includes(erroDeLugar(rpcErr)?.code)) {
        return res.status(409).json(SEM_VAGAS);
      }
      if (msg.includes('PARTNER_RESERVATION_NOT_ELIGIBLE')) return res.status(409).json(RESERVA_NAO_ELEGIVEL);
      throw rpcErr;
    }
    avisarGyg(unidade.id);

    // 14. Aviso ao prestador (painel + email); nunca ao turista. Nao se espera: um email lento
    // atrasaria o 201 e o vendedor podia confirmar outra vez. avisarOperador nunca lanca.
    const dia = dataCurta(service_date);
    avisarOperador({
      operatorId: prestador.id,
      tipo: 'partner_booking_new',
      chave: 'parceiro_reserva_nova',
      params: { vendedor: vendedor.name, unidade: unidade.name, pessoas: guests, dia, hora },
      assunto: `Nova reserva de parceiro: ${unidade.name}, ${dia}`,
    });

    res.status(201).json({ data: { id } });
  } catch (err) { next(err); }
}

// Servicos de parceiros juntos a uma reserva do vendedor.
async function listarDaReserva(req, res, next) {
  try {
    const me = getOperatorId(req);
    const reservationId = req.query?.reservation_id;
    if (!reservationId) {
      return res.status(400).json({ error: 'reservation_id é obrigatório', code: 'MISSING_FIELDS' });
    }

    const { data: linhas, error } = await supabaseAdmin
      .from('partner_bookings')
      .select('id, provider_operator_id, unit_name, service_date, start_time, guests, partner_price, sale_price, currency, status, cancel_deadline, paid_at, created_at')
      .eq('seller_operator_id', me)
      .eq('seller_reservation_id', reservationId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    const lista = linhas || [];

    const ids = [...new Set(lista.map((l) => l.provider_operator_id))];
    let nomes = new Map();
    if (ids.length > 0) {
      const { data: ops, error: opsErr } = await supabaseAdmin
        .from('operators').select('id, name').in('id', ids);
      if (opsErr) throw opsErr;
      nomes = new Map((ops || []).map((o) => [o.id, o.name]));
    }

    const agora = Date.now();
    const data = lista.map((l) => ({
      id: l.id,
      unit_name: l.unit_name,
      provider_name: nomes.get(l.provider_operator_id) || null,
      service_date: l.service_date,
      start_time: l.start_time,
      guests: l.guests,
      partner_price: l.partner_price,
      sale_price: l.sale_price,
      currency: l.currency,
      status: l.status,
      cancel_deadline: l.cancel_deadline,
      paid_at: l.paid_at,
      can_cancel: l.status === 'active' && agora < new Date(l.cancel_deadline).getTime(),
    }));
    res.json({ data });
  } catch (err) { next(err); }
}

// O vendedor remove o servico de parceiro: a reserva do vendedor continua, a do prestador cai
// e o preco de venda sai do total. So antes do prazo de cancelamento da oferta.
async function cancelar(req, res, next) {
  try {
    const me = getOperatorId(req);
    const { data: ligacao, error } = await supabaseAdmin
      .from('partner_bookings')
      .select('id, seller_operator_id, provider_operator_id, provider_reservation_id, unit_name, service_date, start_time, guests, cancel_deadline, status')
      .eq('id', req.params.id).eq('seller_operator_id', me).maybeSingle();
    if (error) throw error;
    if (!ligacao) return res.status(404).json({ error: 'Não encontrado', code: 'NOT_FOUND' });
    if (ligacao.status !== 'active') return res.status(409).json(LIGACAO_NAO_ACTIVA);
    if (passouPrazo(ligacao)) {
      return res.status(409).json({ error: 'O prazo de cancelamento deste serviço já passou. Fale com o parceiro.', code: 'PARTNER_CANCEL_DEADLINE' });
    }

    const { error: rpcErr } = await supabaseAdmin.rpc('cancelar_reserva_parceiro', {
      p_id: ligacao.id,
      p_novo_estado: 'cancelled_by_seller',
      p_cancelar_prestador: true,
      p_ajustar_total: true,
    });
    if (rpcErr) {
      if (ligacaoJaCancelada(rpcErr)) return res.status(409).json(LIGACAO_NAO_ACTIVA);
      throw rpcErr;
    }
    await avisarGygDoPrestador(ligacao);

    // A reserva do prestador caiu: os guias dele deixam de ter o servico (uma falha so se regista)
    if (ligacao.provider_reservation_id) {
      await cancelarAtribuicoesDaReserva(ligacao.provider_operator_id, ligacao.provider_reservation_id)
        .catch((e) => console.error('[Atribuicoes] Erro ao cancelar atribuicoes da reserva do prestador:', e.message));
    }
    // Aviso ao prestador sem esperar pelo email
    avisarPrestadorCancelado(req.operator.name, ligacao);

    res.json({ data: { id: ligacao.id, status: 'cancelled_by_seller' } });
  } catch (err) { next(err); }
}

const MES_INVALIDO = { error: 'Mês inválido (YYYY-MM)', code: 'INVALID_MONTH' };
const PAGAMENTO_INVALIDO = { error: 'Escolha os serviços e o método de pagamento (transferência ou numerário)', code: 'PARTNER_PAY_INVALID' };

const arredondar = (n) => Math.round(n * 100) / 100;

// Agrupa as ligacoes por parceiro (contraparte), com total e pendente; ordenado por nome.
function agruparPorParceiro(ligacoes, campoParceiro, nomes) {
  const grupos = new Map();
  for (const l of ligacoes) {
    const id = l[campoParceiro];
    if (!grupos.has(id)) {
      grupos.set(id, { partner_operator_id: id, partner_name: nomes.get(id) || null, total: 0, pendente: 0, linhas: [] });
    }
    const g = grupos.get(id);
    const preco = Number(l.partner_price) || 0;
    g.total += preco;
    if (!l.paid_at) g.pendente += preco;
    g.linhas.push({
      id: l.id, service_date: l.service_date, start_time: l.start_time, unit_name: l.unit_name,
      guests: l.guests, partner_price: l.partner_price, paid_at: l.paid_at, paid_method: l.paid_method,
    });
  }
  const lista = [...grupos.values()];
  for (const g of lista) {
    g.total = arredondar(g.total);
    g.pendente = arredondar(g.pendente);
    g.linhas.sort((a, b) => String(a.service_date).localeCompare(String(b.service_date))
      || String(a.start_time).localeCompare(String(b.start_time)));
  }
  return lista.sort((a, b) => String(a.partner_name || '').localeCompare(String(b.partner_name || '')));
}

// Contas do mes: o que tenho a receber (sou prestador) e a pagar (sou vendedor), por parceiro.
async function contas(req, res, next) {
  try {
    const me = getOperatorId(req);
    const month = req.query?.month;
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json(MES_INVALIDO);
    }
    const [ano, mes] = month.split('-').map(Number);
    const inicio = `${month}-01`;
    const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    const fim = `${month}-${String(ultimo).padStart(2, '0')}`;

    const { data, error } = await supabaseAdmin
      .from('partner_bookings')
      .select('id, seller_operator_id, provider_operator_id, unit_name, service_date, start_time, guests, partner_price, paid_at, paid_method')
      .eq('status', 'active')
      .gte('service_date', inicio).lte('service_date', fim)
      .or(`seller_operator_id.eq.${me},provider_operator_id.eq.${me}`);
    if (error) throw error;
    const ligacoes = data || [];

    const ids = [...new Set(ligacoes.map((l) => (l.seller_operator_id === me ? l.provider_operator_id : l.seller_operator_id)))];
    let nomes = new Map();
    if (ids.length > 0) {
      const { data: ops, error: opsErr } = await supabaseAdmin.from('operators').select('id, name').in('id', ids);
      if (opsErr) throw opsErr;
      nomes = new Map((ops || []).map((o) => [o.id, o.name]));
    }

    res.json({
      data: {
        month,
        receber: agruparPorParceiro(ligacoes.filter((l) => l.provider_operator_id === me), 'seller_operator_id', nomes),
        pagar: agruparPorParceiro(ligacoes.filter((l) => l.seller_operator_id === me), 'provider_operator_id', nomes),
      },
    });
  } catch (err) { next(err); }
}

// O prestador marca servicos como pagos (a funcao SQL so toca nos que lhe pertencem).
async function marcarPagas(req, res, next) {
  try {
    const me = getOperatorId(req);
    const { ids, method } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((i) => typeof i !== 'string' || !i)
      || !['transfer', 'cash'].includes(method)) {
      return res.status(400).json(PAGAMENTO_INVALIDO);
    }
    const { hoje } = hojeEHoraCaboVerde();
    const { data, error } = await supabaseAdmin.rpc('marcar_reservas_parceiro_pagas', {
      p_provider_operator_id: me, p_ids: ids, p_method: method, p_date: hoje,
    });
    if (error) throw error;
    res.json({ data: { marked: data } });
  } catch (err) { next(err); }
}

module.exports = { criar, listarDaReserva, cancelar, contas, marcarPagas };
