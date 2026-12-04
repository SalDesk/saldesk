/* Hoje em Cabo Verde (UTC-1) como YYYY-MM-DD, independente do fuso do navegador */
export function hojeCaboVerde() {
  return new Date(Date.now() - 3600000).toISOString().slice(0, 10);
}
