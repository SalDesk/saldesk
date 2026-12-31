import api from './api';
import { somarDias } from '../pages/dashboard/mareLogic';

const MAX_DIAS = 62; // o servidor recusa intervalos maiores

/* Saidas de uma actividade entre duas datas (inclusive), uma por dia e horario, criadas ou nao */
export async function listDepartures(unitId, from, to) {
  const { data } = await api.get('/departures', { params: { unit_id: unitId, from, to } });
  return data.data;
}

/* Linhas gravadas de todas as actividades que usam saidas, entre duas datas (inclusive):
   { unit_id, date, start_time: "HH:MM", capacity, status }. Uma hora sem linha nao vem. */
export async function listStoredDepartures(from, to) {
  const pedidos = [];
  for (let de = from; de <= to; de = somarDias(de, MAX_DIAS)) {
    const ultimo = somarDias(de, MAX_DIAS - 1);
    pedidos.push(api.get('/departures', { params: { from: de, to: ultimo < to ? ultimo : to } }));
  }
  return (await Promise.all(pedidos)).flatMap(({ data }) => data.data);
}

/* dados: { unit_id, date, start_time } e o que muda (capacity ou status). Devolve { saida, warnings }.
   Limite de 60 s: o servidor liga as reservas uma a uma. */
export async function updateDeparture(dados) {
  const { data } = await api.patch('/departures', dados, { timeout: 60_000 });
  return { saida: data.data, warnings: data.warnings || [] };
}
