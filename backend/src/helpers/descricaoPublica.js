/* A descricao de um servico e um JSON com tudo o que o operador preencheu, incluindo o que e so dele: a
   matricula, os quilometros, as validades e o historico de manutencao das viaturas. O que sai para o publico
   passa por aqui. */
const CAMPOS_INTERNOS = [
  'plate', 'current_km', 'next_revision_km', 'maintenance_history',
  'seguro_expiry', 'inspecao_expiry', 'iuc_expiry',
];

function descricaoPublica(description) {
  if (typeof description !== 'string' || !CAMPOS_INTERNOS.some((c) => description.includes(`"${c}"`))) return description;
  let meta;
  try { meta = JSON.parse(description); } catch { return description; }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return description;
  CAMPOS_INTERNOS.forEach((c) => { delete meta[c]; });
  return JSON.stringify(meta);
}

const servicoPublico = (unit) => ({ ...unit, description: descricaoPublica(unit.description) });
const servicosPublicos = (units) => (Array.isArray(units) ? units.map(servicoPublico) : []);

module.exports = { CAMPOS_INTERNOS, descricaoPublica, servicoPublico, servicosPublicos };
