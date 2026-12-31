/* Um passo da coluna de reserva: numero, titulo e conteudo. Com id, o passo pode receber o foco
   (irParaReserva); idTitulo serve para dar nome a um grupo de opcoes. */
export default function Passo({ numero, titulo, id, idTitulo, children }) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="space-y-3 scroll-mt-20 focus:outline-none">
      <h3 id={idTitulo} className="flex items-center gap-2 font-display font-bold text-sm text-n-900">
        <span aria-hidden="true" className="w-6 h-6 rounded-full bg-brand-700 text-white text-xs flex items-center justify-center shrink-0">{numero}</span>
        {titulo}
      </h3>
      {children}
    </section>
  );
}
