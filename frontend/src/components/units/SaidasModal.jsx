import { useEffect, useId, useRef, useState } from 'react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Input from '../ui/Input';
import AvisosSaidas from './AvisosSaidas';
import { lerInteiro, MAX_INTEIRO } from './forms/SaidasPickupSeccao';
import { listDepartures, updateDeparture } from '../../services/departuresService';
import { useT } from '../../i18n';
import { formatarData, useLingua } from '../../utils/formatoLingua';
import { hojeCaboVerde } from '../../utils/hojeCaboVerde';
import { mensagemErro } from '../../utils/mensagemErro';
import { somarDias } from '../../pages/dashboard/mareLogic';

/* Saidas de uma actividade por data: 14 dias de cada vez, a partir de hoje em Cabo Verde. Em cada saida o
   operador muda os lugares, fecha ou reabre. */

const DIAS = 14;
const ALVO = 'min-h-11';
const VARIANTE = { open: 'confirmed', closed: 'default', cancelled: 'cancelled' };
const chaveDe = (s) => `${s.date} ${s.start_time}`;
const pessoasDe = (s) => s.booked + s.held;
const ficouComo = (s, campos) => (campos.capacity === undefined ? s.status === campos.status : s.capacity === campos.capacity);
/* Repetir um pedido so liga reservas, sem mudar mais nada, com a saida aberta, com gente e ainda como se pediu */
const porLigar = (s, campos) => s.status === 'open' && pessoasDe(s) > 0 && ficouComo(s, campos);

export default function SaidasModal({ unit, onClose }) {
  const t = useT();
  const lang = useLingua();
  const tx = (chave, vars) => t(`units.departures.byDate.${chave}`, vars);

  const [de, setDe] = useState(hojeCaboVerde);
  const [tentativa, setTentativa] = useState(0);
  const [carga, setCarga] = useState('a_carregar'); // 'a_carregar' | 'pronta' | 'erro'
  const [linhas, setLinhas] = useState(null);
  /* Por saida: { aGravar, aLer, erro, avisos, pendente }. Fica aqui e nao na linha, para nao se perder quando a
     saida sai do ecra ao mudar de semana. pendente: o que falta depois de um pedido sem resposta clara,
     { tipo: 'ligar', campos } (gravou, falta ligar reservas) ou { tipo: 'ler', campos, erro } (nao se sabe). */
  const [estados, setEstados] = useState({});
  const [quisFechar, setQuisFechar] = useState(false);
  const emCurso = useRef(new Set());
  /* Saidas mudadas desde que a leitura em curso foi pedida: ela pode trazer o que la estava antes */
  const mudadas = useRef(new Map());
  const intervalo = useRef(null);
  const ate = somarDias(de, DIAS - 1);

  useEffect(() => {
    let cancelado = false;
    mudadas.current = new Map();
    setCarga('a_carregar');
    listDepartures(unit.id, de, ate)
      .then((lista) => {
        if (cancelado) return;
        setLinhas(lista.map((s) => mudadas.current.get(chaveDe(s)) || s));
        setCarga('pronta');
      })
      .catch(() => {
        if (cancelado) return;
        setLinhas(null);
        setCarga('erro');
      });
    return () => { cancelado = true; };
  }, [unit.id, de, ate, tentativa]);

  /* O foco entra na janela e volta ao botao que a abriu */
  useEffect(() => {
    const antes = document.activeElement;
    intervalo.current?.focus();
    return () => antes?.focus?.();
  }, []);

  function recuar() {
    const hoje = hojeCaboVerde();
    const novo = somarDias(de, -7);
    if (novo <= hoje) intervalo.current?.focus(); // o botao vai ficar desactivado e perdia o foco
    setDe(novo < hoje ? hoje : novo);
  }

  function repetir() {
    intervalo.current?.focus();
    setTentativa((n) => n + 1);
  }

  const anotar = (chave, estado) => setEstados((e) => ({ ...e, [chave]: estado }));
  const limpar = (chave) => setEstados((e) => ({ ...e, [chave]: { pendente: e[chave]?.pendente } }));

  function trocar(nova) {
    mudadas.current.set(chaveDe(nova), nova);
    setLinhas((ls) => ls && ls.map((s) => (chaveDe(s) === chaveDe(nova) ? nova : s)));
  }

  /* A saida como esta agora no servidor, ou null se nao se conseguir ler */
  async function reler({ date, start_time: hora }) {
    try {
      const nova = (await listDepartures(unit.id, date, date)).find((s) => s.start_time === hora);
      if (nova) trocar(nova);
      return nova || null;
    } catch {
      return null;
    }
  }

  /* O que mostrar depois de um pedido que falhou sem se saber se o servidor gravou, comparando a saida lida
     outra vez com o que se pediu. Devolve { como, estado }; como: o que mudar() devolve. antes: as reservas que
     ja estavam por ligar, e continuam se nada mudou. */
  function avaliar(actual, { campos, erro, antes }) {
    if (!actual) return { como: 'por_saber', estado: { pendente: { tipo: 'ler', campos, erro, antes } } };
    if (actual.status === 'cancelled') return { como: 'recusada', estado: { erro: tx('cancelledMeanwhile') } };
    if (!ficouComo(actual, campos)) return { como: 'recusada', estado: { erro, pendente: actual.status === 'open' ? antes : undefined } };
    /* O servidor so liga as reservas depois de gravar, e so com a saida aberta: repetir o pedido acaba isso */
    return { como: 'confirmada', estado: porLigar(actual, campos) ? { pendente: { tipo: 'ligar', campos } } : {} };
  }

  /* Um pedido de cada vez por saida. Devolve 'gravada', 'confirmada' (gravou, mas so se soube ao ler outra
     vez), 'recusada', 'por_saber', ou null se ja havia um pedido. */
  async function mudar(saida, campos) {
    const chave = chaveDe(saida);
    if (emCurso.current.has(chave)) return null;
    emCurso.current.add(chave);
    const antes = estados[chave]?.pendente;
    anotar(chave, { aGravar: true, pendente: antes?.campos === campos ? antes : undefined });
    try {
      const { saida: nova, warnings } = await updateDeparture({
        unit_id: unit.id, date: saida.date, start_time: saida.start_time, ...campos,
      });
      trocar(nova);
      anotar(chave, { avisos: warnings });
      return 'gravada';
    } catch (err) {
      const codigo = err.response?.status;
      const erro = mensagemErro(err, t, t('errors.generic'));
      if (!codigo || codigo >= 500) {
        const { como, estado } = avaliar(await reler(saida), { campos, erro, antes });
        anotar(chave, estado);
        return como;
      }
      /* 409: a saida mudou desde que foi lida (mais pessoas, ou cancelada) */
      const actual = codigo === 409 ? await reler(saida) : null;
      const cheia = err.response.data?.code === 'CAPACITY_BELOW_BOOKED' && actual && pessoasDe(actual) > campos.capacity;
      const cancelada = actual?.status === 'cancelled';
      anotar(chave, {
        erro: cancelada ? tx('cancelledMeanwhile') : cheia ? tx('belowBooked', { n: pessoasDe(actual) }) : erro,
        pendente: !actual || actual.status === 'open' ? antes : undefined,
      });
      return 'recusada';
    } finally {
      emCurso.current.delete(chave);
      if (!emCurso.current.size) setQuisFechar(false);
    }
  }

  /* Ler outra vez uma saida de que nao se sabe se a mudanca ficou gravada */
  async function confirmar(saida) {
    const chave = chaveDe(saida);
    if (emCurso.current.has(chave)) return null;
    emCurso.current.add(chave);
    const { pendente } = estados[chave];
    anotar(chave, { aLer: true, pendente });
    const { como, estado } = avaliar(await reler(saida), pendente);
    anotar(chave, estado);
    emCurso.current.delete(chave);
    return como;
  }

  /* Repete o pedido que gravou sem ligar as reservas. Le primeiro a saida: se entretanto alguem a mudou, repetir
     desfazia essa mudanca, por isso nao envia e a linha fica como esta agora. */
  async function ligar(saida) {
    const chave = chaveDe(saida);
    if (emCurso.current.has(chave)) return null;
    emCurso.current.add(chave);
    const { pendente } = estados[chave];
    anotar(chave, { aGravar: true, pendente });
    const actual = await reler(saida);
    emCurso.current.delete(chave);
    if (actual && porLigar(actual, pendente.campos)) return mudar(actual, pendente.campos);
    if (!emCurso.current.size) setQuisFechar(false);
    if (!actual) anotar(chave, { erro: tx('linkReadError'), pendente });
    else anotar(chave, actual.status === 'cancelled' ? { erro: tx('cancelledMeanwhile') } : {});
    return 'recusada';
  }

  /* Fechar a meio de uma gravacao perdia o resultado, e a saida podia ser enviada outra vez */
  const aGuardar = Object.values(estados).some((e) => e.aGravar);
  const fechar = () => (aGuardar ? setQuisFechar(true) : onClose());

  const porDia = new Map();
  (linhas || []).forEach((s) => porDia.set(s.date, [...(porDia.get(s.date) || []), s]));
  const dataLonga = (dia) => formatarData(dia, { day: 'numeric', month: 'long', year: 'numeric' }, lang);

  return (
    <Modal open onClose={fechar} title={tx('title', { name: unit.name })}
      footer={aGuardar && quisFechar && <p role="alert" className="w-full text-sm font-body text-n-800">{tx('saving')}</p>}>
      <div className="space-y-4">
        <div className="space-y-2">
          <p ref={intervalo} tabIndex={-1} aria-live="polite" className="text-sm font-body font-semibold text-n-800 focus:outline-none">
            {tx('range', { from: dataLonga(de), to: dataLonga(ate) })}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" size="sm" variant="secondary" className={ALVO} disabled={de <= hojeCaboVerde()} onClick={recuar}>{tx('prev')}</Button>
            <Button type="button" size="sm" variant="secondary" className={ALVO} onClick={() => setDe(somarDias(de, 7))}>{tx('next')}</Button>
          </div>
          {/* Sempre presente e com altura propria, para a lista nao saltar */}
          <p role="status" className="min-h-4 text-xs font-body text-n-500">{carga === 'a_carregar' && t('common.loading')}</p>
        </div>

        {carga === 'erro' && (
          <div className="space-y-2">
            <p role="alert" className="text-sm font-body text-error">{tx('loadError')}</p>
            <Button type="button" size="sm" variant="secondary" className={ALVO} onClick={repetir}>{t('units.retry')}</Button>
          </div>
        )}
        {carga === 'pronta' && linhas.length === 0 && <p className="text-sm font-body text-n-600">{tx('empty')}</p>}

        {[...porDia].map(([dia, saidas]) => {
          const nome = formatarData(dia, { weekday: 'long', day: 'numeric', month: 'long' }, lang);
          return (
            <Dia key={dia} nome={nome} bloqueado={saidas.some((s) => s.blocked)} tx={tx}>
              {saidas.map((s) => (
                <LinhaSaida key={s.start_time} saida={s} quando={`${nome}, ${s.start_time}`} estado={estados[chaveDe(s)] || {}} tx={tx}
                  onMudar={(campos) => mudar(s, campos)} onConfirmar={() => confirmar(s)} onLigar={() => ligar(s)} onLimpar={() => limpar(chaveDe(s))} />
              ))}
            </Dia>
          );
        })}
      </div>
    </Modal>
  );
}

function Dia({ nome, bloqueado, tx, children }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="font-display text-sm font-semibold text-ocean-900 first-letter:uppercase">{nome}</h3>
      {bloqueado && <p className="text-xs font-body text-n-700">{tx('blocked')}</p>}
      <ul className="space-y-2">{children}</ul>
    </section>
  );
}

function LinhaSaida({ saida, quando, estado, tx, onMudar, onConfirmar, onLigar, onLimpar }) {
  const t = useT();
  const id = useId();
  const caixa = useRef(null);
  const [aEditar, setAEditar] = useState(false);
  const [texto, setTexto] = useState(null); // null: por mexer, mostra os lugares actuais
  const [invalido, setInvalido] = useState(false);
  const [foco, setFoco] = useState(null);
  const { erro, avisos = [] } = estado;
  /* A linha pode ter mudado noutra leitura desde o pedido: ja nao ha nada a ligar */
  const pendente = estado.pendente?.tipo === 'ligar' && !porLigar(saida, estado.pendente.campos) ? undefined : estado.pendente;
  const ocupada = !!(estado.aGravar || estado.aLer);
  const porSaber = pendente?.tipo === 'ler';
  const cancelada = saida.status === 'cancelled';
  const aberta = saida.status === 'open';
  const pessoas = pessoasDe(saida);
  /* O que acontece ao fechar, a quem ja tem reserva e a quem espera pela GetYourGuide */
  const notas = [];
  if (aberta && saida.booked) notas.push('closeNote');
  if (aberta && saida.held) notas.push(saida.held === 1 ? 'closeHeldOne' : 'closeHeld');
  const editor = aEditar && !cancelada && !porSaber;

  /* O botao usado fica desactivado, desaparece ou passa a fazer o contrario: o foco vai para o alvo ou, se ele
     nao existir, para a linha. Nao se tira a quem ja esteja noutro sitio. */
  useEffect(() => {
    const actual = document.activeElement;
    if (!foco || (actual && actual !== document.body && !caixa.current.contains(actual))) return;
    (caixa.current.querySelector(`[data-foco="${foco.alvo}"]`) || caixa.current).focus();
  }, [foco]);
  const focar = (alvo) => setFoco({ alvo });

  function abrirEditor() {
    onLimpar();
    setTexto(null);
    setInvalido(false);
    setAEditar(true);
  }
  function fecharEditor() {
    setAEditar(false);
    focar('lugares');
  }

  function desistir() {
    onLimpar();
    fecharEditor();
  }

  async function guardar(e) {
    e.preventDefault();
    if (ocupada) return;
    const lugares = lerInteiro(texto ?? String(saida.capacity), 1, MAX_INTEIRO);
    if (lugares === null) {
      setInvalido(true);
      focar('campo');
      return;
    }
    if (lugares === saida.capacity) {
      desistir();
      return;
    }
    acabar(await onMudar({ capacity: lugares }), 'lugares', 'campo');
  }

  async function mudarEstado() {
    acabar(await onMudar({ status: aberta ? 'closed' : 'open' }), 'estado', 'estado');
  }

  async function resolver() {
    if (!porSaber) acabar(await onLigar(), 'linha', 'pendente');
    else acabar(await onConfirmar(), 'linha', pendente.campos.capacity === undefined ? 'estado' : 'campo');
  }

  /* gravada, recusada: para onde vai o foco nesses casos. Quando so se soube depois, ou ainda nao se sabe, vai
     para o botao do que falta e nunca para o que desfaz o pedido. */
  function acabar(como, gravada, recusada) {
    if (!como) return;
    if (como === 'gravada' || como === 'confirmada') setAEditar(false);
    focar({ gravada, recusada }[como] || 'pendente');
  }

  return (
    <li ref={caixa} tabIndex={-1} className="rounded-[14px] border border-mare-card bg-white p-3 space-y-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-sand-500">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-sm font-semibold text-ocean-900 tabular-nums">{saida.start_time}</span>
        <span className="text-sm font-body text-n-800 tabular-nums">
          {saida.capacity === 1 ? tx('placesOne', { n: pessoas }) : tx('places', { n: pessoas, total: saida.capacity })}
        </span>
        <Badge variant={VARIANTE[saida.status]} className="ml-auto">{tx(`status.${saida.status}`)}</Badge>
      </div>
      {saida.held > 0 && (
        <p className="text-xs font-body text-n-600">{saida.held === 1 ? tx('heldOne') : tx('held', { n: saida.held })}</p>
      )}
      {saida.private && <p className="text-xs font-body text-n-600">{tx(saida.booked === 0 ? 'privateHeld' : 'private')}</p>}

      {editor && (
        <form noValidate onSubmit={guardar} className="space-y-2">
          <Input label={tx('capacity')} aria-label={`${tx('capacity')}: ${quando}`} inputMode="numeric" maxLength={9} autoFocus
            className="min-h-11" data-foco="campo" readOnly={ocupada} value={texto ?? String(saida.capacity)}
            onChange={(e) => { setTexto(e.target.value); setInvalido(false); if (erro) onLimpar(); }}
            error={(invalido || erro) && <span role="alert">{invalido ? tx('errCapacity') : erro}</span>} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" loading={ocupada} className={ALVO}>{t('common.save')}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={ocupada} className={ALVO}
              onClick={desistir}>{t('common.cancel')}</Button>
          </div>
        </form>
      )}
      {!editor && !cancelada && !porSaber && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" disabled={ocupada} className={ALVO} data-foco="lugares"
              aria-label={`${tx('change')}: ${quando}`} onClick={abrirEditor}>{tx('change')}</Button>
            <Button type="button" size="sm" variant="secondary" disabled={ocupada} loading={ocupada && !pendente} className={ALVO} data-foco="estado"
              aria-label={`${tx(aberta ? 'close' : 'reopen')}: ${quando}`} aria-describedby={notas.length ? notas.map((n) => id + n).join(' ') : undefined}
              onClick={mudarEstado}>{tx(aberta ? 'close' : 'reopen')}</Button>
          </div>
          {notas.map((n) => <p key={n} id={id + n} className="text-xs font-body text-n-600">{tx(n, { n: saida.held })}</p>)}
        </>
      )}
      {pendente && (
        <div className="space-y-2">
          {/* A chave muda quando o pedido acaba: se voltar a falhar, a mensagem e anunciada outra vez */}
          <p key={String(ocupada)} role={ocupada ? undefined : 'alert'} className="text-xs font-body text-n-800">
            {tx(porSaber ? 'unknown' : pendente.campos.capacity === undefined ? 'openUnlinked' : 'placesUnlinked')}
          </p>
          <Button type="button" size="sm" variant="secondary" loading={ocupada} className={ALVO} data-foco="pendente"
            aria-label={`${tx(porSaber ? 'readAgain' : 'link')}: ${quando}`} onClick={resolver}>{tx(porSaber ? 'readAgain' : 'link')}</Button>
        </div>
      )}
      {erro && !editor && <p role="alert" className="text-xs font-body text-error">{erro}</p>}
      {avisos.length > 0 && <AvisosSaidas avisos={avisos} umaSaida />}
    </li>
  );
}
