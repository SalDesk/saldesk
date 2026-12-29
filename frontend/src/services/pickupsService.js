import api from './api';

/* Locais de recolha do operador, activos e inactivos */
export async function listPickupPoints() {
  const { data } = await api.get('/pickup-points');
  return data.data;
}

export async function createPickupPoint(dados) {
  const { data } = await api.post('/pickup-points', dados);
  return data.data;
}

/* Vale para todas as actividades que usam o local. Devolve o local gravado. */
export async function updatePickupPoint(id, dados) {
  const { data } = await api.put(`/pickup-points/${id}`, dados);
  return data.data;
}

/* Um local em uso numa actividade ou numa reserva nao se apaga: o servidor deixa-o inactivo */
export async function deletePickupPoint(id) {
  await api.delete(`/pickup-points/${id}`);
}

/* Locais de recolha de uma actividade, com preco, minutos antes e quota */
export async function getUnitPickups(unitId) {
  const { data } = await api.get(`/units/${unitId}/pickups`);
  return data.data;
}

/* A lista enviada substitui a que la estava: [] tira todos os locais. Devolve os avisos sobre as reservas
   que continuam sem saida. Limite de 60 s: o servidor liga as reservas uma a uma. */
export async function saveUnitPickups(unitId, lista) {
  const { data } = await api.put(`/units/${unitId}/pickups`, lista, { timeout: 60_000 });
  return data.warnings || [];
}

/* Locais que uma reserva pode escolher, com a hora de recolha, o preco e os lugares desse dia e hora.
   Sem `time` nos passeios sem horarios; `option` so quando a actividade tem opcoes. */
export async function getPickupsAvailability(unitId, { date, time, option, lang }) {
  const { data } = await api.get(`/units/${unitId}/pickups-availability`, { params: { date, time, option, lang } });
  return data.data;
}
