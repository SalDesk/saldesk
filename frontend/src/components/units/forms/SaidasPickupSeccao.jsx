import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import Input, { Select } from '../../ui/Input';
import Button from '../../ui/Button';
import Toggle from '../../ui/Toggle';
import { SectionLabel, CAIXA_SECAO, AddRowButton } from './editors';
import { useT } from '../../../i18n';
import { mensagemErro } from '../../../utils/mensagemErro';
import { opcoesValidas } from '../../../utils/opcoesActividade';
import {
  listPickupPoints, createPickupPoint, updatePickupPoint, deletePickupPoint, getUnitPickups,
} from '../../../services/pickupsService';

/* Saidas (actividade + data + hora) e locais de recolha de uma actividade ja criada.
   useSaidasPickup guarda o estado, valida e diz ao TourForm o que enviar; a seccao so desenha.
   As regras espelham o servidor (helpers/saidasActividade.js e pickupPointsController.js). */

const MAX_MINUTOS = 720;
export const MAX_INTEIRO = 2147483647;
const LOCAL_VAZIO = { name_pt: '', name_en: '', address: '' };

/* ---------- regras ---------- */

/* horarios: os que vao ser gravados. Pelo menos um, e todos com hora e um numero inteiro de lugares. */
function horariosServem(horarios) {
  if (!horarios.length) return false;
  return horarios.every((h) => /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(h.time)
    && Number.isInteger(h.capacity) && h.capacity >= 1 && h.capacity <= MAX_INTEIRO);
}

/* Numero inteiro entre min e max escrito em texto; senao null */
export function lerInteiro(texto, min, max) {
  const t = texto.trim();
  return /^\d+$/.test(t) && Number(t) >= min && Number(t) <= max ? Number(t) : null;
}

/* Em branco vale 0 (recolha gratuita); aceita virgula ou ponto; null quando o servidor recusaria */
function lerPreco(texto) {
  const t = texto.trim();
  if (!t) return 0;
  return /^\d{1,8}([.,]\d{1,2})?$/.test(t) ? Number(t.replace(',', '.')) : null;
}

const lerMinutos = (texto) => lerInteiro(texto, 0, MAX_MINUTOS);
const lerQuota = (texto) => lerInteiro(texto, 1, MAX_INTEIRO);

/* Chaves i18n dos erros de uma linha. A quota so conta quando o campo esta a vista. */
function errosDaLinha(l, modo) {
  const erros = {};
  if (lerPreco(l.price) === null) erros.price = 'errPrice';
  if (lerMinutos(l.minutes) === null) erros.minutes = 'errMinutes';
  if (modo === 'quota' && l.quota.trim() && lerQuota(l.quota) === null) erros.quota = 'errQuota';
  return erros;
}

const paraFormulario = (p) => ({
  id: p.pickup_point_id,
  nome: p.name_pt,
  morada: p.address || '',
  visivel: p.active && p.point_active,
  active: p.active,
  minutes: String(p.minutes_before),
  price: String(p.price),
  quota: p.quota == null ? '' : String(p.quota),
});

/* active segue como veio: sem ele o servidor voltava a ligar o local. A ordem e a da lista. */
const paraPedido = (lista) => lista.map((l) => ({
  pickup_point_id: l.id,
  minutes_before: lerMinutos(l.minutes),
  price: lerPreco(l.price),
  quota: lerQuota(l.quota),
  active: l.active,
}));

/* O que o servidor cobra pela recolha (basePickup + precoActividade): por viatura nas reservas privadas e
   nas opcoes por grupo ou por veiculo, por pessoa nas outras. Com opcoes, so elas contam. A modalidade
   (tour_type) e so informativa: nao entra na conta. */
export function baseDaRecolha(form) {
  const opcoes = opcoesValidas({ options: form.options });
  if (opcoes.length > 0) {
    const pessoa = opcoes.some((o) => o.type === 'per_person');
    const viatura = opcoes.some((o) => o.type !== 'per_person');
    return pessoa && viatura ? 'both' : viatura ? 'vehicle' : 'person';
  }
  const privado = Number(form.price_private) > 0
    || form.price_tiers.some((e) => e.pax_min !== '' && e.pax_max !== '' && e.price !== '');
  if (!privado) return 'person';
  return Number(form.base_price) > 0 ? 'both' : 'vehicle';
}

/* Os campos de um local prontos a enviar */
const dadosDoLocal = (campos) => ({
  name_pt: campos.name_pt.trim(), name_en: campos.name_en.trim() || null, address: campos.address.trim() || null,
});

const PRECO_CHAVE = { person: 'pricePerson', vehicle: 'priceVehicle', both: 'priceBoth' };

/* ---------- estado ---------- */

export function useSaidasPickup(unit, horarios) {
  const t = useT();
  const unitId = unit?.id;
  const [ligadas, setLigadas] = useState(unit?.uses_departures === true);
  const [modo, setModo] = useState(unit?.pickup_mode || 'shared');
  const [aberta, setAberta] = useState(false);
  const [avancadas, setAvancadas] = useState(unit?.pickup_mode === 'quota');
  const [mostrarErros, setMostrarErros] = useState(false);

  /* Le-se quando a seccao abre pela primeira vez. lista null: por carregar ou falhou, e nunca se grava. */
  const [pedir, setPedir] = useState(false);
  const [erroCarga, setErroCarga] = useState(false);
  const [pontos, setPontos] = useState([]);
  const [lista, setLista] = useState(null);
  const [original, setOriginal] = useState('');

  const [adicionar, setAdicionar] = useState(''); // '' | 'escolher' | 'novo'
  const [escolhido, setEscolhido] = useState('');
  const [novo, setNovo] = useState(LOCAL_VAZIO);
  const [erroNovo, setErroNovo] = useState('');
  const [faltaNome, setFaltaNome] = useState(false);
  const [aCriar, setACriar] = useState(false);
  const [ultimo, setUltimo] = useState(null); // o local acabado de adicionar recebe o foco no preco

  /* O local que esta a ser mudado ou apagado: { id, apagar, campos, erro, faltaNome, aEnviar } ou null */
  const [mexer, setMexer] = useState(null);

  useEffect(() => {
    if (!unitId || !pedir) return undefined;
    let cancelado = false;
    Promise.all([getUnitPickups(unitId), listPickupPoints()])
      .then(([daActividade, todos]) => {
        if (cancelado) return;
        const linhas = daActividade.map(paraFormulario);
        setPontos(todos);
        setLista(linhas);
        setOriginal(JSON.stringify(paraPedido(linhas)));
      })
      .catch(() => { if (!cancelado) { setErroCarga(true); setPedir(false); } });
    return () => { cancelado = true; };
  }, [unitId, pedir]);

  function carregar() {
    setErroCarga(false);
    setPedir(true);
  }

  function alternar() {
    if (!aberta && !lista && !erroCarga) carregar();
    setUltimo(null);
    setAberta(!aberta);
  }

  /* O local como esta na conta; o que veio com a actividade se ele faltar na lista da conta */
  function pontoDe(id) {
    const l = (lista || []).find((x) => x.id === id);
    return pontos.find((p) => p.id === id) || { name_pt: l.nome, name_en: null, address: l.morada };
  }

  const erros = (lista || []).map((l) => errosDaLinha(l, modo));
  const erroHorarios = ligadas && !horariosServem(horarios);
  /* Um local escolhido ou escrito e ainda fora da lista perdia-se ao guardar */
  const porAdicionar = (adicionar === 'escolher' && !!escolhido)
    || (adicionar === 'novo' && Object.values(novo).some((v) => v.trim()));
  /* Uma mudanca escrita num local e por guardar tambem */
  const porMudar = !!mexer && !mexer.apagar
    && Object.entries(dadosDoLocal(mexer.campos)).some(([campo, valor]) => valor !== (pontoDe(mexer.id)[campo] || null));
  const temErros = !!unitId && (erroHorarios || porAdicionar || porMudar || erros.some((e) => Object.keys(e).length > 0));

  /* true quando se pode guardar; senao abre o que tem erros */
  function validar() {
    if (!temErros) return true;
    setMostrarErros(true);
    setAberta(true);
    if (!lista && !erroCarga) carregar();
    if (erros.some((e) => e.minutes || e.quota)) setAvancadas(true);
    return false;
  }

  /* O que ja seguiu num pedido desta ficha. Um pedido que falhou pode ter gravado na mesma, por isso o que
     la foi segue outra vez, ate uma gravacao acabar bem (e ai a ficha fecha), mesmo que o operador volte ao
     valor de antes. */
  const enviado = useRef({ ligadas: false, modo: false, lista: false });

  /* So o que mudou: { unidade: campos a juntar ao corpo da unidade, recolhas: lista a gravar ou undefined } */
  function paraGravar() {
    if (!unitId) return { unidade: {} };
    const enviar = enviado.current;
    const pedido = lista && paraPedido(lista);
    enviar.ligadas ||= ligadas !== (unit.uses_departures === true);
    enviar.modo ||= modo !== (unit.pickup_mode || 'shared');
    enviar.lista ||= !!pedido && JSON.stringify(pedido) !== original;
    return {
      unidade: { ...(enviar.ligadas && { uses_departures: ligadas }), ...(enviar.modo && { pickup_mode: modo }) },
      recolhas: enviar.lista ? pedido : undefined,
    };
  }

  function fecharAdicionar() {
    setAdicionar('');
    setEscolhido('');
    setNovo(LOCAL_VAZIO);
    setErroNovo('');
    setFaltaNome(false);
  }

  function juntar(ponto) {
    setLista((l) => [...l, paraFormulario({
      pickup_point_id: ponto.id, name_pt: ponto.name_pt, address: ponto.address, point_active: ponto.active,
      active: true, minutes_before: 0, price: '', quota: null,
    })]);
    setUltimo(ponto.id);
    fecharAdicionar();
  }

  async function criarLocal() {
    if (aCriar) return;
    setErroNovo('');
    setFaltaNome(!novo.name_pt.trim());
    if (!novo.name_pt.trim()) return;
    setACriar(true);
    try {
      const ponto = await createPickupPoint(dadosDoLocal(novo));
      setPontos((p) => [...p, ponto]);
      juntar(ponto);
    } catch (err) {
      setErroNovo(mensagemErro(err, t, t('units.departures.createError')));
    } finally {
      setACriar(false);
    }
  }

  /* Mudar e apagar um local vale para a conta toda e fica logo gravado, sem esperar pela actividade.
     Devolvem true quando ficou feito. */
  function abrirMudar(id) {
    const { name_pt, name_en, address } = pontoDe(id);
    setMexer({ id, campos: { name_pt, name_en: name_en || '', address: address || '' } });
  }

  async function mudarLocal() {
    const { id, campos, aEnviar } = mexer;
    if (aEnviar) return false;
    if (!campos.name_pt.trim()) {
      setMexer({ id, campos, faltaNome: true });
      return false;
    }
    setMexer({ id, campos, aEnviar: true });
    try {
      const ponto = await updatePickupPoint(id, dadosDoLocal(campos));
      setPontos((ps) => ps.map((p) => (p.id === id ? { ...p, ...ponto } : p)));
      setLista((ls) => ls.map((l) => (l.id === id ? { ...l, nome: ponto.name_pt, morada: ponto.address || '' } : l)));
      setMexer(null);
      return true;
    } catch (err) {
      setMexer({ id, campos, erro: mensagemErro(err, t, t('units.departures.editError')) });
      return false;
    }
  }

  async function apagarLocal() {
    const { id, aEnviar } = mexer;
    if (aEnviar) return false;
    setMexer({ id, apagar: true, aEnviar: true });
    try {
      await deletePickupPoint(id);
    } catch (err) {
      /* 404: ja nao existe, que e o que se pediu */
      if (err.response?.status !== 404) {
        setMexer({ id, apagar: true, erro: mensagemErro(err, t, t('units.departures.deleteError')) });
        return false;
      }
    }
    setPontos((ps) => ps.filter((p) => p.id !== id));
    setLista((ls) => ls.filter((l) => l.id !== id));
    setMexer(null);
    return true;
  }

  return {
    mexer, setMexer, porMudar, pontoDe, abrirMudar, mudarLocal, apagarLocal,
    unitId, ligadas, setLigadas, modo, setModo, aberta, alternar, avancadas, setAvancadas,
    podeLigar: horariosServem(horarios), erroHorarios, erroCarga, carregar, lista, setLista, erros,
    disponiveis: pontos.filter((p) => p.active && !(lista || []).some((l) => l.id === p.id)),
    adicionar, setAdicionar, escolhido, setEscolhido, novo, setNovo, erroNovo, faltaNome, aCriar, ultimo,
    porAdicionar, juntar, criarLocal, fecharAdicionar,
    mostrarErros, temErros, validar, paraGravar,
  };
}

/* ---------- ecra ---------- */

const CAIXA_LINHA = 'rounded-[14px] border border-mare-card bg-white p-3 space-y-2';
const ALVO = 'min-h-11 md:min-h-0';
/* Enter num campo da seccao nao envia o formulario da actividade */
const semEnviar = (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); };
const FOCO = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500 rounded-sm';

function Seta({ aberta }) {
  return <ChevronDown size={16} strokeWidth={1.75} className={`shrink-0 text-n-500 transition-transform ${aberta ? 'rotate-180' : ''}`} />;
}

export default function SaidasPickupSeccao({ saidas, form }) {
  const t = useT();
  const id = useId();
  const tx = (chave, vars) => t(`units.departures.${chave}`, vars);

  if (!saidas.unitId) {
    return (
      <div className={CAIXA_SECAO}>
        <SectionLabel>{tx('title')}</SectionLabel>
        <p className="text-xs text-n-500">{tx('needsSave')}</p>
      </div>
    );
  }

  const { ligadas, aberta, podeLigar } = saidas;
  const bloqueado = !ligadas && !podeLigar;
  /* O Toggle so liga a dica ao interruptor (aria-describedby): o erro vai dentro dela */
  const dica = (
    <>
      {tx('toggleHint')}
      {bloqueado && ` ${tx('needSlots')}`}
      {saidas.erroHorarios && <span role="alert" className="block text-error"> {tx('errSlots')}</span>}
    </>
  );
  return (
    <div className={CAIXA_SECAO} onKeyDown={semEnviar}>
      <button type="button" onClick={saidas.alternar} aria-expanded={aberta} aria-controls={id}
        className={`w-full min-h-11 flex items-center justify-between gap-3 text-left ${FOCO}`}>
        <span className="font-display text-sm font-semibold text-ocean-900">{tx('title')}</span>
        <span className="flex items-center gap-2 text-xs font-body text-n-600">
          {!aberta && <span>{tx(ligadas ? 'on' : 'off')}</span>}
          <Seta aberta={aberta} />
        </span>
      </button>
      <div id={id} hidden={!aberta} className="mt-2 space-y-4">
        {aberta && (
          <>
            {/* O Toggle nao tem disabled: o fieldset desliga o botao que esta la dentro */}
            <fieldset disabled={bloqueado} className="min-w-0 disabled:[&_button]:opacity-50">
              <Toggle checked={ligadas} label={tx('toggle')} hint={dica}
                onChange={(v) => { if (!v || podeLigar) saidas.setLigadas(v); }} />
            </fieldset>
            <Locais saidas={saidas} base={baseDaRecolha(form)} semEncontro={!form.meeting_point} tx={tx} />
            <Avancadas saidas={saidas} tx={tx} />
          </>
        )}
      </div>
    </div>
  );
}

function Locais({ saidas, base, semEncontro, tx }) {
  const t = useT();
  const { lista, setLista, erros, mostrarErros } = saidas;
  const rotuloPreco = tx(PRECO_CHAVE[base]);
  const mudarPreco = (id, price) => setLista((ls) => ls.map((l) => (l.id === id ? { ...l, price } : l)));

  /* Retirar uma linha ou cancelar faz desaparecer o botao que tinha o foco: passa para "Adicionar local"
     (ou para o primeiro campo, se a escolha do local estiver aberta) */
  const zonaAdicionar = useRef(null);
  const [pedidosDeFoco, setPedidosDeFoco] = useState(0);
  const focarAdicionar = () => setPedidosDeFoco((n) => n + 1);
  useEffect(() => {
    if (pedidosDeFoco) zonaAdicionar.current?.querySelector('button, input, select')?.focus();
  }, [pedidosDeFoco]);
  function retirar(id) {
    if (saidas.mexer?.id === id) {
      if (saidas.mexer.aEnviar) return; // o resultado do pedido precisa da linha
      saidas.setMexer(null);
    }
    setLista((ls) => ls.filter((x) => x.id !== id));
    focarAdicionar();
  }
  return (
    <div className="space-y-2">
      <p className="font-display text-sm font-semibold text-n-800">{tx('pickupsTitle')}</p>
      <p className="text-xs font-body text-n-500">{tx('pickupsHint')}</p>
      {/* Regra do servidor: sem ponto de encontro, e com locais activos, a escolha e obrigatoria */}
      {semEncontro && (lista || []).some((l) => l.visivel) && <p className="text-xs font-body font-semibold text-n-800">{tx('choiceRequired')}</p>}
      {!lista && !saidas.erroCarga && <p role="status" className="text-xs font-body text-n-500">{t('common.loading')}</p>}
      {saidas.erroCarga && (
        <div className="space-y-2">
          <p role="alert" className="text-xs font-body text-error">{tx('loadError')}</p>
          <Button type="button" size="sm" variant="secondary" onClick={saidas.carregar} className={ALVO}>{t('units.retry')}</Button>
        </div>
      )}
      {lista && lista.length === 0 && <p className="text-xs font-body text-n-600">{tx('empty')}</p>}
      {lista && lista.length > 0 && (
        <p className="text-xs font-body text-n-500">
          {base === 'both' && `${tx('hintBoth')} `}
          {base !== 'person' && `${tx('hintVehicle')} `}
          {tx('hintFree')}
        </p>
      )}
      {(lista || []).map((l, i) => (
        <div key={l.id} className={CAIXA_LINHA}>
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0 break-words">
              <p className="text-sm font-body font-semibold text-n-800">{l.nome}</p>
              {l.morada && <p className="text-xs font-body text-n-500">{l.morada}</p>}
              {!l.visivel && <p className="text-xs font-body font-semibold text-n-800">{tx('inactive')}</p>}
            </div>
            {/* Com texto, e nao com o caixote do lixo: ao lado ha "Apagar da conta", que apaga mesmo o local */}
            <Button type="button" size="sm" variant="ghost" className={`shrink-0 ${ALVO}`}
              aria-label={tx('remove', { name: l.nome })} onClick={() => retirar(l.id)}>{tx('removeShort')}</Button>
          </div>
          <Input label={rotuloPreco} aria-label={`${rotuloPreco}: ${l.nome}`} inputMode="decimal" placeholder="0.00"
            autoFocus={saidas.ultimo === l.id} value={l.price} onChange={(e) => mudarPreco(l.id, e.target.value)}
            error={mostrarErros && erros[i].price ? tx(erros[i].price) : undefined} />
          <MexerNoLocal saidas={saidas} linha={l} tx={tx} aoApagar={focarAdicionar} />
        </div>
      ))}
      <div ref={zonaAdicionar}>
        {lista && <AdicionarLocal saidas={saidas} tx={tx} aoCancelar={focarAdicionar} />}
      </div>
    </div>
  );
}

/* Mudar os dados do local, ou apaga-lo, na conta do operador */
function MexerNoLocal({ saidas, linha, tx, aoApagar }) {
  const t = useT();
  const id = useId();
  const { mexer, setMexer } = saidas;
  const aberto = mexer?.id === linha.id ? mexer : null;
  /* Ao fechar, o foco volta ao botao que abriu */
  const botoes = useRef(null);
  const [foco, setFoco] = useState(null);
  useEffect(() => {
    if (foco) botoes.current?.querySelector(`[data-foco="${foco.alvo}"]`)?.focus();
  }, [foco]);

  if (!aberto) {
    return (
      <div ref={botoes} className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="ghost" className={ALVO} data-foco="mudar" disabled={!!mexer}
          aria-label={`${tx('edit')}: ${linha.nome}`} onClick={() => saidas.abrirMudar(linha.id)}>{tx('edit')}</Button>
        <Button type="button" size="sm" variant="ghost" className={ALVO} data-foco="apagar" disabled={!!mexer}
          aria-label={`${tx('delete')}: ${linha.nome}`} onClick={() => setMexer({ id: linha.id, apagar: true })}>{tx('delete')}</Button>
      </div>
    );
  }

  const { campos, erro, aEnviar, apagar } = aberto;
  const fechar = () => { setMexer(null); setFoco({ alvo: apagar ? 'apagar' : 'mudar' }); };
  const cancelar = (
    <Button type="button" size="sm" variant="ghost" autoFocus={apagar} disabled={aEnviar} className={ALVO} onClick={fechar}>{t('common.cancel')}</Button>
  );
  const falha = erro && <p role="alert" className="text-xs font-body text-error">{erro}</p>;

  if (apagar) {
    const usos = saidas.pontoDe(linha.id).units || [];
    const outras = usos.filter((u) => u.id !== saidas.unitId).map((u) => u.name);
    const uso = outras.length ? tx('deleteOthers', { names: outras.join(', ') }) : tx(usos.length ? 'deleteOnlyThis' : 'deleteGeneral');
    return (
      <div role="group" aria-labelledby={id} aria-describedby={`${id}-uso`} className="space-y-2 break-words">
        <p id={id} className="text-sm font-body font-semibold text-n-800">{tx('deleteAsk', { name: linha.nome })}</p>
        <p id={`${id}-uso`} className="text-xs font-body text-n-700">{uso} {tx('deleteKeeps')}</p>
        {falha}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="danger" loading={aEnviar} className={ALVO}
            onClick={async () => { if (await saidas.apagarLocal()) aoApagar(); }}>{tx('delete')}</Button>
          {cancelar}
        </div>
      </div>
    );
  }

  const guardar = async () => { if (await saidas.mudarLocal()) setFoco({ alvo: 'mudar' }); };
  const campo = (nome, maximo) => ({
    value: campos[nome],
    maxLength: maximo,
    readOnly: aEnviar,
    onChange: (e) => setMexer({ id: linha.id, campos: { ...campos, [nome]: e.target.value } }),
    onKeyDown: (e) => { if (e.key === 'Enter') guardar(); },
  });
  const erroNome = aberto.faltaNome ? tx('errName') : saidas.mostrarErros && saidas.porMudar ? tx('errEditPending') : undefined;
  return (
    <div className="space-y-2">
      <p className="text-xs font-body text-n-500">{tx('editNote')}</p>
      <Input label={tx('namePt')} aria-required="true" autoFocus {...campo('name_pt', 120)} error={erroNome} />
      <Input label={tx('nameEn')} {...campo('name_en', 120)} />
      <Input label={tx('address')} {...campo('address', 300)} />
      {falha}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" loading={aEnviar} className={ALVO} onClick={guardar}>{tx('editSave')}</Button>
        {cancelar}
      </div>
    </div>
  );
}

function AdicionarLocal({ saidas, tx, aoCancelar }) {
  const t = useT();
  const { adicionar, setAdicionar, disponiveis, escolhido, novo, setNovo } = saidas;
  if (!adicionar) {
    return <AddRowButton onClick={() => setAdicionar(disponiveis.length ? 'escolher' : 'novo')}>{tx('add')}</AddRowButton>;
  }

  /* Com o local a ser criado ja nao se cancela: ele aparecia na lista na mesma */
  const cancelar = (
    <Button type="button" size="sm" variant="ghost" disabled={saidas.aCriar} className={ALVO}
      onClick={() => { saidas.fecharAdicionar(); aoCancelar(); }}>{t('common.cancel')}</Button>
  );
  const errPendente = saidas.mostrarErros && saidas.porAdicionar ? tx('errPending') : undefined;

  if (adicionar === 'escolher') {
    const ponto = disponiveis.find((p) => p.id === escolhido);
    return (
      <div className={CAIXA_LINHA}>
        <Select label={tx('choose')} value={escolhido} onChange={(e) => saidas.setEscolhido(e.target.value)} autoFocus error={errPendente}>
          <option value="">{tx('choosePh')}</option>
          {disponiveis.map((p) => <option key={p.id} value={p.id}>{p.address ? `${p.name_pt} · ${p.address}` : p.name_pt}</option>)}
        </Select>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={!ponto} onClick={() => saidas.juntar(ponto)} className={ALVO}>{tx('addChosen')}</Button>
          <Button type="button" size="sm" variant="secondary" className={ALVO}
            onClick={() => { saidas.setEscolhido(''); setAdicionar('novo'); }}>{tx('createNew')}</Button>
          {cancelar}
        </div>
      </div>
    );
  }

  const campo = (nome, maximo) => ({
    value: novo[nome],
    maxLength: maximo,
    onChange: (e) => setNovo((n) => ({ ...n, [nome]: e.target.value })),
    onKeyDown: (e) => { if (e.key === 'Enter') saidas.criarLocal(); },
  });
  return (
    <div className={CAIXA_LINHA}>
      <p className="text-xs font-body text-n-500">{tx('newNote')}</p>
      {/* aria-required e nao required: o campo nao pode impedir de guardar a actividade */}
      <Input label={tx('namePt')} aria-required="true" autoFocus {...campo('name_pt', 120)}
        error={saidas.faltaNome && !novo.name_pt.trim() ? tx('errName') : errPendente} />
      <Input label={tx('nameEn')} {...campo('name_en', 120)} />
      <Input label={tx('address')} {...campo('address', 300)} />
      {saidas.erroNovo && <p role="alert" className="text-xs font-body text-error">{saidas.erroNovo}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" loading={saidas.aCriar} onClick={saidas.criarLocal} className={ALVO}>{tx('createAdd')}</Button>
        {cancelar}
      </div>
    </div>
  );
}

function Avancadas({ saidas, tx }) {
  const id = useId();
  const { lista, setLista, erros, mostrarErros, avancadas, modo } = saidas;
  const mudar = (linhaId, campos) => setLista((ls) => ls.map((l) => (l.id === linhaId ? { ...l, ...campos } : l)));
  const erro = (i, campo) => (mostrarErros && erros[i][campo] ? tx(erros[i][campo]) : undefined);
  return (
    <div>
      <button type="button" onClick={() => saidas.setAvancadas(!avancadas)} aria-expanded={avancadas} aria-controls={id}
        className={`min-h-11 flex items-center gap-2 text-sm font-body font-semibold text-ocean-700 ${FOCO}`}>
        {tx('advanced')}
        <Seta aberta={avancadas} />
      </button>
      <div id={id} hidden={!avancadas} className="mt-2 space-y-2">
        {avancadas && (
          <>
            <Select label={tx('mode')} value={modo} onChange={(e) => saidas.setModo(e.target.value)}
              hint={saidas.ligadas ? undefined : tx('modeOff')}>
              <option value="shared">{tx('modeShared')}</option>
              <option value="quota">{tx('modeQuota')}</option>
            </Select>
            {(lista || []).map((l, i) => (
              <div key={l.id} className={CAIXA_LINHA}>
                <p className="text-sm font-body font-semibold text-n-800 break-words">{l.nome}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input label={tx('minutes')} aria-label={`${tx('minutes')}: ${l.nome}`} inputMode="numeric"
                    value={l.minutes} onChange={(e) => mudar(l.id, { minutes: e.target.value })} error={erro(i, 'minutes')} />
                  {modo === 'quota' && (
                    <Input label={tx('quota')} aria-label={`${tx('quota')}: ${l.nome}`} inputMode="numeric" hint={tx('quotaHint')}
                      value={l.quota} onChange={(e) => mudar(l.id, { quota: e.target.value })} error={erro(i, 'quota')} />
                  )}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
