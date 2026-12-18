/* Textos das notificacoes do sino (tabela notifications) na lingua do operador
   (operators.language, o mesmo campo dos emails ao operador). Sem lingua fica em portugues;
   uma lingua que nao conhecemos vai para ingles. Os textos em portugues sao os de sempre.
   Nao carrega o cliente Supabase: quem chama passa o seu (os testes de lugarRetido nao o configuram). */

const LINGUAS = ['pt', 'en', 'de', 'nl'];

const umOuVarios = (n, um, varios) => (Number(n) === 1 ? um : varios);

const TEXTOS = {
  nova_reserva: {
    pt: (p) => (p.motorista
      ? `Nova reserva EXECUTIVO com motorista de ${p.cliente} — ${p.unidade} (atribuir condutor)`
      : `Nova reserva de ${p.cliente}${p.canal ? ` via ${p.canal}` : ''} — ${p.unidade}`)
      + (p.confirmada ? ' (já confirmada)' : '') + (p.incompleto ? ' — Pagamento incompleto — verificar' : ''),
    en: (p) => (p.motorista
      ? `New EXECUTIVE booking with driver from ${p.cliente} — ${p.unidade} (assign a driver)`
      : `New booking from ${p.cliente}${p.canal ? ` via ${p.canal}` : ''} — ${p.unidade}`)
      + (p.confirmada ? ' (already confirmed)' : '') + (p.incompleto ? ' — Incomplete payment — check' : ''),
    de: (p) => (p.motorista
      ? `Neue EXECUTIVE-Buchung mit Fahrer von ${p.cliente} — ${p.unidade} (Fahrer zuweisen)`
      : `Neue Buchung von ${p.cliente}${p.canal ? ` über ${p.canal}` : ''} — ${p.unidade}`)
      + (p.confirmada ? ' (bereits bestätigt)' : '') + (p.incompleto ? ' — Zahlung unvollständig — prüfen' : ''),
    nl: (p) => (p.motorista
      ? `Nieuwe EXECUTIVE-boeking met chauffeur van ${p.cliente} — ${p.unidade} (chauffeur toewijzen)`
      : `Nieuwe boeking van ${p.cliente}${p.canal ? ` via ${p.canal}` : ''} — ${p.unidade}`)
      + (p.confirmada ? ' (al bevestigd)' : '') + (p.incompleto ? ' — Betaling onvolledig — controleren' : ''),
  },
  reserva_alterada_ota: {
    pt: (p) => `Reserva de ${p.cliente} alterada via ${p.canal}`,
    en: (p) => `Booking from ${p.cliente} changed via ${p.canal}`,
    de: (p) => `Buchung von ${p.cliente} über ${p.canal} geändert`,
    nl: (p) => `Boeking van ${p.cliente} gewijzigd via ${p.canal}`,
  },
  reserva_cancelada_ota: {
    pt: (p) => `Reserva de ${p.cliente} cancelada via ${p.canal}`,
    en: (p) => `Booking from ${p.cliente} cancelled via ${p.canal}`,
    de: (p) => `Buchung von ${p.cliente} über ${p.canal} storniert`,
    nl: (p) => `Boeking van ${p.cliente} geannuleerd via ${p.canal}`,
  },
  reserva_cancelada_gyg: {
    pt: (p) => `Reserva de ${p.cliente} para ${p.data} cancelada na GetYourGuide`,
    en: (p) => `Booking from ${p.cliente} for ${p.data} cancelled on GetYourGuide`,
    de: (p) => `Buchung von ${p.cliente} für ${p.data} auf GetYourGuide storniert`,
    nl: (p) => `Boeking van ${p.cliente} voor ${p.data} geannuleerd op GetYourGuide`,
  },
  importacao_falhou: {
    pt: (p) => `Reserva${p.cliente ? ` de ${p.cliente}` : ''} via ${p.canal} falhou ao importar: ${p.motivo}`,
    en: (p) => `Booking${p.cliente ? ` from ${p.cliente}` : ''} via ${p.canal} failed to import: ${p.motivo}`,
    de: (p) => `Buchung${p.cliente ? ` von ${p.cliente}` : ''} über ${p.canal} konnte nicht importiert werden: ${p.motivo}`,
    nl: (p) => `Boeking${p.cliente ? ` van ${p.cliente}` : ''} via ${p.canal} kon niet worden geïmporteerd: ${p.motivo}`,
  },
  pagamento_nao_concluido: {
    pt: (p) => `Pagamento não concluído — ${p.cliente} — ${p.unidade}`,
    en: (p) => `Payment not completed — ${p.cliente} — ${p.unidade}`,
    de: (p) => `Zahlung nicht abgeschlossen — ${p.cliente} — ${p.unidade}`,
    nl: (p) => `Betaling niet voltooid — ${p.cliente} — ${p.unidade}`,
  },
  pago_sem_lugar: {
    pt: (p) => `Pagamento recebido mas o lugar já foi ocupado — reembolsar ou remarcar — ${p.cliente} — ${p.unidade}`,
    en: (p) => `Payment received but the spot was already taken — refund or rebook — ${p.cliente} — ${p.unidade}`,
    de: (p) => `Zahlung erhalten, aber der Platz ist bereits vergeben — erstatten oder umbuchen — ${p.cliente} — ${p.unidade}`,
    nl: (p) => `Betaling ontvangen maar de plek is al bezet — terugbetalen of omboeken — ${p.cliente} — ${p.unidade}`,
  },
  pagamento_duplicado: {
    pt: (p) => `Pagamento em duplicado recebido — reembolsar — ${p.cliente} — ${p.unidade} (${p.referencia})`,
    en: (p) => `Duplicate payment received — refund — ${p.cliente} — ${p.unidade} (${p.referencia})`,
    de: (p) => `Doppelte Zahlung erhalten — erstatten — ${p.cliente} — ${p.unidade} (${p.referencia})`,
    nl: (p) => `Dubbele betaling ontvangen — terugbetalen — ${p.cliente} — ${p.unidade} (${p.referencia})`,
  },
  mensagem_chat: {
    pt: (p) => `${p.cliente} enviou uma mensagem pelo chat do site`,
    en: (p) => `${p.cliente} sent a message through the website chat`,
    de: (p) => `${p.cliente} hat eine Nachricht über den Website-Chat gesendet`,
    nl: (p) => `${p.cliente} heeft een bericht gestuurd via de websitechat`,
  },
  chamar_empregado: {
    pt: (p) => `${p.mesa} pediu apoio`,
    en: (p) => `${p.mesa} asked for assistance`,
    de: (p) => `${p.mesa} bittet um Unterstützung`,
    nl: (p) => `${p.mesa} vraagt om hulp`,
  },
  novo_pedido: {
    pt: (p) => `${p.mesa} fez um novo pedido (${p.itens} ${umOuVarios(p.itens, 'item', 'itens')})`,
    en: (p) => `${p.mesa} placed a new order (${p.itens} ${umOuVarios(p.itens, 'item', 'items')})`,
    de: (p) => `${p.mesa} hat eine neue Bestellung aufgegeben (${p.itens} Artikel)`,
    nl: (p) => `${p.mesa} heeft een nieuwe bestelling geplaatst (${p.itens} ${umOuVarios(p.itens, 'item', 'items')})`,
  },
  nova_avaliacao: {
    pt: (p) => `Nova avaliação de ${p.nota} ${umOuVarios(p.nota, 'estrela', 'estrelas')} recebida`,
    en: (p) => `New ${p.nota}-star review received`,
    de: (p) => `Neue ${p.nota}-Sterne-Bewertung erhalten`,
    nl: (p) => `Nieuwe beoordeling van ${p.nota} ${umOuVarios(p.nota, 'ster', 'sterren')} ontvangen`,
  },
  parceria_pedido: {
    pt: (p) => `${p.nome} quer ser seu parceiro`,
    en: (p) => `${p.nome} wants to be your partner`,
    de: (p) => `${p.nome} möchte Ihr Partner werden`,
    nl: (p) => `${p.nome} wil uw partner worden`,
  },
  parceria_aceite: {
    pt: (p) => `${p.nome} aceitou o seu pedido de parceria`,
    en: (p) => `${p.nome} accepted your partnership request`,
    de: (p) => `${p.nome} hat Ihre Partnerschaftsanfrage angenommen`,
    nl: (p) => `${p.nome} heeft uw partnerschapsverzoek geaccepteerd`,
  },
  parceria_recusada: {
    pt: (p) => `${p.nome} recusou o seu pedido de parceria`,
    en: (p) => `${p.nome} declined your partnership request`,
    de: (p) => `${p.nome} hat Ihre Partnerschaftsanfrage abgelehnt`,
    nl: (p) => `${p.nome} heeft uw partnerschapsverzoek afgewezen`,
  },
  parceria_terminada: {
    pt: (p) => `${p.nome} terminou a parceria`,
    en: (p) => `${p.nome} ended the partnership`,
    de: (p) => `${p.nome} hat die Partnerschaft beendet`,
    nl: (p) => `${p.nome} heeft het partnerschap beëindigd`,
  },
  parceiro_reserva_nova: {
    pt: (p) => `${p.vendedor} reservou ${p.unidade} para ${p.pessoas} pessoas a ${p.dia} às ${p.hora}`,
    en: (p) => `${p.vendedor} booked ${p.unidade} for ${p.pessoas} people on ${p.dia} at ${p.hora}`,
    de: (p) => `${p.vendedor} hat ${p.unidade} für ${p.pessoas} Personen am ${p.dia} um ${p.hora} gebucht`,
    nl: (p) => `${p.vendedor} heeft ${p.unidade} geboekt voor ${p.pessoas} personen op ${p.dia} om ${p.hora}`,
  },
  parceiro_cancelou: {
    pt: (p) => `${p.vendedor} cancelou ${p.unidade} de ${p.dia} às ${p.hora} (${p.pessoas} pessoas)`,
    en: (p) => `${p.vendedor} cancelled ${p.unidade} on ${p.dia} at ${p.hora} (${p.pessoas} people)`,
    de: (p) => `${p.vendedor} hat ${p.unidade} am ${p.dia} um ${p.hora} storniert (${p.pessoas} Personen)`,
    nl: (p) => `${p.vendedor} heeft ${p.unidade} op ${p.dia} om ${p.hora} geannuleerd (${p.pessoas} personen)`,
  },
  parceiro_cancelamento_tardio: {
    pt: (p) => `O cliente de ${p.vendedor} cancelou a reserva de ${p.unidade} de ${p.dia} às ${p.hora}. A reserva mantém-se; pode cancelá-la do seu lado se quiser libertar a vaga.`,
    en: (p) => `The customer of ${p.vendedor} cancelled the booking of ${p.unidade} on ${p.dia} at ${p.hora}. The booking stays; you can cancel it on your side if you want to free the spot.`,
    de: (p) => `Der Kunde von ${p.vendedor} hat die Buchung von ${p.unidade} am ${p.dia} um ${p.hora} storniert. Die Buchung bleibt bestehen; Sie können sie auf Ihrer Seite stornieren, wenn Sie den Platz freigeben möchten.`,
    nl: (p) => `De klant van ${p.vendedor} heeft de boeking van ${p.unidade} op ${p.dia} om ${p.hora} geannuleerd. De boeking blijft staan; u kunt deze aan uw kant annuleren als u de plek wilt vrijgeven.`,
  },
  parceiro_prestador_cancelou: {
    pt: (p) => `${p.prestador} cancelou ${p.unidade} de ${p.dia} às ${p.hora} (${p.pessoas} pessoas). ${p.ajustouTotal
      ? 'O serviço saiu do total da reserva; o reembolso ao cliente fica consigo.'
      : 'A reserva do cliente já não estava activa; nada a pagar por este serviço.'}`,
    en: (p) => `${p.prestador} cancelled ${p.unidade} on ${p.dia} at ${p.hora} (${p.pessoas} people). ${p.ajustouTotal
      ? 'The service was removed from the booking total; refunding the customer is up to you.'
      : 'The customer\'s booking was no longer active; nothing to pay for this service.'}`,
    de: (p) => `${p.prestador} hat ${p.unidade} am ${p.dia} um ${p.hora} storniert (${p.pessoas} Personen). ${p.ajustouTotal
      ? 'Die Leistung wurde aus dem Buchungsbetrag entfernt; die Erstattung an den Kunden liegt bei Ihnen.'
      : 'Die Buchung des Kunden war nicht mehr aktiv; für diese Leistung ist nichts zu zahlen.'}`,
    nl: (p) => `${p.prestador} heeft ${p.unidade} op ${p.dia} om ${p.hora} geannuleerd (${p.pessoas} personen). ${p.ajustouTotal
      ? 'De dienst is van het boekingstotaal afgehaald; de terugbetaling aan de klant ligt bij u.'
      : 'De boeking van de klant was niet meer actief; er hoeft niets voor deze dienst betaald te worden.'}`,
  },
};

const CHAVES = Object.keys(TEXTOS);

function normalizarLingua(lingua) {
  const l = String(lingua || '').trim().toLowerCase().slice(0, 2);
  if (!l || l === 'pt') return 'pt';
  return LINGUAS.includes(l) ? l : 'en';
}

function textoAviso(chave, params = {}, lingua = 'pt') {
  const modelos = TEXTOS[chave];
  if (!modelos) throw new Error(`Texto de aviso desconhecido: ${chave}`);
  return modelos[normalizarLingua(lingua)](params || {});
}

// As 4 versoes de um texto (para encontrar uma notificacao ja gravada em qualquer lingua)
function textosEmTodasAsLinguas(chave, params = {}) {
  return LINGUAS.map((l) => textoAviso(chave, params, l));
}

/* operador: id, ou objecto { id, language }. Se a lingua ja vier no objecto nao se consulta.
   Nunca lanca: qualquer falha fica em portugues. */
async function linguaDoOperador(supabase, operador) {
  try {
    if (operador && typeof operador === 'object' && typeof operador.language === 'string' && operador.language) {
      return normalizarLingua(operador.language);
    }
    const id = operador && typeof operador === 'object' ? operador.id : operador;
    if (!id || !supabase) return 'pt';
    const { data, error } = await supabase.from('operators').select('language').eq('id', id).maybeSingle();
    if (error) return 'pt';
    return normalizarLingua(data?.language);
  } catch {
    return 'pt';
  }
}

/* Grava uma notificacao do sino na lingua do operador. Nunca lanca: devolve { error }. */
async function criarAviso(supabase, { operador, tipo, chave, params, link }) {
  try {
    const operatorId = operador && typeof operador === 'object' ? operador.id : operador;
    const lingua = await linguaDoOperador(supabase, operador);
    const { error } = await supabase.from('notifications').insert({
      operator_id: operatorId,
      notification_type: tipo,
      content: textoAviso(chave, params, lingua),
      link,
    });
    return { error: error || null };
  } catch (err) {
    return { error: err };
  }
}

module.exports = {
  CHAVES, LINGUAS, normalizarLingua, textoAviso, textosEmTodasAsLinguas, linguaDoOperador, criarAviso,
};
