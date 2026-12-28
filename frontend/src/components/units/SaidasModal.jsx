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

export default function SaidasModal({ unit, onClose }) {
  const t = useT();
  const lang = useLingua();
  const tx = (chave, vars) => t(`units.departures.byDate.${chave}`, vars);

  const [de, setDe] = useState(hojeCaboVerde);
  const [tentativa, setTentativa] = useState(0);
  const [carga, setCarga] = useState('a_carregar'); // 'a_carregar' | 'pronta' | 'erro'
  const [linhas, setLinhas] = useState(null);
  /* Por saida: { aGravar, erro, avisos, lugaresIncertos }. Fica aqui e nao na linha, para nao se perder quando
     a saida sai do ecra ao mudar de semana. lugaresIncertos: um pedido de lugares falhou sem se saber se
     gravou; o seguinte segue mesmo com o numero que esta no ecra, para o servidor acabar o trabalho. */
  const [estados, setEstados] = useState({});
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
  const limpar = (chave) => setEstados((e) => ({ ...e, [chave]: { lugaresIncertos: e[chave]?.lugaresIncertos } }));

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

  /* Um pedido de cada vez por saida. Devolve true se gravou. */
  async function mudar(saida, campos) {
    const chave = chaveDe(saida);
    if (emCurso.current.has(chave)) return false;
    emCurso.current.add(chave);
    const antes = estados[chave]?.lugaresIncertos;
    anotar(chave, { aGravar: true, lugaresIncertos: antes });
    try {
      const { saida: nova, warnings } = await updateDeparture({
        unit_id: unit.id, date: saida.date, start_time: saida.start_time, ...campos,
      });
      trocar(nova);
      anotar(chave, { avisos: warnings });
      return true;
    } catch (err) {
      const estado = err.response?.status;
      /* Sem resposta, ou com um erro do servidor, a mudanca pode ter ficado gravada na mesma */
      const incerto = !estado || estado >= 500;
      /* 409: a saida mudou desde que foi lida (mais pessoas, ou cancelada) */
      const actual = incerto || estado === 409 ? await reler(saida) : null;
      const cheia = err.response?.data?.code === 'CAPACITY_BELOW_BOOKED' && actual && pessoasDe(actual) > campos.capacity;
      anotar(chave, {
        erro: cheia ? tx('belowBooked', { n: pessoasDe(actual) }) : mensagemErro(err, t, t('errors.generic')),
        lugaresIncertos: antes || (incerto && campos.capacity !== undefined),
      });
      return false;
    } finally {
      emCurso.current.delete(chave);
    }
  }

  const porDia = new Map();
  (linhas || []).forEach((s) => porDia.set(s.date, [...(porDia.get(s.date) || []), s]));
  const dataLonga = (dia) => formatarData(dia, { day: 'numeric', month: 'long', year: 'numeric' }, lang);

  return (
    <Modal open onClose={onClose} title={tx('title', { name: unit.name })}>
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
                  onMudar={(campos) => mudar(s, campos)} onLimpar={() => limpar(chaveDe(s))} />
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

function LinhaSaida({ saida, quando, estado, tx, onMudar, onLimpar }) {
  const t = useT();
  const notaId = useId();
  const caixa = useRef(null);
  const [aEditar, setAEditar] = useState(false);
  const [texto, setTexto] = useState(null); // null: por mexer, mostra os lugares actuais
  const [invalido, setInvalido] = useState(false);
  const [foco, setFoco] = useState(null);
  const { aGravar = false, erro, avisos = [], lugaresIncertos } = estado;
  const cancelada = saida.status === 'cancelled';
  const aberta = saida.status === 'open';
  const pessoas = pessoasDe(saida);
  const editor = aEditar && !cancelada;

  /* O botao usado fica desactivado, ou desaparece, e perde o foco: devolve-se, a menos que o operador ja
     esteja noutro sitio */
  useEffect(() => {
    if (!foco || (document.activeElement && document.activeElement !== document.body)) return;
    caixa.current?.querySelector(foco.alvo)?.focus();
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
    focar('[data-foco="lugares"]');
  }

  function desistir() {
    onLimpar();
    fecharEditor();
  }

  async function guardar(e) {
    e.preventDefault();
    if (aGravar) return;
    const lugares = lerInteiro(texto ?? String(saida.capacity), 1, MAX_INTEIRO);
    if (lugares === null) {
      setInvalido(true);
      caixa.current.querySelector('input').focus();
      return;
    }
    if (lugares === saida.capacity && !lugaresIncertos) {
      desistir();
      return;
    }
    if (await onMudar({ capacity: lugares })) fecharEditor();
    else focar('input');
  }

  async function mudarEstado() {
    await onMudar({ status: aberta ? 'closed' : 'open' });
    focar('[data-foco="estado"]');
  }

  return (
    <li ref={caixa} className="rounded-[14px] border border-mare-card bg-white p-3 space-y-2">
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
      {saida.private && <p className="text-xs font-body text-n-600">{tx('private')}</p>}

      {editor && (
        <form noValidate onSubmit={guardar} className="space-y-2">
          <Input label={tx('capacity')} aria-label={`${tx('capacity')}: ${quando}`} inputMode="numeric" maxLength={9} autoFocus
            className="min-h-11" readOnly={aGravar} value={texto ?? String(saida.capacity)}
            onChange={(e) => { setTexto(e.target.value); setInvalido(false); if (erro) onLimpar(); }}
            error={invalido ? tx('errCapacity') : erro} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" loading={aGravar} className={ALVO}>{t('common.save')}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={aGravar} className={ALVO}
              onClick={desistir}>{t('common.cancel')}</Button>
          </div>
        </form>
      )}
      {!editor && !cancelada && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" disabled={aGravar} className={ALVO} data-foco="lugares"
              aria-label={`${tx('change')}: ${quando}`} onClick={abrirEditor}>{tx('change')}</Button>
            <Button type="button" size="sm" variant="secondary" loading={aGravar} className={ALVO} data-foco="estado"
              aria-label={`${tx(aberta ? 'close' : 'reopen')}: ${quando}`} aria-describedby={aberta && pessoas > 0 ? notaId : undefined}
              onClick={mudarEstado}>{tx(aberta ? 'close' : 'reopen')}</Button>
          </div>
          {aberta && pessoas > 0 && <p id={notaId} className="text-xs font-body text-n-600">{tx('closeNote')}</p>}
        </>
      )}
      {erro && !editor && <p role="alert" className="text-xs font-body text-error">{erro}</p>}
      {avisos.length > 0 && <AvisosSaidas avisos={avisos} umaSaida />}
    </li>
  );
}
