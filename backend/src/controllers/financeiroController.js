const { supabaseAdmin } = require('../config/supabase');
const {
  percentChange, calcularPeriodoAnterior, calcularMetricas, bucketKey, emEur,
  ESTADOS_RECEITA, CANAIS_DIRECTOS, contaComoReceita, fracaoOcupada, diasDoPeriodo, erroValorMoeda,
} = require('../helpers/financeiroHelpers');
const ExcelJS = require('exceljs');
const { semItensDoMenu } = require('../helpers/tiposMenu');
const PDFDocument = require('pdfkit');

const arred = (n) => Math.round(n * 100) / 100;

/* Le todas as linhas de uma consulta por paginas de 1000 (o limite por pedido do PostgREST), para os
   totais nunca ficarem cortados. `consulta()` devolve uma consulta nova (ordenada por id) a cada pagina.
   Uma falha da BD lanca o erro: nunca se mostra receita 0 por engano. */
const PAGINA = 1000;
async function todasAsLinhas(consulta) {
  const linhas = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await consulta().range(de, de + PAGINA - 1);
    if (error) throw error;
    linhas.push(...(data || []));
    if (!data || data.length < PAGINA) break;
  }
  return linhas;
}

/* Reservas que tocam o periodo: as que comecam ate ao fim e acabam no inicio ou depois. O "gte"
   (e nao "gt") inclui os passeios do proprio dia no 1.o dia do periodo (check_in = check_out = inicio).
   O que conta como receita filtra-se depois com contaComoReceita (pela data do servico). */
function fetchReservas(operatorId, inicio, fim) {
  return todasAsLinhas(() => supabaseAdmin
    .from('reservations')
    .select('id, unit_id, total_price, status, check_in, check_out, guests, source, customer_id, customer_name, customer_email')
    .eq('operator_id', operatorId)
    .lte('check_in', fim)
    .gte('check_out', inicio)
    .order('id'));
}

function fetchReceitasManuais(operatorId, inicio, fim) {
  return todasAsLinhas(() => supabaseAdmin
    .from('manual_revenues')
    .select('amount, currency, date, category, notes')
    .eq('operator_id', operatorId)
    .gte('date', inicio)
    .lte('date', fim)
    .order('id'));
}

/* Pedidos feitos a mesa pelo menu digital (decisao do dono, 2026-12-18): contam como receita os
   entregues sem reserva, no dia de Cabo Verde (UTC-1) em que foram feitos. Os pre-pedidos de uma
   reserva (reservation_id) ja estao no total da reserva e nunca contam outra vez. So os restaurantes
   tem pedidos: nos outros tipos nem se le a tabela. */
const CANAL_PEDIDOS_MESA = 'table_orders';
function diaSeguinte(dia) {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
/* Dia de Cabo Verde (AAAA-MM-DD) de um instante */
function diaCaboVerde(instante) {
  return new Date(Date.parse(instante) - 3600000).toISOString().slice(0, 10);
}
async function fetchPedidosMesa(operatorId, inicio, fim, tipoOperador) {
  if (tipoOperador !== 'restaurant') return [];
  const linhas = await todasAsLinhas(() => supabaseAdmin
    .from('orders')
    .select('id, unit_id, total_price, created_at')
    .eq('operator_id', operatorId)
    .eq('status', 'delivered')
    .is('reservation_id', null)
    .gte('created_at', `${inicio}T00:00:00-01:00`)
    .lt('created_at', `${diaSeguinte(fim)}T00:00:00-01:00`)
    .order('id'));
  return linhas.map((p) => ({ ...p, dia: diaCaboVerde(p.created_at) }));
}
const somaPedidos = (pedidos) => arred(pedidos.reduce((s, p) => s + Number(p.total_price || 0), 0));

function fetchDespesas(operatorId, inicio, fim) {
  return todasAsLinhas(() => supabaseAdmin
    .from('expenses')
    .select('amount, currency, date, category, notes')
    .eq('operator_id', operatorId)
    .gte('date', inicio)
    .lte('date', fim)
    .order('id'));
}

async function resumo(req, res, next) {
  try {
    const { inicio, fim } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const prev = calcularPeriodoAnterior(inicio, fim);

    const tipo = req.operator.operator_type;
    const [unidadesRes, reservasAtual, reservasAnterior, manuaisAtual, manuaisAnterior, pedidosAtual, pedidosAnterior] = await Promise.all([
      supabaseAdmin.from('units').select('id, unit_type, capacity').eq('operator_id', req.operator.id).eq('status', 'active'),
      fetchReservas(req.operator.id, inicio, fim),
      fetchReservas(req.operator.id, prev.inicio, prev.fim),
      fetchReceitasManuais(req.operator.id, inicio, fim),
      fetchReceitasManuais(req.operator.id, prev.inicio, prev.fim),
      fetchPedidosMesa(req.operator.id, inicio, fim, tipo),
      fetchPedidosMesa(req.operator.id, prev.inicio, prev.fim, tipo),
    ]);

    if (unidadesRes.error) throw unidadesRes.error;
    /* pratos e menus de degustacao nao sao mesas: nao contam na taxa de ocupacao */
    const unidadesOcupaveis = semItensDoMenu(unidadesRes.data);
    const numUnidades = unidadesOcupaveis.length;
    /* actividades: a ocupacao pesa as pessoas pela capacidade de cada unidade */
    const ocupacao = {
      tipoOperador: req.operator.operator_type,
      capacidades: Object.fromEntries(unidadesOcupaveis.map((u) => [u.id, u.capacity])),
    };
    const atual    = calcularMetricas(reservasAtual,   numUnidades, inicio,     fim,      ocupacao);
    const anterior = calcularMetricas(reservasAnterior, numUnidades, prev.inicio, prev.fim, ocupacao);

    /* Receita manual soma-se ao total, mas fica fora de valor_medio/taxa_ocupacao
       -- essas metricas sao calculadas so a partir de reservas reais. */
    atual.receita_manual    = arred(manuaisAtual.reduce((s, r) => s + emEur(r.amount, r.currency), 0));
    anterior.receita_manual = arred(manuaisAnterior.reduce((s, r) => s + emEur(r.amount, r.currency), 0));
    /* Pedidos a mesa: tambem so no total (nao sao reservas nem ocupam a mesa) */
    atual.receita_pedidos    = somaPedidos(pedidosAtual);
    anterior.receita_pedidos = somaPedidos(pedidosAnterior);
    atual.receita    = arred(atual.receita    + atual.receita_manual    + atual.receita_pedidos);
    anterior.receita = arred(anterior.receita + anterior.receita_manual + anterior.receita_pedidos);

    const directasLista = reservasAtual.filter((r) => contaComoReceita(r, inicio, fim) && CANAIS_DIRECTOS.includes(r.source));
    const directas = directasLista.length;
    /* comissao que uma OTA teria cobrado (20%) sobre as reservas directas */
    const poupancaComissoes = arred(directasLista.reduce((s, r) => s + Number(r.total_price || 0), 0) * 0.20);

    return res.json({
      data: {
        periodo: { inicio, fim },
        periodo_anterior: prev,
        atual,
        anterior,
        directas,
        poupanca_comissoes: poupancaComissoes,
        variacao: {
          receita:       percentChange(atual.receita,       anterior.receita),
          num_reservas:  atual.num_reservas - anterior.num_reservas,
          valor_medio:   percentChange(atual.valor_medio,   anterior.valor_medio),
          taxa_ocupacao: atual.taxa_ocupacao - anterior.taxa_ocupacao,
        },
      },
      message: 'Resumo financeiro',
    });
  } catch (err) {
    next(err);
  }
}

async function receita(req, res, next) {
  try {
    const { inicio, fim, granularidade = 'week' } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const [reservas, manuais, pedidos] = await Promise.all([
      todasAsLinhas(() => supabaseAdmin
        .from('reservations')
        .select('check_in, total_price')
        .eq('operator_id', req.operator.id)
        .in('status', ESTADOS_RECEITA)
        .gte('check_in', inicio)
        .lte('check_in', fim)
        .order('id')),
      fetchReceitasManuais(req.operator.id, inicio, fim),
      fetchPedidosMesa(req.operator.id, inicio, fim, req.operator.operator_type),
    ]);

    const grupos = {};
    for (const r of reservas) {
      const chave = bucketKey(r.check_in, granularidade);
      if (!grupos[chave]) grupos[chave] = { periodo: chave, receita: 0, num_reservas: 0 };
      grupos[chave].receita += Number(r.total_price || 0);
      grupos[chave].num_reservas += 1;
    }
    for (const m of manuais) {
      const chave = bucketKey(m.date, granularidade);
      if (!grupos[chave]) grupos[chave] = { periodo: chave, receita: 0, num_reservas: 0 };
      grupos[chave].receita += emEur(m.amount, m.currency);
    }
    /* pedidos a mesa: so receita, nao sao reservas */
    for (const p of pedidos) {
      const chave = bucketKey(p.dia, granularidade);
      if (!grupos[chave]) grupos[chave] = { periodo: chave, receita: 0, num_reservas: 0 };
      grupos[chave].receita += Number(p.total_price || 0);
    }

    const resultado = Object.values(grupos)
      .map((g) => ({ ...g, receita: arred(g.receita) }))
      .sort((a, b) => a.periodo.localeCompare(b.periodo));

    return res.json({ data: resultado, message: 'Receita por período' });
  } catch (err) {
    next(err);
  }
}

/* Receita, reservas e ocupacao de cada unidade activa no periodo (as mesmas regras do resumo;
   nas actividades a ocupacao pesa as pessoas pela capacidade da unidade). Os pedidos a mesa somam-se a
   receita da mesa, sem contar como reservas nem ocupar a mesa. */
function porUnidade(unidadesLista, reservas, inicio, fim, tipoOperador, pedidos = []) {
  const dias = diasDoPeriodo(inicio, fim);
  return unidadesLista.map((unit) => {
    const reservasUnit = reservas.filter((r) => r.unit_id === unit.id);
    const contadas = reservasUnit.filter((r) => contaComoReceita(r, inicio, fim));
    const diasOcupados = dias.reduce(
      (s, d) => s + fracaoOcupada(reservasUnit, d, { tipoOperador, capacidade: unit.capacity }), 0,
    );
    const receitaPedidos = somaPedidos(pedidos.filter((p) => p.unit_id === unit.id));
    return {
      id: unit.id, name: unit.name, unit_type: unit.unit_type,
      num_reservas: contadas.length,
      receita: arred(contadas.reduce((s, r) => s + Number(r.total_price || 0), 0) + receitaPedidos),
      taxa_ocupacao: dias.length ? Math.min(100, Math.round((diasOcupados / dias.length) * 100)) : 0,
    };
  }).sort((a, b) => b.receita - a.receita);
}

async function unidades(req, res, next) {
  try {
    const { inicio, fim } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const tipo = req.operator.operator_type;
    const [unidadesRes, reservasRes, pedidos] = await Promise.all([
      supabaseAdmin.from('units').select('id, name, unit_type, capacity').eq('operator_id', req.operator.id).eq('status', 'active'),
      fetchReservas(req.operator.id, inicio, fim),
      fetchPedidosMesa(req.operator.id, inicio, fim, tipo),
    ]);
    if (unidadesRes.error) throw unidadesRes.error;

    return res.json({ data: porUnidade(semItensDoMenu(unidadesRes.data), reservasRes, inicio, fim, tipo, pedidos), message: 'Performance por unidade' });
  } catch (err) {
    next(err);
  }
}

/* Cliente de uma reserva: o registo de cliente, senao o email (sem maiusculas nem espacos); uma
   reserva sem nenhum dos dois fica sozinha (nunca se junta a outras "sem dados"). */
function chaveCliente(r) {
  if (r.customer_id) return `c:${r.customer_id}`;
  const email = String(r.customer_email || '').trim().toLowerCase();
  if (email) return `e:${email}`;
  return `r:${r.id}`;
}

async function topClientes(req, res, next) {
  try {
    const { inicio, fim } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const { data: reservas } = await supabaseAdmin
      .from('reservations')
      .select('id, customer_id, customer_name, customer_email, total_price')
      .eq('operator_id', req.operator.id)
      .in('status', ESTADOS_RECEITA)
      .gte('check_in', inicio)
      .lte('check_in', fim);

    const mapa = {};
    for (const r of reservas || []) {
      const key = chaveCliente(r);
      if (!mapa[key]) mapa[key] = { customer_name: r.customer_name, customer_email: r.customer_email, num_visitas: 0, total_gasto: 0 };
      mapa[key].num_visitas += 1;
      mapa[key].total_gasto += Number(r.total_price || 0);
    }

    const resultado = Object.values(mapa)
      .map((c) => ({ ...c, total_gasto: arred(c.total_gasto) }))
      .sort((a, b) => b.total_gasto - a.total_gasto)
      .slice(0, 10);

    return res.json({ data: resultado, message: 'Top clientes' });
  } catch (err) {
    next(err);
  }
}

async function canais(req, res, next) {
  try {
    const { inicio, fim } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const [reservas, pedidos] = await Promise.all([
      fetchReservas(req.operator.id, inicio, fim),
      fetchPedidosMesa(req.operator.id, inicio, fim, req.operator.operator_type),
    ]);
    const contadas = reservas.filter((r) => contaComoReceita(r, inicio, fim));

    const mapa = {};
    for (const r of contadas) {
      const source = r.source || 'manual';
      if (!mapa[source]) mapa[source] = { source, num_reservas: 0, receita: 0 };
      mapa[source].num_reservas += 1;
      mapa[source].receita += Number(r.total_price || 0);
    }

    const resultado = Object.values(mapa)
      .map((c) => ({ ...c, receita: arred(c.receita) }))
      .sort((a, b) => b.num_reservas - a.num_reservas);

    /* Pedidos a mesa: uma entrada propria, com 0 reservas (a quota de directas e o donut "de onde
       vem as reservas" contam so reservas) e o numero de pedidos a parte */
    const receitaPedidos = somaPedidos(pedidos);
    if (receitaPedidos > 0) {
      resultado.push({ source: CANAL_PEDIDOS_MESA, num_reservas: 0, num_pedidos: pedidos.length, receita: receitaPedidos });
    }

    return res.json({ data: resultado, message: 'Distribuicao por canal' });
  } catch (err) {
    next(err);
  }
}

/* Tudo o que o Excel e o PDF mostram, com as mesmas regras do ecra: reservas com servico no periodo
   (a lista mostra todas; os totais so as que contam), receitas manuais, pedidos a mesa e despesas em euros. */
async function dadosRelatorio(operatorId, inicio, fim, tipoOperador) {
  /* por paginas (o PostgREST devolve no maximo 1000 linhas) e com erro verificado: um relatorio
     cortado ou a zeros por uma falha da BD parecia verdadeiro */
  const [reservas, unidadesRes, manuais, despesasLista, pedidos] = await Promise.all([
    todasAsLinhas(() => supabaseAdmin
      .from('reservations')
      .select('*, units(name, unit_type)')
      .eq('operator_id', operatorId)
      .gte('check_in', inicio)
      .lte('check_in', fim)
      .order('check_in')
      .order('id')),
    supabaseAdmin
      .from('units')
      .select('id, name, unit_type, capacity')
      .eq('operator_id', operatorId)
      .eq('status', 'active'),
    fetchReceitasManuais(operatorId, inicio, fim),
    fetchDespesas(operatorId, inicio, fim),
    fetchPedidosMesa(operatorId, inicio, fim, tipoOperador),
  ]);

  if (unidadesRes.error) throw unidadesRes.error;
  const reservasContadas = reservas.filter((r) => contaComoReceita(r, inicio, fim));
  const receitaReservas = arred(reservasContadas.reduce((s, r) => s + Number(r.total_price || 0), 0));
  const receitaManual = arred(manuais.reduce((s, m) => s + emEur(m.amount, m.currency), 0));
  const receitaPedidos = somaPedidos(pedidos);
  const despesas = arred(despesasLista.reduce((s, d) => s + emEur(d.amount, d.currency), 0));

  return {
    reservas,
    reservasContadas,
    receitaReservas,
    receitaManual,
    receitaPedidos,
    receitaTotal: arred(receitaReservas + receitaManual + receitaPedidos),
    despesas,
    directas: reservasContadas.filter((r) => CANAIS_DIRECTOS.includes(r.source)).length,
    porUnidade: porUnidade(semItensDoMenu(unidadesRes.data), reservas, inicio, fim, tipoOperador, pedidos),
    manuais,
    despesasLista,
  };
}

async function exportExcel(req, res, next) {
  try {
    const { inicio, fim } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const d = await dadosRelatorio(req.operator.id, inicio, fim, req.operator.operator_type);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'SalDesk';
    workbook.created = new Date();

    const OCEAN = 'FF0D5470';
    const WHITE = 'FFFFFFFF';
    const headerStyle = { font: { bold: true, color: { argb: WHITE } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: OCEAN } }, alignment: { vertical: 'middle' } };

    /* Folha 1 — Reservas (todas as do periodo, com o estado; os totais so contam as confirmadas) */
    const wsRes = workbook.addWorksheet('Reservas');
    wsRes.columns = [
      { header: 'Check-in',   key: 'check_in',       width: 12 },
      { header: 'Check-out',  key: 'check_out',       width: 12 },
      { header: 'Unidade',    key: 'unit_name',       width: 20 },
      { header: 'Cliente',    key: 'customer_name',   width: 24 },
      { header: 'Email',      key: 'customer_email',  width: 28 },
      { header: 'Hospedes',   key: 'guests',          width: 10 },
      { header: 'Total (€)',  key: 'total_price',     width: 12 },
      { header: 'Status',     key: 'status',          width: 14 },
      { header: 'Fonte',      key: 'source',          width: 14 },
    ];
    wsRes.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const r of d.reservas) {
      wsRes.addRow({
        check_in: r.check_in, check_out: r.check_out,
        unit_name: r.units?.name || '',
        customer_name: r.customer_name, customer_email: r.customer_email,
        guests: r.guests, total_price: Number(r.total_price),
        status: r.status, source: r.source,
      });
    }

    /* Folha 2 — Resumo por unidade */
    const wsUnid = workbook.addWorksheet('Por Unidade');
    wsUnid.columns = [
      { header: 'Unidade',       key: 'name',           width: 22 },
      { header: 'Tipo',          key: 'unit_type',       width: 16 },
      { header: 'Reservas',      key: 'num_reservas',    width: 12 },
      { header: 'Receita (€)',   key: 'receita',         width: 14 },
      { header: 'Ocupacao (%)',  key: 'taxa_ocupacao',   width: 14 },
    ];
    wsUnid.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const u of d.porUnidade) wsUnid.addRow(u);

    /* Folha 3 — Receitas manuais */
    const wsMan = workbook.addWorksheet('Receitas manuais');
    wsMan.columns = [
      { header: 'Data',       key: 'date',     width: 12 },
      { header: 'Categoria',  key: 'category', width: 20 },
      { header: 'Valor',      key: 'amount',   width: 12 },
      { header: 'Moeda',      key: 'currency', width: 8 },
      { header: 'Valor (€)',  key: 'eur',      width: 12 },
      { header: 'Notas',      key: 'notes',    width: 30 },
    ];
    wsMan.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const m of d.manuais) {
      wsMan.addRow({ date: m.date, category: m.category, amount: Number(m.amount), currency: m.currency || 'EUR', eur: emEur(m.amount, m.currency), notes: m.notes || '' });
    }

    /* Folha 4 — Despesas */
    const wsDesp = workbook.addWorksheet('Despesas');
    wsDesp.columns = [
      { header: 'Data',       key: 'date',     width: 12 },
      { header: 'Categoria',  key: 'category', width: 20 },
      { header: 'Valor',      key: 'amount',   width: 12 },
      { header: 'Moeda',      key: 'currency', width: 8 },
      { header: 'Valor (€)',  key: 'eur',      width: 12 },
      { header: 'Notas',      key: 'notes',    width: 30 },
    ];
    wsDesp.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const e of d.despesasLista) {
      wsDesp.addRow({ date: e.date, category: e.category, amount: Number(e.amount), currency: e.currency || 'EUR', eur: emEur(e.amount, e.currency), notes: e.notes || '' });
    }

    /* Folha 5 — Resumo geral */
    const wsRes2 = workbook.addWorksheet('Resumo');
    wsRes2.columns = [{ header: 'Metrica', key: 'metrica', width: 30 }, { header: 'Valor', key: 'valor', width: 20 }];
    wsRes2.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    wsRes2.addRows([
      { metrica: 'Período', valor: `${inicio} a ${fim}` },
      { metrica: 'Reservas confirmadas', valor: d.reservasContadas.length },
      { metrica: 'Receita de reservas (€)', valor: d.receitaReservas },
      { metrica: 'Receitas manuais (€)', valor: d.receitaManual },
      ...(req.operator.operator_type === 'restaurant' ? [{ metrica: 'Pedidos à mesa (€)', valor: d.receitaPedidos }] : []),
      { metrica: 'Receita total (€)', valor: d.receitaTotal },
      { metrica: 'Despesas (€)', valor: d.despesas },
      { metrica: 'Reservas directas', valor: d.directas },
      { metrica: 'Operador', valor: req.operator.name },
    ]);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="saldesk-${inicio}-${fim}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
}

async function exportPdf(req, res, next) {
  try {
    const { inicio, fim } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const d = await dadosRelatorio(req.operator.id, inicio, fim, req.operator.operator_type);
    const eur = (v) => `EUR ${Number(v).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const OCEAN = '#0D5470';
    const N900   = '#1A2332';
    const N500   = '#6B7280';
    const N200   = '#E5E8EC';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="saldesk-${inicio}-${fim}.pdf"`);

    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    doc.pipe(res);

    doc.font('Helvetica-Bold').fontSize(18).fillColor(OCEAN).text('SalDesk', 40, 40);
    doc.font('Helvetica-Bold').fontSize(12).fillColor(N900).text(req.operator.name || '', 40, 62);
    doc.font('Helvetica').fontSize(9).fillColor(N500).text(`Relatório financeiro  ·  ${inicio} a ${fim}`, 40, 80);
    doc.moveTo(40, 100).lineTo(555, 100).strokeColor(N200).stroke();

    let y = 118;
    const summary = [
      ['Receita de reservas (confirmadas)', eur(d.receitaReservas)],
      ['Receitas manuais', eur(d.receitaManual)],
      ...(req.operator.operator_type === 'restaurant' ? [['Pedidos à mesa', eur(d.receitaPedidos)]] : []),
      ['Receita total', eur(d.receitaTotal)],
      ['Despesas', eur(d.despesas)],
      ['Reservas confirmadas', String(d.reservasContadas.length)],
      ['Reservas directas', String(d.directas)],
    ];
    summary.forEach(([label, value]) => {
      doc.font('Helvetica').fontSize(10).fillColor(N500).text(label, 40, y);
      doc.font('Helvetica-Bold').fontSize(10).fillColor(N900).text(value, 300, y);
      y += 18;
    });

    y += 16;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(OCEAN).text('Desempenho por unidade', 40, y);
    y += 20;
    const cols = [{ x: 40, w: 220, h: 'Unidade' }, { x: 260, w: 100, h: 'Tipo' }, { x: 370, w: 80, h: 'Reservas' }, { x: 460, w: 95, h: 'Receita' }];
    cols.forEach((c) => doc.font('Helvetica-Bold').fontSize(8).fillColor(N500).text(c.h.toUpperCase(), c.x, y, { width: c.w }));
    y += 14;
    doc.moveTo(40, y).lineTo(555, y).strokeColor(N200).stroke();
    y += 6;
    for (const u of d.porUnidade) {
      if (y > 760) { doc.addPage(); y = 40; }
      doc.font('Helvetica').fontSize(9).fillColor(N900).text(u.name, cols[0].x, y, { width: cols[0].w });
      doc.text(u.unit_type || '—', cols[1].x, y, { width: cols[1].w });
      doc.text(String(u.num_reservas), cols[2].x, y, { width: cols[2].w });
      doc.text(eur(u.receita), cols[3].x, y, { width: cols[3].w });
      y += 16;
    }

    y += 10;
    if (y > 700) { doc.addPage(); y = 40; }
    doc.font('Helvetica-Bold').fontSize(11).fillColor(OCEAN).text('Reservas confirmadas do período', 40, y);
    y += 20;
    const rcols = [{ x: 40, w: 60, h: 'Check-in' }, { x: 105, w: 60, h: 'Check-out' }, { x: 170, w: 140, h: 'Cliente' }, { x: 320, w: 120, h: 'Unidade' }, { x: 460, w: 95, h: 'Total' }];
    rcols.forEach((c) => doc.font('Helvetica-Bold').fontSize(8).fillColor(N500).text(c.h.toUpperCase(), c.x, y, { width: c.w }));
    y += 14;
    doc.moveTo(40, y).lineTo(555, y).strokeColor(N200).stroke();
    y += 6;
    for (const r of d.reservasContadas) {
      if (y > 770) { doc.addPage(); y = 40; }
      doc.font('Helvetica').fontSize(8).fillColor(N900).text(r.check_in || '—', rcols[0].x, y, { width: rcols[0].w });
      doc.text(r.check_out || '—', rcols[1].x, y, { width: rcols[1].w });
      doc.text(r.customer_name || '—', rcols[2].x, y, { width: rcols[2].w });
      doc.text(r.units?.name || '—', rcols[3].x, y, { width: rcols[3].w });
      doc.text(eur(r.total_price), rcols[4].x, y, { width: rcols[4].w });
      y += 14;
    }

    doc.end();
  } catch (err) { next(err); }
}

/* ── Receitas manuais ── */

async function listarReceitasManuais(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('manual_revenues')
      .select('*')
      .eq('operator_id', req.operator.id)
      .order('date', { ascending: false });
    if (error) throw error;
    return res.json({ data, message: 'Receitas manuais listadas' });
  } catch (err) { next(err); }
}

async function criarReceitaManual(req, res, next) {
  try {
    const { category, amount, currency, date, notes, receipt_url } = req.body;
    if (!category || amount === undefined || !date) {
      return res.status(400).json({ error: 'category, amount e date são obrigatórios', code: 'MISSING_FIELDS' });
    }
    const invalido = erroValorMoeda(amount, currency);
    if (invalido) return res.status(400).json(invalido);
    const { data, error } = await supabaseAdmin
      .from('manual_revenues')
      .insert({
        operator_id: req.operator.id,
        category,
        amount:      Number(amount),
        currency:    currency || 'EUR',
        date,
        notes:       notes || null,
        receipt_url: receipt_url || null,
      })
      .select()
      .single();
    if (error) throw error;
    return res.status(201).json({ data, message: 'Receita registada' });
  } catch (err) { next(err); }
}

async function actualizarReceitaManual(req, res, next) {
  try {
    const { category, amount, currency, date, notes, receipt_url } = req.body;
    const invalido = erroValorMoeda(amount, currency);
    if (invalido) return res.status(400).json(invalido);
    const updates = { updated_at: new Date().toISOString() };
    if (category !== undefined)    updates.category = category;
    if (amount !== undefined)      updates.amount = Number(amount);
    if (currency !== undefined && currency !== null && currency !== '') updates.currency = currency;
    if (date !== undefined)        updates.date = date;
    if (notes !== undefined)       updates.notes = notes || null;
    if (receipt_url !== undefined) updates.receipt_url = receipt_url || null;

    const { data, error } = await supabaseAdmin
      .from('manual_revenues')
      .update(updates)
      .eq('id', req.params.id)
      .eq('operator_id', req.operator.id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Receita não encontrada', code: 'NOT_FOUND' });
    return res.json({ data, message: 'Receita actualizada' });
  } catch (err) { next(err); }
}

async function eliminarReceitaManual(req, res, next) {
  try {
    const { error } = await supabaseAdmin
      .from('manual_revenues')
      .delete()
      .eq('id', req.params.id)
      .eq('operator_id', req.operator.id);
    if (error) throw error;
    return res.json({ data: null, message: 'Receita eliminada' });
  } catch (err) { next(err); }
}

async function forecast(req, res, next) {
  try {
    const operatorId = req.operator.id;
    const hoje = new Date();
    const hojeStr = hoje.toISOString().split('T')[0];

    const horizonte = new Date(hoje); horizonte.setUTCDate(horizonte.getUTCDate() + 8 * 7);
    const horizonteStr = horizonte.toISOString().split('T')[0];

    const anoPassadoInicio = new Date(hoje); anoPassadoInicio.setUTCFullYear(anoPassadoInicio.getUTCFullYear() - 1);
    const anoPassadoFim = new Date(horizonte); anoPassadoFim.setUTCFullYear(anoPassadoFim.getUTCFullYear() - 1);

    const seisMesesAtras = new Date(hoje); seisMesesAtras.setUTCMonth(seisMesesAtras.getUTCMonth() - 6);

    /* As mesmas regras da receita: confirmadas, em curso ou concluidas, pela data do servico */
    const [futurasRes, anoPassadoRes, historicoRes] = await Promise.all([
      supabaseAdmin.from('reservations').select('check_in, total_price')
        .eq('operator_id', operatorId).in('status', ESTADOS_RECEITA)
        .gte('check_in', hojeStr).lte('check_in', horizonteStr),
      supabaseAdmin.from('reservations').select('total_price')
        .eq('operator_id', operatorId).in('status', ESTADOS_RECEITA)
        .gte('check_in', anoPassadoInicio.toISOString().split('T')[0]).lte('check_in', anoPassadoFim.toISOString().split('T')[0]),
      supabaseAdmin.from('reservations').select('check_in, total_price')
        .eq('operator_id', operatorId).in('status', ESTADOS_RECEITA)
        .gte('check_in', seisMesesAtras.toISOString().split('T')[0]).lt('check_in', hojeStr),
    ]);

    const futuras = futurasRes.data || [];
    const confirmed_future_revenue = arred(futuras.reduce((s, r) => s + Number(r.total_price || 0), 0));
    const same_period_last_year = arred((anoPassadoRes.data || []).reduce((s, r) => s + Number(r.total_price || 0), 0));

    const porMes = {};
    for (const r of historicoRes.data || []) {
      const m = r.check_in.slice(0, 7);
      porMes[m] = (porMes[m] || 0) + Number(r.total_price || 0);
    }
    const valoresMes = Object.values(porMes);
    const historical_avg = valoresMes.length ? arred(valoresMes.reduce((a, b) => a + b, 0) / valoresMes.length) : 0;

    const weeks = [];
    for (let i = 0; i < 8; i++) {
      const inicioSemana = new Date(hoje); inicioSemana.setUTCDate(hoje.getUTCDate() + i * 7);
      const fimSemana = new Date(inicioSemana); fimSemana.setUTCDate(inicioSemana.getUTCDate() + 6);
      const inicioStr = inicioSemana.toISOString().split('T')[0];
      const fimStr = fimSemana.toISOString().split('T')[0];
      const daSemana = futuras.filter((r) => r.check_in >= inicioStr && r.check_in <= fimStr);
      weeks.push({
        week_label: `${inicioStr.slice(5)} a ${fimStr.slice(5)}`,
        /* datas completas: o ecra formata-as na lingua do painel (o week_label fica para versoes antigas) */
        week_start: inicioStr,
        week_end: fimStr,
        num_reservas: daSemana.length,
        receita: arred(daSemana.reduce((s, r) => s + Number(r.total_price || 0), 0)),
      });
    }

    return res.json({ data: { confirmed_future_revenue, same_period_last_year, historical_avg, weeks }, message: 'Previsao de receita' });
  } catch (err) { next(err); }
}

/* Alimenta as tabs "Transacoes" e "Caixa" do frontend (Financial.jsx) --
   ambas ja derivam tudo (filtro por metodo/estado, total em dinheiro, etc.)
   a partir desta mesma lista plana, sem precisar de nenhum endpoint
   separado para "Caixa". A rota nunca existiu -- as duas tabs ficavam
   sempre vazias em silencio. */
async function transacoes(req, res, next) {
  try {
    const { inicio, fim } = req.query;
    if (!inicio || !fim) {
      return res.status(400).json({ error: 'inicio e fim são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const { data, error } = await supabaseAdmin
      .from('reservations')
      .select('id, check_in, check_out, customer_name, source, payment_method, payment_status, total_price, amount_paid, units(name)')
      .eq('operator_id', req.operator.id)
      .neq('status', 'cancelled')
      .lte('check_in', fim)
      .order('check_in', { ascending: false })
      .limit(500);
    if (error) throw error;

    /* Tours/actividades/restaurante sao reservas de um so dia (check_in ===
       check_out) -- um filtro directo .gt('check_out', inicio) exclui essas
       linhas sempre que o dia calha exactamente no limite do periodo (mesmo
       bug ja corrigido em verificarDisponibilidade, bookingHelpers.js). */
    const resultado = (data || []).filter((r) => {
      const efectivo = r.check_out > r.check_in ? r.check_out : r.check_in;
      return efectivo >= inicio;
    });

    return res.json({ data: resultado, message: 'Transacoes listadas' });
  } catch (err) { next(err); }
}

module.exports = {
  resumo, receita, unidades, topClientes, canais, exportExcel, exportPdf, forecast, transacoes,
  listarReceitasManuais, criarReceitaManual, actualizarReceitaManual, eliminarReceitaManual,
  dadosRelatorio,
};
