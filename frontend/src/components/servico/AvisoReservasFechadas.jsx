/* Subscricao do operador inactiva: a pagina continua visivel, mas as reservas online fecham
   (decisao do dono 2026-12-08). Mostra-se no lugar dos botoes e formularios de reserva. */
import { CalendarX } from 'lucide-react';

export default function AvisoReservasFechadas({ op, lang, compacto = false }) {
  const en = lang === 'en';
  const contactos = [
    op?.email && { href: `mailto:${op.email}`, texto: op.email },
    op?.phone && { href: `tel:${op.phone}`, texto: op.phone },
  ].filter(Boolean);
  return (
    <div role="status" data-testid="reservas-fechadas"
      className={`rounded-xl border border-amber-200 bg-amber-50 text-amber-800 ${compacto ? 'px-3 py-2' : 'px-4 py-3'}`}>
      <p className="flex items-start gap-2 text-sm font-body font-semibold">
        <CalendarX size={16} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0"/>
        {en ? 'Online bookings are temporarily unavailable.' : 'Reservas online temporariamente indisponíveis.'}
      </p>
      {!compacto && (
        <p className="mt-1 text-xs font-body text-amber-700">
          {en ? 'Please contact the operator to book' : 'Contacte o operador para reservar'}
          {contactos.length > 0 && ': '}
          {contactos.map((c, i) => (
            <span key={c.href}>{i > 0 && ' · '}<a href={c.href} className="font-semibold underline underline-offset-2">{c.texto}</a></span>
          ))}
          {contactos.length === 0 && '.'}
        </p>
      )}
    </div>
  );
}
