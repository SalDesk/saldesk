import api from './api';

export async function listUnits() {
  const { data } = await api.get('/units');
  return data.data;
}

export async function getUnit(id) {
  const { data } = await api.get(`/units/${id}`);
  return data.data;
}

export async function createUnit(dados) {
  const { data } = await api.post('/units', dados);
  return data.data;
}

export async function updateUnit(id, dados) {
  const { data } = await api.put(`/units/${id}`, dados);
  return data.data;
}

/* Como updateUnit, mas com os avisos sobre as saidas: { unit, warnings }. Limite de 60 s: o servidor liga
   as reservas uma a uma. */
export async function updateUnitComAvisos(id, dados) {
  const { data } = await api.put(`/units/${id}`, dados, { timeout: 60_000 });
  return { unit: data.data, warnings: data.warnings || [] };
}

export async function deleteUnit(id) {
  await api.delete(`/units/${id}`);
}

export async function createPricingRule(unitId, dados) {
  const { data } = await api.post(`/units/${unitId}/pricing-rules`, dados);
  return data.data;
}

export async function updatePricingRule(unitId, ruleId, dados) {
  const { data } = await api.put(`/units/${unitId}/pricing-rules/${ruleId}`, dados);
  return data.data;
}

export async function deletePricingRule(unitId, ruleId) {
  await api.delete(`/units/${unitId}/pricing-rules/${ruleId}`);
}

export async function toggleUnitStatus(id, status) {
  const { data } = await api.put(`/units/${id}`, { status });
  return data.data;
}

export async function updateConectStatus(id, conect_status) {
  const { data } = await api.put(`/units/${id}/conect-status`, { conect_status });
  return data.data;
}
