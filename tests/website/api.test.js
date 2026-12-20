/* Pagina de documentacao da API de catalogo (website/api.html) e ligacoes nos rodapes.
   Correr com: node --test tests/website/ */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '..', '..', 'website');
const ler = (f) => fs.readFileSync(path.join(SITE, f), 'utf8');
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;

test('api_html_existe_e_e_bilingue', () => {
  const h = ler('api.html');
  assert.match(h, /<html lang="pt" data-lang="pt">/);
  const titulos = h.match(/<h[12][^>]*>/g) || [];
  assert.ok(titulos.length >= 8, 'tem titulos');
  for (const t of titulos) assert.match(t, /class="[^"]*\b(pt|en)\b/, `titulo sem lingua: ${t}`);
  assert.ok((h.match(/class="[^"]*\bpt\b/g) || []).length === (h.match(/class="[^"]*\ben\b/g) || []).length,
    'cada bloco pt tem o seu en');
});

test('api_html_documenta_as_4_rotas_e_os_7_codigos', () => {
  const h = ler('api.html');
  ['/catalog/operator', '/catalog/services', '/catalog/services/{id}', '/catalog/services/{id}/availability']
    .forEach((r) => assert.ok(h.includes(r), `falta a rota ${r}`));
  ['401', '402', '403', '404', '400', '422', '429']
    .forEach((c) => assert.ok(h.includes(c), `falta o codigo ${c}`));
  ['INVALID_KEY', 'PLAN_INACTIVE', 'PLAN_REQUIRED', 'NOT_FOUND', 'INVALID_MONTH', 'INVALID_MODE', 'AVAILABILITY_NOT_SUPPORTED', 'RATE_LIMITED']
    .forEach((c) => assert.ok(h.includes(c), `falta ${c}`));
  assert.ok(h.includes('Authorization: Bearer'));
  assert.ok(h.includes('https://api.saldesk.cv/api/v1/catalog'));
});

test('api_html_sem_emojis_nem_icones_externos', () => {
  const h = ler('api.html');
  assert.ok(!EMOJI.test(h), 'tem emoji');
  assert.ok(!/font-awesome|heroicons|bootstrap|tailwind|jquery/i.test(h));
});

test('rodapes_com_coluna_de_links_levam_a_api', () => {
  for (const f of ['index.html', 'sobre.html', 'planos.html', 'operadores.html']) {
    const h = ler(f);
    const rodape = h.slice(h.lastIndexOf('<footer'));
    assert.match(rodape, /href="\/api\.html"/, `${f} sem ligacao`);
    assert.ok(/Para programadores/.test(rodape) && /For developers/.test(rodape), `${f} sem texto pt/en`);
  }
});

test('api_html_lista_as_unidades_de_preco_e_o_php_nao_repete_pedidos_falhados', () => {
  const h = ler('api.html');
  ['per_person', 'per_night', 'per_day', 'per_hour'].forEach((u) => assert.ok(h.includes(u), `falta ${u}`));
  assert.ok(h.includes('touch($cacheFile)'), 'o PHP deve adiar o pedido seguinte quando a API falha');
  assert.ok(/\?: \[\]/.test(h), 'cache corrompida nao pode dar aviso no foreach');
});

