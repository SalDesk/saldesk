/* Coluna de reserva da actividade: opcao (as opcoes da actividade, quando as ha; senao por
   pessoa ou privado, so com os dois precos), quem vem (mais veiculos e idioma do guia), data e
   hora, local de recolha (so quando a actividade os tem) e o preco calculado pelo servidor (/quote,
   o mesmo calculo que criarReserva). A pagina nunca calcula o total: mostra as linhas que o servidor
   devolve.
   "Reservar" entrega a seleccao a onReservar(seleccao):
   { date, time, adults, children, mode, language, voucher, optionId, vehicles, guideLanguage,
     quote: { lines, total, before } }
   e, quando ha locais de recolha, tambem pickupPointId (null: ponto de encontro) e pickup: { name, time }.
   recusa (opcional): { code } da ultima reserva que o servidor recusou; a coluna pede outra vez o que
   deixou de servir (ver oQueEscolherDeNovo).
   onTemRecolha (opcional): chamado quando se sabe que a actividade tem locais de recolha. */
import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, Calendar, AlertCircle } from 'lucide-react';
import CalendarioReserva, { mesDeCaboVerde, somarMes } from './CalendarioReserva';
import HorariosReserva, { horarioDisponivel } from './HorariosReserva';
import FalhaComRepetir from './FalhaComRepetir';
import Passo from './Passo';
import PickupReserva from './PickupReserva';
import useRecolhaReserva, { oQueEscolherDeNovo } from '../../hooks/useRecolhaReserva';
import {
  opcoesValidas, nomeOpcao, unidadeOpcao, limitarVeiculos, opcaoMaisBarata, ofertaActual, textoOferta,
} from '../../utils/opcoesActividade';
import { nomeLingua } from '../../utils/paginaActividade';

const MAX_ADULTOS = 20;
const MAX_CRIANCAS = 10;
const ESPERA_COTACAO = 300;
const ESPERA_MES = 300;

const focoVisivel = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1';

/* Uma resposta nao-ok (429 do publicLimiter, 500) e uma falha, nunca "sem dados". Leva o codigo do servidor. */
async function lerJson(r) {
  if (r?.ok) return r.json();
  const corpo = await r?.json?.().catch(() => null);
  throw Object.assign(new Error(`HTTP ${r ? r.status : 0}`), { code: corpo?.code });
}

function Contador({ rotulo, valor, min, max, onMudar, menos, mais }) {
  const botao = `w-8 h-8 rounded-full border border-n-200 text-n-700 flex items-center justify-center hover:border-brand-500 hover:text-brand-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none ${focoVisivel}`;
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="font-body text-sm text-n-700">{rotulo}</span>
      <div className="flex items-center gap-3">
        <button type="button" aria-label={menos} className={botao} disabled={valor <= min} onClick={() => onMudar(valor - 1)}>
          <Minus size={14} strokeWidth={2} aria-hidden="true"/>
        </button>
        <span className="w-5 text-center font-display font-bold text-sm text-n-900" aria-live="polite">{valor}</span>
        <button type="button" aria-label={mais} className={botao} disabled={valor >= max} onClick={() => onMudar(valor + 1)}>
          <Plus size={14} strokeWidth={2} aria-hidden="true"/>
        </button>
      </div>
    </div>
  );
}

/* Codigo da lingua no fim da descricao do suplemento: "Suplemento de idioma (ES)" -> "ES" */
function codigoDoSuplemento(descricao) {
  const m = /\(([^()]+)\)\s*$/.exec(String(descricao || ''));
  return m ? m[1].trim() : '';
}

/* Rotulo em ingles de uma oferta: o label_en da oferta com esse label_pt, ou o texto por omissao */
function rotuloDaOfertaEn(descricao, meta) {
  const ofertas = Array.isArray(meta?.offers) ? meta.offers : [];
  const oferta = ofertas.find((o) => o && o.label_pt && o.label_pt === descricao);
  if (oferta) return oferta.label_en || descricao;
  const m = /^Oferta especial \(-(\d+)%\)$/.exec(String(descricao || ''));
  return m ? `Special offer (-${m[1]}%)` : descricao;
}

/* As descricoes das linhas vem do servidor em portugues; em ingles o rotulo sai do tipo.
   contexto (opcional): { opcao, meta } -- a opcao escolhida (nome em ingles) e o meta (ofertas). */
function rotuloDaLinha(linha, modo, voucher, en, contexto = {}) {
  if (linha.type === 'language') {
    const nome = nomeLingua(codigoDoSuplemento(linha.description), en ? 'en' : 'pt');
    return en ? `Language surcharge (${nome})` : `Suplemento de idioma (${nome})`;
  }
  if (linha.type === 'pickup') return en ? 'Pickup' : 'Recolha';
  if (!en) return linha.description;
  if (linha.type === 'option' || linha.type === 'vehicles') {
    return contexto.opcao ? nomeOpcao(contexto.opcao, 'en') : linha.description;
  }
  if (linha.type === 'children') return 'Children';
  if (linha.type === 'discount') {
    return linha.source === 'offer' ? rotuloDaOfertaEn(linha.description, contexto.meta) : `Discount ${voucher}`;
  }
  return modo === 'private' ? 'Private tour' : 'Adults';
}

/* Quantidade de uma linha: "× N", ou "· N pessoas" no tour (ou opcao) privado; o desconto e o
   suplemento de idioma nao tem */
function quantidadeDaLinha(linha, modo, en) {
  if (linha.type === 'discount' || linha.type === 'language' || !linha.quantity) return '';
  if (modo === 'private' && (linha.type === 'tour' || linha.type === 'option')) return ` · ${linha.quantity} ${en ? 'people' : 'pessoas'}`;
  return ` × ${linha.quantity}`;
}

/* Texto de uma linha do /quote (rotulo e quantidade); o modal de reserva usa-o na revisao */
export function textoDaLinha(linha, modo, voucher, en, contexto) {
  return `${rotuloDaLinha(linha, modo, voucher, en, contexto)}${quantidadeDaLinha(linha, modo, en)}`;
}

/* Dia corrente em Cabo Verde, 'YYYY-MM-DD' (como mesDeCaboVerde) */
function diaDeCaboVerde(agora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: 'Atlantic/Cape_Verde', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(agora);
  const p = (t) => partes.find((x) => x.type === t)?.value;
  return `${p('year')}-${p('month')}-${p('day')}`;
}

export default function ReservaActividade({
  api, slug, unit, meta = {}, lang, formatarPreco, desde, temPrivado, onReservar, recusa, onTemRecolha, children: extra,
}) {
  const en = lang === 'en';
  /* Opcoes primeiro: com opcoes, substituem a tabela de precos e o toggle por pessoa / privado */
  const opcoes = opcoesValidas(meta);
  const temOpcoes = opcoes.length > 0;
  const temPorPessoa = !temOpcoes && !!unit.base_price;
  const mostrarOpcao = temPorPessoa && !!temPrivado;
  /* Sem opcoes, sem preco por pessoa (0/vazio: o TourForm grava um preco em branco como 0) nem
     privado, reserva-se como sempre: por pessoa, com o preco a combinar com o operador */
  const semPreco = !temOpcoes && !temPorPessoa && !temPrivado;
  const linguas = Array.isArray(meta.languages) ? meta.languages.filter(Boolean) : [];
  const temHorariosNaUnidade = Array.isArray(meta.time_slots) && meta.time_slots.length > 0;
  const base = `${api}/public/${slug}/units/${unit.id}`;

  /* Suplemento de idioma (valor fixo por reserva); 0 ou em falta e sem suplemento */
  const suplementos = meta.language_surcharges && typeof meta.language_surcharges === 'object' ? meta.language_surcharges : {};
  const suplemento = (codigo) => {
    const n = Number(suplementos[codigo] ?? suplementos[String(codigo).toUpperCase()]);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  /* Uma so lingua com suplemento: o select aparece (o preco nunca fica escondido) e sem
     "Sem preferencia" -- o servidor assume essa lingua, como a coluna */
  const linguaUnicaPaga = linguas.length === 1 && suplemento(linguas[0]) > 0;
  const mostrarIdioma = linguas.length >= 2 || linguaUnicaPaga;

  const [opcaoId, setOpcaoId] = useState(temOpcoes ? opcoes[0].id : null);
  const opcao = temOpcoes ? (opcoes.find((o) => o.id === opcaoId) || opcoes[0]) : null;
  const opcaoActual = opcao ? opcao.id ?? null : null;
  const [modoEscolhido, setModo] = useState(temPorPessoa || semPreco || temOpcoes ? 'per_person' : 'private');
  /* Com opcoes, o modo segue o tipo da opcao: por grupo e o privado exclusivo */
  const modo = opcao ? (opcao.type === 'per_group' ? 'private' : 'per_person') : modoEscolhido;
  /* Com lotacao definida, comeca em min(2, lotacao) adultos (pelo menos 1) e adultos + criancas
     nunca passam da lotacao; sem lotacao ficam os limites fixos de sempre */
  const lotacaoN = Math.floor(Number(unit.capacity));
  const lotacao = Number.isFinite(lotacaoN) && lotacaoN >= 1 ? lotacaoN : null;
  const [adultos, setAdultos] = useState(lotacao ? Math.max(1, Math.min(2, lotacao)) : 2);
  const [criancas, setCriancas] = useState(0);
  const [idioma, setIdioma] = useState(linguaUnicaPaga ? linguas[0] : '');
  const pax = adultos + criancas;
  const maxAdultos = lotacao ? Math.max(1, lotacao - criancas) : MAX_ADULTOS;
  const maxCriancas = lotacao ? Math.max(0, lotacao - adultos) : MAX_CRIANCAS;
  /* Lingua que conta (a escolhida, ou a unica que a actividade tem) */
  const linguaEfectiva = idioma || (linguas.length === 1 ? linguas[0] : null);

  /* Veiculos (opcao por veiculo): entre ceil(pessoas / lugares) e uma pessoa por veiculo; o
     pedido segue as pessoas dentro desses limites (sem pedido, o minimo) */
  const porVeiculo = opcao?.type === 'per_vehicle';
  const [veiculosPedidos, setVeiculosPedidos] = useState(null);
  const veiculos = porVeiculo ? limitarVeiculos(opcao.seats, pax, veiculosPedidos) : null;
  const minVeiculos = porVeiculo ? limitarVeiculos(opcao.seats, pax) : 0;

  /* ── Calendario: mes corrente em Cabo Verde; se vier vazio, avanca um mes (uma vez so).
     Mudar pessoas ou modo espera 300 ms (como a cotacao); mudar de mes ou repetir pede logo.
     Uma falha mostra-se como falha (com "Tentar de novo") e nao gasta o avanco automatico. ── */
  const [mes, setMes] = useState(() => mesDeCaboVerde(new Date()));
  const mesInicial = useRef(mes).current;
  const jaAvancou = useRef(false);
  const [dias, setDias] = useState(null);
  const [falhaMes, setFalhaMes] = useState(false);
  const [tentativaMes, setTentativaMes] = useState(0);
  const pedidoMes = useRef(null);
  const [data, setData] = useState('');

  useEffect(() => {
    let activo = true;
    const anterior = pedidoMes.current;
    pedidoMes.current = { mes, tentativa: tentativaMes };
    const esperar = !!anterior && anterior.mes === mes && anterior.tentativa === tentativaMes;
    setDias(null);
    setFalhaMes(false);
    const espera = setTimeout(() => {
      fetch(`${base}/availability-month?month=${mes}&pax=${pax}&mode=${modo}`)
        .then(lerJson)
        .then((j) => {
          if (!activo) return;
          const livres = j?.data?.days && typeof j.data.days === 'object' ? j.data.days : {};
          if (!Object.keys(livres).length && mes === mesInicial && !jaAvancou.current) {
            jaAvancou.current = true;
            setMes(somarMes(mes, 1));
            return;
          }
          setDias(livres);
        })
        .catch(() => { if (activo) setFalhaMes(true); });
    }, esperar ? ESPERA_MES : 0);
    return () => { activo = false; clearTimeout(espera); };
  }, [base, mes, pax, modo, mesInicial, tentativaMes]);

  /* Dia escolhido que deixou de ter lugar (mais pessoas, outro modo) sai da seleccao */
  useEffect(() => {
    if (data && dias && data.startsWith(mes) && !dias[data]) setData('');
  }, [dias, data, mes]);

  /* ── Horarios do dia ── */
  const [horarios, setHorarios] = useState([]);
  const [aCarregarHorarios, setACarregarHorarios] = useState(false);
  const [falhaHorarios, setFalhaHorarios] = useState(false);
  const [tentativaHorarios, setTentativaHorarios] = useState(0);
  const [hora, setHora] = useState('');
  const [horaRecusada, setHoraRecusada] = useState(''); // a hora que o servidor disse ja nao existir neste dia

  useEffect(() => {
    setHorarios([]);
    setHora('');
    setFalhaHorarios(false);
    if (!data || !temHorariosNaUnidade) { setACarregarHorarios(false); return undefined; }
    let activo = true;
    setACarregarHorarios(true);
    fetch(`${base}/slot-availability?date=${data}`)
      .then(lerJson)
      .then((j) => {
        if (!activo) return;
        if (!Array.isArray(j?.data)) throw new Error('slot-availability sem lista');
        setHorarios(j.data);
      })
      .catch(() => { if (activo) setFalhaHorarios(true); })
      .finally(() => { if (activo) setACarregarHorarios(false); });
    return () => { activo = false; };
  }, [base, data, temHorariosNaUnidade, tentativaHorarios]);

  /* Hora que deixou de servir sai; com um so horario livre, fica escolhido (salvo se acabou de ser recusado:
     escolhe-lo outra vez repetia o pedido sem fim) */
  useEffect(() => {
    const livres = horarios.filter((h) => horarioDisponivel(h, pax, modo));
    setHora((h) => (h && livres.some((x) => x.time === h) ? h : (livres.length === 1 && livres[0].time !== horaRecusada ? livres[0].time : '')));
  }, [horarios, pax, modo, horaRecusada]);

  /* Outro dia: a hora do anterior sai logo, para nao se pedirem locais de recolha com ela */
  function escolherData(d) {
    if (d !== data) setHora('');
    setHoraRecusada('');
    setData(d);
  }
  function escolherHora(h) {
    setHoraRecusada('');
    setHora(h);
  }

  /* ── Cotacao do servidor (com espera de 300 ms entre mudancas) ── */
  const [textoVoucher, setTextoVoucher] = useState('');
  const [voucher, setVoucher] = useState('');
  const [cotacao, setCotacao] = useState(null);
  const [aCotar, setACotar] = useState(true);
  const [falhaCotacao, setFalhaCotacao] = useState(false);
  const [tentativaCotacao, setTentativaCotacao] = useState(0);

  /* ── Local de recolha: a lista depende do dia, da hora, do modo e da opcao ── */
  const recolha = useRecolhaReserva({
    unitId: unit.id,
    pedido: data && (!temHorariosNaUnidade || hora)
      ? { date: data, time: hora || undefined, mode: modo, option: opcaoActual || undefined, lang: en ? 'en' : 'pt' }
      : null,
    pessoas: pax,
    pontoEncontro: typeof meta.meeting_point === 'string' ? meta.meeting_point.trim() : '',
    cotacao,
    aCotar,
    repetirCotacao: () => setTentativaCotacao((t) => t + 1),
    pedir: (_, pedido) => {
      const q = new URLSearchParams(Object.entries(pedido).filter(([, v]) => v !== undefined));
      return fetch(`${base}/pickups?${q.toString()}`).then(lerJson).then((j) => {
        if (!Array.isArray(j?.data)) throw new Error('pickups sem lista');
        return j.data;
      });
    },
  });
  const pickupPedido = recolha.paraCotacao;

  const pedirDatasEHoras = () => {
    setTentativaMes((t) => t + 1);
    setTentativaHorarios((t) => t + 1);
  };
  useEffect(() => {
    if (!recolha.horaRecusada) return;
    setHoraRecusada(hora);
    pedirDatasEHoras();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recolha.horaRecusada]);

  const temRecolha = recolha.locais.length > 0 || cotacao?.error?.code === 'PICKUP_REQUIRED';
  useEffect(() => {
    if (temRecolha) onTemRecolha?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [temRecolha]);

  /* Reserva recusada no envio: o que deixou de servir pede-se outra vez */
  useEffect(() => {
    const falta = oQueEscolherDeNovo(recusa?.code);
    if (falta === 'recolha') recolha.aoSerRecusada(recusa.code);
    if (falta === 'data') pedirDatasEHoras();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recusa]);

  useEffect(() => {
    let activo = true;
    setACotar(true);
    setFalhaCotacao(false);
    const espera = setTimeout(() => {
      const q = new URLSearchParams({ adults: String(adultos), children: String(criancas), mode: modo });
      if (opcaoActual) q.set('option', opcaoActual);
      if (veiculos) q.set('vehicles', String(veiculos));
      if (linguaEfectiva) q.set('glang', linguaEfectiva);
      /* a data decide a oferta automatica: sem data, a cotacao vem sem oferta */
      if (data) q.set('date', data);
      if (voucher) q.set('voucher', voucher);
      if (pickupPedido) q.set('pickup', pickupPedido);
      fetch(`${base}/quote?${q.toString()}`)
        .then(lerJson)
        .then((j) => {
          if (!activo) return;
          if (!j?.data || typeof j.data !== 'object') throw new Error('quote sem dados');
          setCotacao({ ...j.data, pickupPedido });
        })
        .catch(() => { if (activo) { setCotacao(null); setFalhaCotacao(true); } })
        .finally(() => { if (activo) setACotar(false); });
    }, ESPERA_COTACAO);
    return () => { activo = false; clearTimeout(espera); };
  }, [base, adultos, criancas, modo, opcaoActual, veiculos, linguaEfectiva, data, voucher, pickupPedido, tentativaCotacao]);

  const erro = cotacao?.error || null;
  const voucherInvalido = erro?.code === 'INVALID_VOUCHER';
  /* O codigo perdeu para uma oferta melhor: nao se aplica (nem vai na reserva) */
  const voucherIgnorado = !!cotacao?.voucher_ignored;
  /* Codigo invalido com uma oferta a aplicar: aviso do codigo, sem bloquear a reserva */
  const erroCodigoComOferta = cotacao?.voucher_error || null;
  /* Falta escolher o local de recolha, ou o escolhido saiu: di-lo a lista de locais, nao o preco */
  const erroRecolha = erro?.code === 'PICKUP_REQUIRED' || erro?.code === 'INVALID_PICKUP';
  const erroBloqueia = !!erro && !voucherInvalido && !erroRecolha;
  /* Uma unidade com time_slots precisa sempre de hora (o servidor devolve sempre os horarios
     configurados; lista vazia ou falha nunca dispensam a hora). Sem cotacao valida, ou com uma pedida
     para outra escolha de recolha, nao reserva. */
  const podeReservar = !!data && !aCarregarHorarios && !falhaHorarios && (!temHorariosNaUnidade || !!hora)
    && !aCotar && !falhaCotacao && !!cotacao && cotacao.pickupPedido === pickupPedido
    && !erroBloqueia && !erroRecolha && recolha.pronta;

  function aplicarVoucher(e) {
    e.preventDefault();
    setVoucher(textoVoucher.trim().toUpperCase());
  }

  function reservar() {
    if (!podeReservar) return;
    onReservar?.({
      date: data,
      time: hora || null,
      adults: adultos,
      children: criancas,
      mode: modo,
      language: linguaEfectiva,
      voucher: voucher && !voucherInvalido && !voucherIgnorado && !erroCodigoComOferta ? voucher : null,
      optionId: opcaoActual,
      vehicles: veiculos,
      guideLanguage: linguaEfectiva,
      quote: { lines: cotacao.lines || [], total: cotacao.total, before: cotacao.before ?? null },
      ...(recolha.locais.length ? {
        pickupPointId: recolha.local?.pickup_point_id ?? null,
        pickup: recolha.local ? { name: recolha.local.name, time: recolha.local.pickup_time } : null,
      } : {}),
    });
  }

  const valor = (v) => {
    const n = Number(v) || 0;
    if (n === 0) return en ? 'Free' : 'Grátis';
    return n < 0 ? `-${formatarPreco(-n)}` : formatarPreco(n);
  };

  let numero = 0;
  const proximo = () => { numero += 1; return numero; };
  const opcaoBotao = (activo) => `flex-1 text-xs font-body font-semibold py-2 rounded-lg transition-colors motion-reduce:transition-none ${focoVisivel} ${activo ? 'bg-white text-brand-700 shadow-sm' : 'text-n-500 hover:text-n-700'}`;

  /* "Desde": com opcoes, a mais barata e a sua unidade (por pessoa / grupo / veiculo) */
  const maisBarata = temOpcoes ? opcaoMaisBarata(meta) : null;
  const oferta = ofertaActual(meta, diaDeCaboVerde(new Date()));
  const contextoLinhas = { opcao, meta };
  const antes = cotacao && cotacao.before != null && Number(cotacao.before) > Number(cotacao.total) ? Number(cotacao.before) : null;
  /* Linhas da cotacao que passam no filtro; sem nenhuma, nada */
  const linhas = (filtro) => {
    const lista = (cotacao.lines || []).filter(filtro);
    return lista.length > 0 && (
      <ul className="space-y-1">
        {lista.map((l, i) => (
          <li key={`${l.type}-${i}`} className={`flex justify-between gap-3 text-sm font-body ${l.type === 'discount' ? 'text-emerald-700' : 'text-n-600'}`}>
            <span className="min-w-0">{textoDaLinha(l, modo, voucher, en, contextoLinhas)}</span>
            <span className="shrink-0">{valor(l.total)}</span>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="bg-white border border-n-200 rounded-2xl shadow-sm p-5 space-y-6">
      <div className="space-y-2">
        {maisBarata ? (
          <p className="font-body text-sm text-n-500">
            {en ? 'From' : 'Desde'}{' '}
            <span className="font-display font-extrabold text-2xl text-brand-700">{formatarPreco(maisBarata.price)}</span>{' '}
            {unidadeOpcao(maisBarata, lang)}
          </p>
        ) : desde?.valor ? (
          <p className="font-body text-sm text-n-500">
            {en ? 'From' : 'Desde'}{' '}
            <span className="font-display font-extrabold text-2xl text-brand-700">{formatarPreco(desde.valor)}</span>{' '}
            {desde.porGrupo ? (en ? 'per group' : 'por grupo') : (en ? 'per person' : 'por pessoa')}
          </p>
        ) : (
          <p className="font-display font-bold text-lg text-n-500">{en ? 'On request' : 'Consultar'}</p>
        )}
        {oferta && (
          <p className="inline-flex max-w-full items-center rounded-full bg-emerald-50 border border-emerald-100 px-2.5 py-0.5 text-xs font-body font-semibold text-emerald-700"
            title={(en ? oferta.label_en || oferta.label_pt : oferta.label_pt) || undefined}>
            {textoOferta(oferta, lang)}
          </p>
        )}
      </div>

      {temOpcoes && (
        <Passo numero={proximo()} titulo={en ? 'Choose an option' : 'Escolha a opção'}>
          <div className="space-y-2">
            {opcoes.map((o) => {
              const activa = o === opcao;
              return (
                <button key={o.id ?? nomeOpcao(o, 'pt')} type="button" aria-pressed={activa}
                  onClick={() => { setOpcaoId(o.id); setVeiculosPedidos(null); }}
                  className={`w-full text-left rounded-xl border px-3 py-2.5 transition-colors motion-reduce:transition-none ${focoVisivel} ${activa ? 'border-brand-700 bg-brand-50' : 'border-n-200 hover:border-brand-500'}`}>
                  <span className="block font-body font-semibold text-sm text-n-900 break-words">{nomeOpcao(o, lang)}</span>
                  <span className="block font-body text-xs text-n-600">{formatarPreco(o.price)} {unidadeOpcao(o, lang)}</span>
                </button>
              );
            })}
          </div>
        </Passo>
      )}

      {mostrarOpcao && (
        <Passo numero={proximo()} titulo={en ? 'Choose an option' : 'Escolha a opção'}>
          <div className="flex gap-1 p-1 bg-n-100 rounded-xl">
            <button type="button" aria-pressed={modo === 'per_person'} onClick={() => setModo('per_person')} className={opcaoBotao(modo === 'per_person')}>
              {en ? 'Per person' : 'Por pessoa'}
            </button>
            <button type="button" aria-pressed={modo === 'private'} onClick={() => setModo('private')} className={opcaoBotao(modo === 'private')}>
              {en ? 'Private / group' : 'Privado / grupo'}
            </button>
          </div>
        </Passo>
      )}

      <Passo numero={proximo()} titulo={en ? "Who's coming?" : 'Quem vem?'}>
        <Contador rotulo={en ? 'Adults' : 'Adultos'} valor={adultos} min={1} max={maxAdultos} onMudar={setAdultos}
          menos={en ? 'Fewer adults' : 'Menos adultos'} mais={en ? 'More adults' : 'Mais adultos'}/>
        <Contador rotulo={en ? 'Children' : 'Crianças'} valor={criancas} min={0} max={maxCriancas} onMudar={setCriancas}
          menos={en ? 'Fewer children' : 'Menos crianças'} mais={en ? 'More children' : 'Mais crianças'}/>
        {porVeiculo && (
          <Contador rotulo={en ? 'Vehicles' : 'Veículos'} valor={veiculos} min={minVeiculos} max={Math.max(minVeiculos, pax)}
            onMudar={setVeiculosPedidos} menos={en ? 'Fewer vehicles' : 'Menos veículos'} mais={en ? 'More vehicles' : 'Mais veículos'}/>
        )}
        {mostrarIdioma && (
          <label className="block">
            <span className="block text-xs font-body font-semibold text-n-600 mb-1">{en ? 'Guide language' : 'Idioma do guia'}</span>
            <select value={idioma} onChange={(e) => setIdioma(e.target.value)}
              className={`w-full border border-n-200 rounded-xl px-3 py-2 text-sm font-body bg-white ${focoVisivel}`}>
              {!linguaUnicaPaga && <option value="">{en ? 'No preference' : 'Sem preferência'}</option>}
              {linguas.map((l) => {
                const s = suplemento(l);
                return <option key={l} value={l}>{nomeLingua(l, lang)}{s > 0 ? ` (+${formatarPreco(s)})` : ''}</option>;
              })}
            </select>
          </label>
        )}
      </Passo>

      <Passo id="reserva-data" numero={proximo()} titulo={en ? 'Choose date and time' : 'Escolha a data e a hora'}>
        <CalendarioReserva mes={mes} dias={dias} seleccionado={data} onEscolher={escolherData}
          onMudarMes={(n) => setMes((m) => somarMes(m, n))} podeRecuar={mes > mesInicial} lang={lang}
          falhou={falhaMes} onTentarDeNovo={() => setTentativaMes((t) => t + 1)}/>
        {horaRecusada && (
          <p role="alert" className="text-sm font-body text-red-700">
            {en
              ? `The ${horaRecusada} time is no longer available. Choose another time or another day.`
              : `A hora das ${horaRecusada} já não está disponível. Escolha outra hora ou outro dia.`}
          </p>
        )}
        {data && temHorariosNaUnidade && (
          <HorariosReserva horarios={horarios} carregando={aCarregarHorarios} seleccionado={hora}
            onEscolher={escolherHora} pax={pax} modo={modo} lang={lang}
            falhou={falhaHorarios} onTentarDeNovo={() => setTentativaHorarios((t) => t + 1)}/>
        )}
      </Passo>

      <PickupReserva recolha={recolha} numero={proximo()} pessoas={pax} data={data} hora={hora} lang={lang} formatarPreco={formatarPreco}/>

      <div data-testid="preco-reserva" aria-live="polite" className="bg-n-50 border border-n-100 rounded-xl p-4 space-y-2">
        {aCotar && !cotacao ? (
          <p className="text-xs font-body text-n-500">{en ? 'Calculating price…' : 'A calcular o preço…'}</p>
        ) : falhaCotacao ? (
          <FalhaComRepetir lang={lang} texto={en ? 'Could not calculate the price' : 'Não foi possível calcular o preço'}
            onTentar={() => setTentativaCotacao((t) => t + 1)}/>
        ) : erroBloqueia ? (
          <p role="alert" className="flex items-start gap-2 text-sm font-body text-red-700">
            <AlertCircle size={16} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0"/>
            {en ? erro.message_en : erro.message_pt}
          </p>
        ) : cotacao && semPreco ? (
          <>
            {linhas((l) => l.type === 'pickup')}
            <p className="font-body font-semibold text-sm text-n-700">{en ? 'Price agreed with the operator' : 'Preço a combinar com o operador'}</p>
          </>
        ) : cotacao ? (
          <>
            {linhas(() => true)}
            <p className="flex justify-between items-baseline gap-3 border-t border-n-200 pt-2">
              <span className="font-body font-semibold text-sm text-n-700">Total</span>
              <span className="flex flex-wrap items-baseline justify-end gap-x-2">
                {antes != null && <span className="sr-only">{en ? 'Before:' : 'Antes:'}</span>}
                {antes != null && <span className="font-body text-sm text-n-400 line-through">{valor(antes)}</span>}
                {antes != null && <span className="sr-only">{en ? 'Now:' : 'Agora:'}</span>}
                <span className="font-display font-extrabold text-xl text-brand-700">{valor(cotacao.total)}</span>
              </span>
            </p>
          </>
        ) : null}
        {voucherInvalido && (
          <p role="alert" className="text-xs font-body text-red-700">{en ? erro.message_en : erro.message_pt}</p>
        )}
        {erroCodigoComOferta && !semPreco && (
          <p role="alert" className="text-xs font-body text-red-700">{en ? erroCodigoComOferta.message_en : erroCodigoComOferta.message_pt}</p>
        )}
        {voucherIgnorado && !semPreco && (
          <p role="status" className="text-xs font-body text-n-600">
            {en ? 'A better offer already applies; the code was not used' : 'Já existe uma oferta melhor; o código não foi aplicado'}
          </p>
        )}
        {!semPreco && <form onSubmit={aplicarVoucher} className="flex gap-2 pt-1">
          <label className="sr-only" htmlFor={`voucher-${unit.id}`}>{en ? 'Discount code' : 'Código de desconto'}</label>
          <input id={`voucher-${unit.id}`} value={textoVoucher} onChange={(e) => setTextoVoucher(e.target.value)}
            placeholder={en ? 'Discount code' : 'Código de desconto'} maxLength={40}
            className={`min-w-0 flex-1 border border-n-200 rounded-lg px-3 py-2 text-sm font-body uppercase bg-white ${focoVisivel}`}/>
          <button type="submit" className={`shrink-0 border border-brand-700 text-brand-700 font-body font-semibold text-sm px-3 rounded-lg hover:bg-brand-50 transition-colors motion-reduce:transition-none ${focoVisivel}`}>
            {en ? 'Apply' : 'Aplicar'}
          </button>
        </form>}
      </div>

      <button type="button" onClick={reservar} disabled={!podeReservar}
        className="w-full bg-sand-500 text-n-900 font-body font-bold py-3.5 rounded-xl flex items-center justify-center gap-2 hover:bg-sand-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none text-base shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2">
        <Calendar size={18} strokeWidth={1.75} aria-hidden="true"/>
        {en ? 'Book' : 'Reservar'}
      </button>

      {extra}
    </div>
  );
}
