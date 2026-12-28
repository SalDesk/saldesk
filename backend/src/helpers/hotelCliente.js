/* Hotel que o vendedor de praia escreveu na reserva (notes_guest em JSON): "Hotel X — Quarto/Apto 12".
   undefined sem hotel ou com notas em texto livre (reservas antigas). */
function hotelDoCliente(notesGuest) {
  let meta = null;
  try { meta = JSON.parse(notesGuest || '{}'); } catch { /* texto livre */ }
  if (!meta?.hotel) return undefined;
  return `${meta.hotel}${meta.room ? ` — Quarto/Apto ${meta.room}` : ''}`;
}

module.exports = { hotelDoCliente };
