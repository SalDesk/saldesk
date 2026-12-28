import api from './api';

/* Saidas de uma actividade entre duas datas (inclusive), uma por dia e horario, criadas ou nao */
export async function listDepartures(unitId, from, to) {
  const { data } = await api.get('/departures', { params: { unit_id: unitId, from, to } });
  return data.data;
}

/* dados: { unit_id, date, start_time } e o que muda (capacity ou status). Devolve { saida, warnings }.
   Limite de 60 s: o servidor liga as reservas uma a uma. */
export async function updateDeparture(dados) {
  const { data } = await api.patch('/departures', dados, { timeout: 60_000 });
  return { saida: data.data, warnings: data.warnings || [] };
}
