/* Pratos e menus de degustacao do Menu Digital sao guardados como "units" do restaurante, mas
   nao sao servicos reservaveis: ficam fora das listas de servicos (vouchers, concorrencia...). */
export const TIPOS_MENU = ['menu_item', 'tasting_menu'];

export function eItemDoMenu(unit) {
  return TIPOS_MENU.includes(unit?.unit_type);
}

export function semItensDoMenu(units) {
  return (units || []).filter(u => !eItemDoMenu(u));
}

/* Unidades que o formulario de reserva oferece (Reservas e Calendario) */
export function unidadesParaReserva(units, tipoOperador) {
  return (tipoOperador === 'restaurant' ? semItensDoMenu(units) : (units || [])).filter(u => u.status === 'active');
}
