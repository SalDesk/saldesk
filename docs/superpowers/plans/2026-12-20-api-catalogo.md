# API de catalogo — plano de implementacao

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rotas so de leitura `/api/v1/catalog/*` com chave por operador, gestao da chave na pagina Integracoes e documentacao em saldesk.cv/api.

**Architecture:** Logica pura em helpers (chave, formato das respostas), um middleware que resolve a chave para o operador, dois routers novos montados em `server.js`, um cartao no `Integrations.jsx`, uma pagina estatica no site. A reserva continua na pagina do servico que ja existe.

**Tech Stack:** Node/Express, Supabase (`supabaseAdmin`), jest; React 18 + vitest + Tailwind (estilo Mare); HTML estatico.

**Spec:** `docs/superpowers/specs/2026-12-20-api-catalogo-design.md`

## Global Constraints

- Ramo `feat/api-catalogo`. Nunca commit na main. Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Chave: `sdk_` + 40 caracteres base64url (`crypto.randomBytes(30).toString('base64url')`); na BD so `key_hash` (sha256 hex) e `key_last4`.
- Uma chave por operador (indice unico em `operator_id`).
- Ordem das verificacoes: chave (401 `INVALID_KEY`) -> plano activo (402 `PLAN_INACTIVE`, `isPlanActive`) -> Pro/Business (403 `PLAN_REQUIRED`) -> `onboarding_complete` (404 `NOT_FOUND`).
- Limites: 120 pedidos/min por chave (429 `RATE_LIMITED`); 30 respostas 401/min por IP.
- `last_used_at` escrito no maximo uma vez por minuto por chave.
- Taxa EUR/CVE 110.265. EUR com 2 casas, CVE com 0 casas. Preco "a partir de" = `base_price`, na moeda do operador.
- Unidade de preco por omissao (quando `price_unit` vazio): activity `per_person`, hotel `per_night`, rentacar `per_day`, restaurant `per_person`.
- Restaurante: so `unit_type` em `['menu_item','tasting_menu']`. Mesas nunca saem.
- Disponibilidade so para `operator_type === 'activity'`; outros: 422 `AVAILABILITY_NOT_SUPPORTED`.
- `modes` de `meta.tour_type`: `grupo` -> `['group']`, `privado` -> `['private']`, `ambos` -> `['group','private']`, vazio -> `['group']`.
- Campos internos que nunca saem: credenciais, plano, email, telefone, `ota_product_ids`, `conect_status`, `pricing_rules`, `page_config`, `price_private`, `price_tiers`, `time_slots`.
- Pedidos a API nao escrevem em `page_views`.
- Ordem dos servicos: `order('name')`, como `getOperador`.
- Links: `booking_url` = `${frontendBase()}/book/<slug>/servico/<id>`; `widget_url` = o mesmo + `?widget=1`. Operador: `/book/<slug>` e `?widget=1`.
- Textos do painel nas 4 linguas (pt, en, de, nl) e textos do site seguem o catalogo anti-IA; sem emojis; site segue `CLAUDE.md`.
- Escrever na BD de producao, aplicar a migracao e criar chaves de teste: pedir autorizacao ao dono no chat antes.

## Review Focus

1. Chave de um operador nunca da acesso a servico de outro operador (id de unidade alheio -> 404).
2. `description` que nao e JSON (texto simples antigo) ou JSON partido nao rebenta: `{ pt: texto, en: null }` ou `{ pt: null, en: null }`.
3. Operador CVE: `from_cve = base_price` e `from_eur = round2(base_price / 110.265)`; `base_price` null -> `null` nos dois.
4. Cabecalho `Authorization` ausente, sem `Bearer `, ou chave com espacos a volta -> 401, nunca 500.
5. Chave substituida: a antiga deixa de funcionar logo (o lookup e sempre pelo hash na BD, sem cache de chaves).

---

### Task 1: Migracao e helper da chave

**Files:**
- Create: `database/083_api_catalogo.sql`
- Create: `backend/src/helpers/chaveCatalogo.js`
- Test: `backend/src/__tests__/chaveCatalogo.test.js`

**Interfaces:**
- Produces: `gerarChave(): string`, `hashChave(chave: string): string` (sha256 hex), `ultimos4(chave: string): string`, `lerChaveDoCabecalho(header: string|undefined): string|null` (aceita `Bearer <chave>`, faz trim, devolve null se nao comecar por `sdk_`).

- [ ] **Step 1: Testes**
  - `gerarChave()` casa `/^sdk_[A-Za-z0-9_-]{40}$/` e duas chamadas dao valores diferentes.
  - `hashChave('sdk_x')` = sha256 hex de `'sdk_x'` (64 caracteres) e e determinista.
  - `ultimos4('sdk_abcd1234')` = `'1234'`.
  - `lerChaveDoCabecalho('Bearer  sdk_abc ')` = `'sdk_abc'`; `undefined`, `''`, `'Basic x'`, `'Bearer xyz'` -> `null`.
- [ ] **Step 2:** `cd backend && npx jest chaveCatalogo` -> FAIL (modulo nao existe).
- [ ] **Step 3:** Implementar com `crypto`.
- [ ] **Step 4:** Migracao `083_api_catalogo.sql`: tabela `operator_api_keys` como no spec (`id uuid primary key default gen_random_uuid()`, `operator_id` com `on delete cascade`, `key_hash text not null unique`, `key_last4 text not null`, `created_at timestamptz not null default now()`, `last_used_at timestamptz`), `create unique index ... on operator_api_keys(operator_id)`, `alter table ... enable row level security`, `revoke all on operator_api_keys from anon, authenticated`. Cabecalho com o que faz e como reverter (`drop table operator_api_keys;`), no estilo da 080. Em `begin; ... commit;`.
- [ ] **Step 5:** `npx jest chaveCatalogo` -> PASS. Commit.

### Task 2: Formato das respostas

**Files:**
- Create: `backend/src/helpers/catalogoFormato.js`
- Test: `backend/src/__tests__/catalogoFormato.test.js`

**Interfaces:**
- Consumes: `parseUnitMeta` de `helpers/bookingHelpers`.
- Produces:
  - `TIPOS_RESTAURANTE = ['menu_item','tasting_menu']`
  - `servicoVisivel(unit, operatorType): boolean`
  - `formatarOperador(operator, base: string): object` -> `{ slug, name, tagline, logo_url, operator_type, currency, island: { name, slug } | null, booking_url, widget_url }`, `name = business_name || name`.
  - `formatarServico(unit, operator, base: string): object` com os campos do spec: `id, name: { pt, en }, category, description: { pt, en }, images, price: { from_eur, from_cve, unit }, modes, duration_minutes, capacity, languages, difficulty, included_items, important_info, stops, location, amenities, menu_category, booking_url, widget_url, availability, updated_at`.
  - `modosDoServico(meta): string[]`

  Decisao (ruling do plano): `name` sai como `{ pt: unit.name, en: meta.name_en || null }`, porque o meta guarda `name_en` (lido em `ServiceDetail.jsx`); o spec so falava de `description` em duas linguas.
  `category`: restaurante -> null (usa `menu_category = meta.category || null`); outros -> `unit_type`.
  `duration_minutes`: coluna, senao `meta.duration` se for numero, senao null.
  `languages`: `meta.languages` se lista nao vazia, senao `languages_offered`, senao `[]`.
  `stops`: `[{ name, description: { pt: desc, en: desc_en || null }, location }]`; `location` null se lat/lng ausentes ou ambos 0.
  `amenities`: so hotel (`meta.amenities` filtrado), senao `[]`. `difficulty`/`important_info`: so activity, senao null. `modes`: activity -> `modosDoServico`, outros -> `[]`.
  `availability`: `operator.operator_type === 'activity'`.

- [ ] **Step 1: Testes** (uma unidade de exemplo por tipo, `base = 'https://app.saldesk.cv'`)
  - activity EUR, `base_price: 35`, `tour_type: 'ambos'`: `price` = `{ from_eur: 35, from_cve: 3859, unit: 'per_person' }`, `modes` = `['group','private']`, `booking_url` = `'https://app.saldesk.cv/book/zy-tours/servico/u1'`, `widget_url` termina em `?widget=1`.
  - operador CVE, `base_price: 3190`: `from_cve: 3190`, `from_eur: 28.93`.
  - `base_price: null` -> `from_eur: null, from_cve: null`.
  - descricao texto simples `'Passeio'` -> `{ pt: 'Passeio', en: null }`; JSON partido `'{x'` -> `{ pt: null, en: null }`.
  - paragem com `lat: 0, lng: 0` -> `location: null`; com `16.61/-22.90` -> `{ lat: 16.61, lng: -22.9 }`.
  - hotel sem `price_unit` -> `unit: 'per_night'`, `modes: []`, `availability: false`, `amenities` = as do meta.
  - rentacar -> `unit: 'per_day'`.
  - restaurante: `servicoVisivel({ unit_type: 'Interior' }, 'restaurant')` = false; `menu_item` = true; `menu_category` vem do meta.
  - resposta nunca tem as chaves `pricing_rules`, `ota_product_ids`, `conect_status`, `price_private`, `price_tiers`, `time_slots` (verificar `Object.keys` em profundidade num servico com esses campos no meta).
  - `formatarOperador` com `business_name` usa-o em `name`; `island` null quando o operador nao tem.
- [ ] **Step 2:** `npx jest catalogoFormato` -> FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx jest catalogoFormato` -> PASS. Commit.

### Task 3: Middleware da chave e limites

**Files:**
- Create: `backend/src/middleware/requireCatalogKey.js`
- Test: `backend/src/__tests__/requireCatalogKey.test.js`

**Interfaces:**
- Consumes: `lerChaveDoCabecalho`, `hashChave` (Task 1); `isPlanActive` (`helpers/planoActivo`); `NIVEL_PLANO` igual ao de `requirePlano.js` (exportar de la, sem duplicar).
- Produces: middleware `requireCatalogKey(req, res, next)` que poe `req.catalogOperator` (linha de `operators` com `id, name, business_name, slug, tagline, logo_url, operator_type, currency, onboarding_complete, plan, plan_status, trial_ends_at, plan_paid_until, islands(name, slug)`) e `req.catalogKeyId`; e `limiteCatalogo` (express-rate-limit, 120/min, `keyGenerator` = hash da chave) e `limiteChaveErrada` (30/min por IP, so conta respostas 401: `skipSuccessfulRequests` com `requestWasSuccessful: (req, res) => res.statusCode !== 401`). Seguir o estilo de `middleware/rateLimiters.js` (mensagens `{ error, code: 'RATE_LIMITED' }`).
- Lookup: `operator_api_keys` por `key_hash` -> `operator_id` -> `operators`. Actualiza `last_used_at` se a ultima escrita em memoria (Map por id) tiver mais de 60 s; a escrita nao espera nem rebenta o pedido.

- [ ] **Step 1: Testes** (supabase simulado como em `definicoesContaPagamentos.test.js`)
  - sem cabecalho -> 401 `INVALID_KEY`; hash desconhecido -> 401.
  - chave valida, plano `trial` expirado -> 402 `PLAN_INACTIVE`.
  - chave valida, plano `starter` activo -> 403 `PLAN_REQUIRED`.
  - `onboarding_complete: false` -> 404 `NOT_FOUND`.
  - chave valida, `business` activo -> `next()` chamado sem argumentos e `req.catalogOperator.id` certo.
  - duas chamadas seguidas com a mesma chave -> um so `update` de `last_used_at`.
- [ ] **Step 2:** `npx jest requireCatalogKey` -> FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** PASS. Commit.

### Task 4: Rotas do catalogo

**Files:**
- Create: `backend/src/routes/catalog.js`
- Modify: `backend/server.js` (montar `app.use('/api/v1/catalog', catalogRoutes)` junto das outras)
- Test: `backend/src/__tests__/catalogRotas.test.js`

**Interfaces:**
- Consumes: Tasks 2 e 3; `diasLivresDoMes`, `parseUnitMeta` (`helpers/bookingHelpers`); `frontendBase` (`utils/urls`).
- Produces: `GET /operator`, `GET /services`, `GET /services/:id`, `GET /services/:id/availability`. Ordem no router: `limiteChaveErrada`, `requireCatalogKey`, `limiteCatalogo`, rota.
- Unidades: `select('id, name, description, unit_type, base_price, price_unit, duration_minutes, capacity, images, languages_offered, lat, lng, updated_at')`, `.eq('operator_id', req.catalogOperator.id).eq('status','active').order('name')`, depois `filter(servicoVisivel)`.
- Disponibilidade: `month` `^\d{4}-(0[1-9]|1[0-2])$` senao 400 `INVALID_MONTH`; `pax` inteiro >= 1 senao 1; `mode` em `modes` do servico senao 400 `INVALID_MODE` (omissao: `modes[0]`); `group` -> `per_person`; chama `diasLivresDoMes(supabaseAdmin, unit, meta, { month, pax, mode, agora: new Date() })` e responde `{ data: { month, days } }` com `days` = chaves verdadeiras de `resultado.days`, ordenadas.

- [ ] **Step 1: Testes** (handlers via `router.stack`, `req.catalogOperator` preenchido)
  - `/services` de um restaurante com 1 mesa e 1 prato devolve so o prato.
  - `/services/:id` com id de outro operador (a query filtra por `operator_id` e nao encontra) -> 404 `NOT_FOUND`; servico inactivo -> 404.
  - `/services/:id/availability` num hotel -> 422 `AVAILABILITY_NOT_SUPPORTED`.
  - `month=2026-13` -> 400 `INVALID_MONTH`; `mode=private` num servico so `grupo` -> 400 `INVALID_MODE`.
  - disponibilidade valida: `diasLivresDoMes` (mock) recebe `mode: 'per_person'` e `pax: 2`; resposta `{ month: '2027-01', days: ['2027-01-03','2027-01-10'] }` a partir de `{ days: { '2027-01-10': true, '2027-01-03': true } }`.
  - nenhuma rota chama `from('page_views')`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar e montar. **Step 4:** `npx jest catalogRotas` PASS e `npx jest --silent` todo verde. Commit.

### Task 5: Rotas de gestao da chave

**Files:**
- Create: `backend/src/routes/catalogKeys.js`
- Modify: `backend/server.js` (`app.use('/api/v1/catalog-keys', catalogKeysRoutes)`)
- Test: `backend/src/__tests__/catalogKeysRotas.test.js`

**Interfaces:**
- Consumes: Task 1; middlewares `auth`, `requireOperator`, `requirePlanActive`, `requirePlano('pro')`.
- Produces: `GET /` -> `{ data: { exists, last4, created_at, last_used_at } }` (`exists: false` e o resto null sem chave); `POST /` -> apaga a linha do operador (se houver) e insere nova; 201 `{ data: { key, last4, created_at } }`; `DELETE /` -> 200 `{ data: { deleted: true } }`.

- [ ] **Step 1: Testes**
  - `GET` nunca tem a propriedade `key` nem `key_hash`.
  - `POST` devolve `key` que casa `/^sdk_/`, e o `insert` recebe `key_hash = hashChave(key)` e nao recebe a chave em claro.
  - `POST` quando ja ha chave: `delete` por `operator_id` antes do `insert`.
  - erro da BD no insert -> `next(err)`, nunca 201.
  - a pilha da rota inclui `requirePlano` (o router exporta a ordem `auth, requireOperator, requirePlanActive, requirePlano('pro')`; testar que um operador `starter` leva 403 chamando a pilha toda com `auth`/`requireOperator`/`requirePlanActive` simulados como `next`).
- [ ] **Step 2:** FAIL. **Step 3:** Implementar e montar. **Step 4:** PASS e suite toda verde. Commit.

### Task 6: Cartao na pagina Integracoes

**Files:**
- Create: `frontend/src/services/catalogKeysService.js` (`obterChave()`, `criarChave()`, `apagarChave()` com `api` de `services/api`, devolvendo `r.data.data`)
- Create: `frontend/src/pages/integrations/CatalogoApiCard.jsx`
- Modify: `frontend/src/pages/Integrations.jsx` (cartao abaixo do da GetYourGuide)
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (chaves em `integrationsPage.catalogApi.*`; editar com `python -X utf8`, `newline=''`, substituicao de texto; validar com `json.loads`)
- Test: `frontend/src/__tests__/CatalogoApiCard.test.jsx`

**Interfaces:**
- Consumes: Task 5 (rotas e formato).
- Textos pt (exactos): titulo "API de catálogo"; texto "Para sites com servidor próprio. O site mostra os seus serviços e o botão Reservar abre a SalDesk."; link "Documentação"; estado "Chave activa", "criada a {{date}}", "último uso {{when}}", "ainda não usada"; botoes "Criar chave", "Criar chave nova", "Apagar chave", "Copiar"; aviso "Guarde a chave agora. Não volta a aparecer."; confirmacao "O site que usa a chave actual deixa de funcionar. Continuar?". en/de/nl traduzidos no mesmo tom. Link da documentacao: `https://saldesk.cv/api`.
- Estilo: igual aos cartoes existentes de `Integrations.jsx`; botoes com `min-h-11 md:min-h-8`; confirmacao com o componente de confirmacao ja usado no painel (procurar `ConfirmDialog`/`confirmar` em `components/shared`), nunca `window.confirm`.

- [ ] **Step 1: Testes**
  - sem chave: mostra "Criar chave" e nao mostra "Apagar chave".
  - com chave: mostra `sdk_••••a1b2` e a data.
  - criar: depois do clique mostra a chave devolvida e o aviso; ao recarregar o estado (novo `obterChave`) a chave em claro desaparece.
  - "Apagar chave" so chama `apagarChave` depois de confirmar.
  - `painelSemPortuguesFixo.test.js` e os testes de acentos continuam verdes.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** `npx vitest run` verde (ver os ficheiros de log como no resto do projecto) e `npm run build` OK. Commit.

### Task 7: Pagina de documentacao

**Files:**
- Create: `website/api.html`
- Modify: rodape das paginas do site que tem coluna de links (`index.html`, `sobre.html`, `planos.html`, `operadores.html`, `impacto.html`): link "Para programadores" / "For developers" -> `api.html`
- Test: `tests/website/api.test.js` (mesmo estilo de `tests/website/lugares.test.js`)

**Interfaces:**
- Consumes: formato das Tasks 2 e 4.
- Conteudo (spec, seccao Documentacao): o que faz e nao faz, como obter a chave (Integracoes, planos Pro e Business), cabecalho `Authorization: Bearer`, as 4 rotas com exemplo de resposta, codigos de erro (401, 402, 403, 404, 400, 422, 429), limite 120/min, tipos de operador e o que cada um devolve, exemplo PHP com cURL e cache de 10 minutos. Os exemplos usam dados reais da Zy Tours encurtados, preenchidos na Task 8 depois do teste ao vivo (ate la, exemplos com os mesmos campos e valores ficticios marcados `exemplo`).

- [ ] **Step 1: Teste** — `api.html` existe, tem `data-lang`/classes `pt` e `en` em todos os titulos, menciona as 4 rotas e os 7 codigos de erro, nao tem emojis (mesma regex dos outros testes do site), e cada rodape alterado tem `href="api.html"`.
- [ ] **Step 2:** FAIL. **Step 3:** Escrever a pagina com os tokens do `CLAUDE.md`. **Step 4:** PASS. Commit.

### Task 8: Implantar e testar ao vivo (pede autorizacao)

- [ ] Juntar `feat/api-catalogo` a main (`--no-ff`), correr jest e vitest, `npm run build`.
- [ ] **Pedir autorizacao** e aplicar `083_api_catalogo.sql` em producao; confirmar a tabela com `information_schema`.
- [ ] Implantar o servidor (script `impl_srv_base.sh`, etiqueta nova), a app (rsync do dist) e o site (`api.html` e rodapes). Backups como nas implantacoes anteriores.
- [ ] **Pedir autorizacao** para chaves temporarias na Zy Tours e nas contas Sal Hotel Demo, Sal Rent-a-Car Demo e Sal Restaurante Demo (ver o plano de cada uma antes; Starter ou parada -> dizer ao dono). Gerar a chave localmente, inserir so o hash.
- [ ] `curl` as 4 rotas: Zy Tours 9 servicos, precos iguais aos da pagina publica, links abrem a pagina certa; hotel so quartos (`per_night`), rent-a-car `per_day`, restaurante so pratos; disponibilidade num hotel -> 422; chave errada -> 401; nenhuma linha nova em `page_views` desses operadores.
- [ ] Trocar os exemplos da `api.html` por respostas reais encurtadas da Zy Tours; implantar o site de novo.
- [ ] Apagar as linhas de chave de teste e confirmar 401 com as chaves apagadas.
- [ ] Empurrar a main. Actualizar a memoria.
