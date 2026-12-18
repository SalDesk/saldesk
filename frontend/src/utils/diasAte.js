import { hojeCaboVerde } from './hojeCaboVerde';

/* Dias de calendario entre hoje (em Cabo Verde) e uma data AAAA-MM-DD: 0 = hoje, negativo = ja passou.
   Conta dias e nao horas, por isso nao muda perto da meia-noite nem com o fuso do aparelho.
   Sem data valida devolve null. */
export function diasAte(data, hoje = hojeCaboVerde()) {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return null;
  const alvo = Date.parse(`${data}T00:00:00Z`);
  const base = Date.parse(`${hoje}T00:00:00Z`);
  if (Number.isNaN(alvo) || Number.isNaN(base)) return null;
  return Math.round((alvo - base) / 86400000);
}
