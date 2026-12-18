/* Hoje em Cabo Verde (UTC-1) como YYYY-MM-DD, independente do fuso do navegador */
export function hojeCaboVerde() {
  return new Date(Date.now() - 3600000).toISOString().slice(0, 10);
}

/* Dia da semana de hoje em Cabo Verde (0 = domingo ... 6 = sabado), como Date.getDay(),
   mas sem depender do fuso do dispositivo (ex.: o "prato do dia" de um restaurante) */
export function diaSemanaCaboVerde() {
  return new Date(`${hojeCaboVerde()}T12:00:00Z`).getUTCDay();
}
