/* Filtro .or com texto livre: virgulas, parenteses e aspas do utilizador nao podem partir o filtro do PostgREST */
const { filtroOrIlike } = require('../helpers/pesquisaTexto');

describe('filtroOrIlike', () => {
  it('poe cada valor entre aspas, com o texto todo', () => {
    expect(filtroOrIlike(['name', 'email'], 'Silva, Ana'))
      .toBe('name.ilike."%Silva, Ana%",email.ilike."%Silva, Ana%"');
  });

  it('parenteses e pontos ficam dentro das aspas', () => {
    expect(filtroOrIlike(['name'], 'Hotel (Sal).cv')).toBe('name.ilike."%Hotel (Sal).cv%"');
  });

  it('escapa aspas e barras invertidas', () => {
    expect(filtroOrIlike(['name'], 'O "Morabeza" \\ x')).toBe('name.ilike."%O \\"Morabeza\\" \\\\ x%"');
  });

  it('tira os espacos das pontas', () => {
    expect(filtroOrIlike(['name'], '  Ana  ')).toBe('name.ilike."%Ana%"');
  });
});
