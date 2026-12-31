/* O site publico guardava o idioma com um nome diferente em cada pagina: quem escolhia ingles voltava ao
   portugues ao mudar de pagina. Todas as paginas com botao de idioma usam a mesma chave, 'sd-lang'. */
const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '../../../website');
const PAGINAS = ['index.html', 'operadores.html', 'planos.html', 'sobre.html', 'termos.html', 'api.html', 'impacto.html', 'discover/index.html', 'discover/ponto.html'];

it.each(PAGINAS)('%s le e guarda o idioma em sd-lang', (pagina) => {
  const html = fs.readFileSync(path.join(SITE, pagina), 'utf-8');
  expect(html).toMatch(/localStorage\.getItem\('sd-lang'\)/);
  expect([...html.matchAll(/localStorage\.setItem\('([^']*lang)'/g)].map((m) => m[1])).toEqual(['sd-lang']);
});
