/* Hotel que o vendedor de praia escreveu na reserva (notes_guest em JSON): "Hotel X — Quarto/Apto 12".
   undefined sem hotel ou com notas em texto livre (reservas antigas). Um valor que nao e texto nem numero
   e ignorado. */
const texto = (v) => (['string', 'number'].includes(typeof v) ? String(v).trim() : '');

function hotelDoCliente(notesGuest) {
  let meta = null;
  try { meta = JSON.parse(notesGuest || '{}'); } catch { /* texto livre */ }
  const hotel = texto(meta?.hotel);
  const quarto = texto(meta?.room);
  if (!hotel) return undefined;
  return `${hotel}${quarto ? ` — Quarto/Apto ${quarto}` : ''}`;
}

module.exports = { hotelDoCliente };
