/* Logica pura da sala do restaurante (Hoje, estilo Mare): curva de pessoas sentadas,
   series, almoco e jantar. Sem React e sem Date.now: recebe dados ja carregados. */
import { paraMinutos, paraHora } from './agendaLogic';
import { unidadesAtivas } from './estadiasLogic';
import {
  ativa, pessoasDe, diasSeguintes, somarDias,
} from './mareLogic';
import { DURACAO_MESA_MIN } from './agendaTipos';

const PRATOS = ['menu_item', 'tasting_menu'];
const HORA_INICIO_OMISSAO = 11;
const HORA_FIM_OMISSAO = 23;
/* Almoco antes das 17:00, jantar a partir dai */
const JANTAR_MIN = 17 * 60;

const lista = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

/* Mesas: unidades ativas que nao sao pratos nem menus de degustacao */
export function mesasAtivas(unidades) {
  return unidadesAtivas(unidades).filter((u) => !PRATOS.includes(u.unit_type));
}

export function servicoDe(minutos) {
  return minutos < JANTAR_MIN ? 'almoco' : 'jantar';
}

/* Lugares de uma mesa: capacity_max da descricao (JSON), senao capacity; descricao invalida nunca rebenta */
function lugaresDe(mesa) {
  let max = null;
  const d = mesa?.description;
  if (typeof d === 'string' && d.trim().startsWith('{')) {
    try {
      const n = Number(JSON.parse(d)?.capacity_max);
      if (Number.isFinite(n) && n > 0) max = n;
    } catch {
      max = null;
    }
  }
  if (max !== null) return max;
  const c = Number(mesa?.capacity);
  return Number.isFinite(c) && c > 0 ? c : 0;
}

/* Reservas ativas em mesas ativas, sem duplicados por id */
function reservasDeMesas(reservas, unidades) {
  const ids = new Set(mesasAtivas(unidades).map((u) => u.id));
  const vistas = new Set();
  return lista(reservas).filter((r) => {
    if (!ativa(r) || !ids.has(r.unit_id)) return false;
    if (r.id !== undefined && r.id !== null) {
      if (vistas.has(r.id)) return false;
      vistas.add(r.id);
    }
    return true;
  });
}

/* Pessoas sentadas por hora: a mesa conta nas horas que a reserva sobrepoe.
   Reservas sem hora ficam fora. Mesmo formato de curvaMare. */
export function curvaSala(reservas, unidades) {
  const intervalos = [];
  const saidasPorHora = new Map();

  reservasDeMesas(reservas, unidades).forEach((r) => {
    const inicioMin = paraMinutos(r.start_time);
    if (inicioMin === null) return;
    const duracao = Number(r.duration_minutes) > 0 ? Number(r.duration_minutes) : DURACAO_MESA_MIN;
    const pessoas = pessoasDe(r);
    intervalos.push({ inicioMin, fimMin: inicioMin + duracao, pessoas });
    const inicio = paraHora(inicioMin);
    const atual = saidasPorHora.get(inicio);
    saidasPorHora.set(inicio, {
      inicio, pessoas: (atual?.pessoas ?? 0) + pessoas, servico: servicoDe(inicioMin),
    });
  });

  let inicioHora = HORA_INICIO_OMISSAO;
  let fimHora = HORA_FIM_OMISSAO;
  intervalos.forEach((a) => {
    inicioHora = Math.min(inicioHora, Math.floor(a.inicioMin / 60));
    /* ultima hora com sobreposicao, sem passar das 23 */
    fimHora = Math.max(fimHora, Math.min(23, Math.ceil(a.fimMin / 60) - 1));
  });

  const pontos = [];
  for (let hora = inicioHora; hora <= fimHora; hora += 1) {
    const pessoas = intervalos
      .filter((a) => a.inicioMin < (hora + 1) * 60 && a.fimMin > hora * 60)
      .reduce((s, a) => s + a.pessoas, 0);
    pontos.push({ hora, pessoas });
  }

  const maximo = pontos.reduce((m, p) => Math.max(m, p.pessoas), 0);
  const pico = maximo > 0 ? { ...pontos.find((p) => p.pessoas === maximo) } : null;
  const saidas = [...saidasPorHora.values()].sort((a, b) => a.inicio.localeCompare(b.inicio));

  return {
    inicioHora, fimHora, pontos, pico, saidas, intervalos,
  };
}

/* Os n dias que terminam em fimData (do mais antigo ao mais recente), por check_in.
   medida: 'reservas' (numero) ou 'pessoas'. Inclui reservas sem hora. */
export function contagemMesas(reservas, unidades, fimData, n, medida) {
  const dias = diasSeguintes(somarDias(fimData, -(n - 1)), n);
  const porDia = new Map(dias.map((d) => [d, 0]));
  reservasDeMesas(reservas, unidades).forEach((r) => {
    if (!porDia.has(r.check_in)) return;
    porDia.set(r.check_in, porDia.get(r.check_in) + (medida === 'pessoas' ? pessoasDe(r) : 1));
  });
  return dias.map((d) => porDia.get(d));
}

/* Pre-pedidos por dia da reserva: reservas distintas com pelo menos um pedido nao cancelado.
   `validos` (opcional) e o conjunto de ids de reservas que contam (ativas, em mesas ativas). */
export function seriePrePedidos(pedidos, fimData, n, validos) {
  const dias = diasSeguintes(somarDias(fimData, -(n - 1)), n);
  const porDia = new Map(dias.map((d) => [d, 0]));
  const reservasVistas = new Set();
  lista(pedidos).forEach((p) => {
    if (p.status === 'cancelled' || !p.reservation_id) return;
    if (validos && !validos.has(p.reservation_id)) return;
    if (reservasVistas.has(p.reservation_id)) return;
    reservasVistas.add(p.reservation_id);
    const dia = p.reservations?.check_in;
    if (porDia.has(dia)) porDia.set(dia, porDia.get(dia) + 1);
  });
  return dias.map((d) => porDia.get(d));
}

/* Linhas almoco e jantar para OcupacaoDias: pessoas por dia e servico; pct = pico de pessoas sentadas ao mesmo tempo contra os lugares das mesas */
export function mapaServicos(reservas, unidades, dias, rotulos) {
  const lugares = mesasAtivas(unidades).reduce((s, m) => s + lugaresDe(m), 0);
  const capacidade = lugares > 0 ? lugares : null;
  const validas = reservasDeMesas(reservas, unidades);
  return ['almoco', 'jantar'].map((servico) => ({
    tourId: servico,
    nome: rotulos?.[servico] ?? '',
    celulas: lista(dias).map((data) => {
      const doServico = validas
        .map((r) => ({ r, min: paraMinutos(r.start_time) }))
        .filter(({ r, min }) => r.check_in === data && min !== null && servicoDe(min) === servico)
        .map(({ r, min }) => {
          const duracao = Number(r.duration_minutes) > 0 ? Number(r.duration_minutes) : DURACAO_MESA_MIN;
          return { inicioMin: min, fimMin: min + duracao, pessoas: pessoasDe(r) };
        });
      const pessoas = doServico.reduce((soma, x) => soma + x.pessoas, 0);
      /* pico: o maximo de pessoas sentadas ao mesmo tempo (a rotacao de mesas nao soma) */
      const pico = doServico.reduce((maior, x) => {
        const juntas = doServico
          .filter((y) => y.inicioMin <= x.inicioMin && y.fimMin > x.inicioMin)
          .reduce((soma, y) => soma + y.pessoas, 0);
        return Math.max(maior, juntas);
      }, 0);
      return {
        data, pessoas, capacidade, pct: capacidade === null ? null : Math.round((pico / capacidade) * 100),
      };
    }),
  }));
}
