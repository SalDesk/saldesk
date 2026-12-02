/* Logica pura de ocupacao por noite do painel Mare do hotel.
   Sem React e sem Date.now: recebe dados ja carregados e devolve valores.
   Datas sao strings YYYY-MM-DD comparadas como texto (sem deriva de fuso). */
import { ativa, diasSeguintes, somarDias } from './mareLogic';

const lista = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

/* Quarto ativo: estado nem inativo nem em manutencao, e is_active nao falso */
const quartoAtivo = (u) => !!u
  && u.status !== 'inactive' && u.status !== 'maintenance' && u.is_active !== false;

export function unidadesAtivas(unidades) {
  return lista(unidades).filter(quartoAtivo);
}

/* Noite N: reserva valida com check_in <= N < check_out.
   Excecao: check-in feito com saida ja ultrapassada continua a ocupar o quarto so esta noite (hoje). */
export function ocupaNoite(reserva, noite, hoje) {
  if (!ativa(reserva) || !reserva.check_in || !reserva.check_out) return false;
  if (reserva.check_in <= noite && noite < reserva.check_out) return true;
  return noite === hoje && reserva.status === 'checked_in' && reserva.check_out <= hoje;
}

/* Dia D (aluguer): reserva valida com check_in <= D <= check_out (o dia de devolucao conta).
   Excecao (so com hoje): levantamento feito com devolucao ja ultrapassada continua a ocupar a viatura so hoje. */
export function ocupaDia(reserva, dia, hoje) {
  if (!ativa(reserva) || !reserva.check_in || !reserva.check_out) return false;
  if (reserva.check_in <= dia && dia <= reserva.check_out) return true;
  return !!hoje && dia === hoje && reserva.status === 'checked_in' && reserva.check_out < hoje;
}

/* Reservas utilizaveis: sem duplicados por id, em quartos ativos, com as duas datas */
function reservasValidas(reservas, ativas) {
  const ids = new Set(ativas.map((u) => u.id));
  const vistas = new Set();
  return lista(reservas).filter((r) => {
    if (!r.check_in || !r.check_out || !ids.has(r.unit_id)) return false;
    if (r.id !== undefined && r.id !== null) {
      if (vistas.has(r.id)) return false;
      vistas.add(r.id);
    }
    return true;
  });
}

/* Predicado de ocupacao conforme a regra: 'noite' (hotel) ou 'dia' (rent-a-car) */
function regraDe(regra, hoje) {
  return regra === 'dia'
    ? (r, data) => ocupaDia(r, data, hoje)
    : (r, data) => ocupaNoite(r, data, hoje);
}

/* Quartos ocupados (contados uma vez) em cada data */
function ocupadasPorData(validas, datas, ocupa) {
  return datas.map((data) => {
    const quartos = new Set();
    validas.forEach((r) => { if (ocupa(r, data)) quartos.add(r.unit_id); });
    return quartos.size;
  });
}

/* Curva de ocupacao: antes dias antes de hoje ate depois dias depois (hoje incluido) */
export function curvaOcupacao(reservas, unidades, hoje, { antes = 7, depois = 14, regra = 'noite' } = {}) {
  const ativas = unidadesAtivas(unidades);
  const capacidade = ativas.length;
  const validas = reservasValidas(reservas, ativas);
  const datas = diasSeguintes(somarDias(hoje, -antes), antes + 1 + depois);
  const contagens = ocupadasPorData(validas, datas, regraDe(regra, hoje));
  const dias = datas.map((data, i) => ({ data, ocupadas: contagens[i] }));

  const maximo = dias.reduce((m, d) => Math.max(m, d.ocupadas), 0);
  const pico = maximo > 0 ? { ...dias.find((d) => d.ocupadas === maximo) } : null;
  const ocupadasHoje = dias.find((d) => d.data === hoje)?.ocupadas ?? 0;

  return {
    dias,
    capacidade,
    pico,
    hoje: { ocupadas: ocupadasHoje, livres: Math.max(0, capacidade - ocupadasHoje) },
  };
}

/* Reservas nao canceladas por dia, pelo campo (check_in ou check_out), n dias a acabar em fimData */
export function contagemPorDia(reservas, fimData, n, campo) {
  const dias = diasSeguintes(somarDias(fimData, -(n - 1)), n);
  const porDia = new Map(dias.map((d) => [d, 0]));
  const vistas = new Set();
  lista(reservas).filter(ativa).forEach((r) => {
    if (r.id !== undefined && r.id !== null) {
      if (vistas.has(r.id)) return;
      vistas.add(r.id);
    }
    if (porDia.has(r[campo])) porDia.set(r[campo], porDia.get(r[campo]) + 1);
  });
  return dias.map((d) => porDia.get(d));
}

/* Unidades ocupadas por data, n datas a acabar em fimData (mais antiga primeiro), pela regra 'noite' ou 'dia' */
export function serieOcupadas(reservas, unidades, fimData, n, hoje, regra = 'noite') {
  const ativas = unidadesAtivas(unidades);
  const datas = diasSeguintes(somarDias(fimData, -(n - 1)), n);
  return ocupadasPorData(reservasValidas(reservas, ativas), datas, regraDe(regra, hoje));
}

/* Ocupacao percentual inteira por noite, n noites a acabar em fimData; zeros sem quartos ativos */
export function serieOcupacaoPct(reservas, unidades, fimData, n, hoje) {
  const capacidade = unidadesAtivas(unidades).length;
  const contagens = serieOcupadas(reservas, unidades, fimData, n, hoje, 'noite');
  if (capacidade === 0) return contagens.map(() => 0);
  return contagens.map((c) => Math.round((c / capacidade) * 100));
}

/* Mapa quartos x dias: uma linha por quarto ativo (na ordem recebida) e totais por dia */
export function mapaUnidades(reservas, unidades, dias, hoje, regra = 'noite') {
  const ativas = unidadesAtivas(unidades);
  const validas = reservasValidas(reservas, ativas);
  const ocupa = regraDe(regra, hoje);
  const datas = lista(dias);

  const linhas = ativas.map((u) => {
    const doQuarto = validas.filter((r) => r.unit_id === u.id);
    return {
      unidadeId: u.id,
      nome: u.name || '',
      celulas: datas.map((data) => ({ data, ocupada: doQuarto.some((r) => ocupa(r, data)) })),
    };
  });

  const capacidade = ativas.length;
  const total = datas.map((data, i) => {
    const ocupadas = linhas.filter((l) => l.celulas[i].ocupada).length;
    return {
      data,
      ocupadas,
      capacidade,
      pct: capacidade === 0 ? null : Math.round((ocupadas / capacidade) * 100),
    };
  });

  return { linhas, total };
}

/* Reserva de um evento da agenda (id "<tipo>|<reservaId>") */
export function reservaDoEvento(evento, reservas) {
  const id = String(evento?.id ?? '').split('|')[1];
  if (!id) return null;
  return lista(reservas).find((r) => String(r.id) === id) || null;
}
