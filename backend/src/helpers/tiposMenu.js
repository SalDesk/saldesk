/* Pratos e menus de degustacao do restaurante sao guardados como "units" do operador, mas nao
   sao mesas nem servicos reservaveis: ficam fora do calendario, da ocupacao e das listas por
   servico. */
const TIPOS_MENU = ['menu_item', 'tasting_menu'];

function eTipoMenu(unitType) {
  return TIPOS_MENU.includes(unitType);
}

function semItensDoMenu(unidades) {
  return (unidades || []).filter((u) => !eTipoMenu(u.unit_type));
}

module.exports = { TIPOS_MENU, eTipoMenu, semItensDoMenu };
