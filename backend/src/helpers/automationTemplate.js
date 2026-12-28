/* Preenche as variaveis das mensagens das automacoes (assunto e corpo).

   Ha dois vocabularios em uso e os dois tem de funcionar:
     - os modelos prontos do painel:  {nome_cliente} {nome_tour} {data} {hora} {guia} {ponto_encontro}
     - o formulario manual (legado):  {{nome}} {{unidade}} {{check_in}} {{check_out}} {{total}} {{operador}}
   Antes, o envio so conhecia o segundo, por isso as mensagens criadas a partir dos
   modelos prontos chegavam ao cliente com as chavetas por preencher. */

const { diaDaRecolha } = require('./saidas');

function formatarData(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (d || '');
}

function formatarHora(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

function construirVariaveis(d) {
  const total = d.total_price ? `${Number(d.total_price).toFixed(2)} €` : '';
  return {
    // modelos prontos
    nome_cliente: d.customer_name || '',
    nome_tour: d.unit_name || '',
    data: formatarData(d.check_in),
    hora: formatarHora(d.start_time),
    guia: d.guide_name || '',
    ponto_encontro: d.meeting_point || '',
    link_avaliacao: d.review_link || '',
    link_reserva: d.booking_link || '',
    // formulario manual (legado: mantem a data em AAAA-MM-DD como ate aqui)
    nome: d.customer_name || '',
    unidade: d.unit_name || '',
    check_in: d.check_in || '',
    check_out: d.check_out || '',
    total,
    operador: d.operator_name || '',
  };
}

const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}|\{([a-z_]+)\}/gi;

/* Variaveis que podem faltar sem estragar a mensagem: quando nao ha valor, sai a
   frase inteira ("Guia: {guia}."), em vez de ficar "Guia: " vazio. */
const OPCIONAIS = ['guia', 'ponto_encontro'];

function renderTemplate(template, dados) {
  if (!template) return '';
  const vars = construirVariaveis(dados || {});
  let out = String(template);

  // Sem hora conhecida, tira tambem o "as"/"às"/"at" que a antecede.
  if (!vars.hora) out = out.replace(/\s+(?:as|às|at)\s+(?:\{\{\s*hora\s*\}\}|\{hora\})/gi, '');

  for (const nome of OPCIONAIS) {
    if (vars[nome]) continue;
    const token = `(?:\\{\\{\\s*${nome}\\s*\\}\\}|\\{${nome}\\})`;
    // Leva o espaco que a antecede e o ponto final, mas deixa o espaco que a segue (separa da frase seguinte).
    out = out.replace(new RegExp(`[^\\n.]*${token}[^\\n.]*\\.?`, 'g'), '');
  }
  out = out.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n');

  // Variavel desconhecida fica como esta (nunca se apaga texto que nao percebemos).
  return out.replace(TOKEN, (match, a, b) => {
    const nome = (a || b).toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, nome) ? vars[nome] : match;
  }).trim();
}

/* Nomes de variaveis que o sistema sabe preencher (os dois vocabularios). */
const VARIAVEIS_CONHECIDAS = Object.keys(construirVariaveis({}));

/* Variaveis usadas no texto que nao existem (ex.: {nome_clinte}): chegariam ao cliente por preencher. */
function variaveisDesconhecidas(template) {
  const vistas = new Set();
  for (const m of String(template || '').matchAll(TOKEN)) {
    const nome = (m[1] || m[2]).toLowerCase();
    if (!VARIAVEIS_CONHECIDAS.includes(nome)) vistas.add(m[0]);
  }
  return [...vistas];
}

/* Usa a variavel? (qualquer das duas formas, {nome} ou {{nome}}) */
function usaVariavel(template, nome) {
  for (const m of String(template || '').matchAll(TOKEN)) {
    if ((m[1] || m[2]).toLowerCase() === nome) return true;
  }
  return false;
}

/* Ponto de encontro escrito na ficha da actividade: fica no JSON de units.description (meeting_point).
   units nao tem coluna metadata; uma descricao em texto livre nao tem ponto de encontro. */
function pontoDeEncontro(unidade) {
  const raw = unidade?.description;
  if (typeof raw !== 'string' || !raw.startsWith('{')) return '';
  let meta;
  try { meta = JSON.parse(raw); } catch { return ''; }
  const v = meta?.meeting_point;
  return typeof v === 'string' ? v.trim() : '';
}

/* Valor de {ponto_encontro} numa reserva: com recolha, o local e a hora dela ("Hotel X, 08:15"; na vespera,
   tambem a data desse dia); sem recolha, o ponto de encontro da actividade.
   reserva: check_in, start_time, pickup_name, pickup_time e units(description). */
function encontroOuRecolha(reserva, idioma) {
  if (!reserva?.pickup_name) return pontoDeEncontro(reserva?.units);
  const hora = formatarHora(reserva.pickup_time);
  if (!hora) return reserva.pickup_name;
  const dia = diaDaRecolha(reserva.check_in, reserva.pickup_time, reserva.start_time);
  const vespera = dia === reserva.check_in ? '' : ` ${idioma === 'en' ? 'the day before' : 'na véspera'} (${formatarData(dia)})`;
  return `${reserva.pickup_name}, ${hora}${vespera}`;
}

module.exports = { encontroOuRecolha, pontoDeEncontro, renderTemplate, formatarData, formatarHora, VARIAVEIS_CONHECIDAS, variaveisDesconhecidas, usaVariavel };
