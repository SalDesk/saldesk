# API de catalogo para sites proprios (desenho)

Data: 2026-12-20. Aprovado em conversa pelo dono: opcao A (rotas novas e fixas com chave por operador), sites com
servidor proprio, planos Pro e Business, todos os tipos de operador (actividades, hotel, rent-a-car, restaurante),
Zy Tours como operador de teste. O que esta marcado "minha escolha" e
proposta minha, ainda nao confirmada pelo dono.

## Intencao

Hoje um operador so pode pôr as reservas no site dele com o widget (iframe de `app.saldesk.cv/book/<slug>?widget=1`)
ou com o link da pagina de reservas. Os sites feitos por programadores (os da Wandr primeiro) querem mostrar os
servicos com o desenho do proprio site e ter esse conteudo indexado pelo Google no dominio do operador.

A API de catalogo da ao servidor desse site os dados para montar a lista e a pagina de cada servico. A reserva e o
pagamento continuam na SalDesk: o botao "Reservar" do site leva a pagina do servico que ja existe
(`/book/<slug>/servico/<id>`), inteira ou dentro do widget.

## Objectivos

- Rotas so de leitura, com formato estavel e documentado, separadas das rotas internas `/public/...`.
- Uma chave por operador, criada e apagada pelo proprio operador na pagina Integracoes.
- Dados: operador, lista de servicos activos, um servico, dias com lugar num mes.
- Cada servico traz os dois links de reserva (pagina inteira e widget).
- Documentacao publica em `saldesk.cv/api` com exemplos de resposta e um exemplo em PHP.
- Testado de ponta a ponta com a Zy Tours.

## Fora do ambito (fica para depois)

- Criar reservas, cotar precos, vouchers ou pagamentos pela API.
- Chamadas a partir do navegador do visitante (CORS para dominios de operadores). Os sites chamam do seu servidor.
- Opcoes, escaloes de preco por grupo, suplemento de idioma, ofertas: a API so da o preco base ("a partir de").
- Horarios de um dia (slots) e disponibilidade de hoteis, rent-a-car e restaurantes (estes tipos entram so com o
  catalogo; a disponibilidade mensal fica so para actividades nesta fase).
- Varias chaves por operador, chaves com permissoes diferentes, webhooks.
- Plano Starter (continua so com o widget).

## Anti-objectivos

- Mudar o formato das rotas `/public/...` ou o comportamento da pagina de reservas e do widget.
- Expor campos internos: credenciais de pagamento, plano, email, telefone, notas, ids de OTA, `conect_status`,
  `pricing_rules`, `page_config`.
- Guardar a chave em claro na base de dados ou mostra-la mais do que uma vez.
- Contar os pedidos da API como visitas da pagina publica (`page_views`).
- Contactar a Zy Tours. O teste nao lhes envia nada e nao deixa chave nenhuma na conta deles.

## Abordagens consideradas

- **A. Rotas novas `/api/v1/catalog/...` com chave por operador (escolhida pelo dono).** Formato proprio e
  documentado, independente da pagina de reservas; chave pode ser desligada. Custa uma tabela nova e um ecra.
- B. Pedir chave nas rotas `/public/<slug>/...` existentes. Menos trabalho, mas prende os sites ao formato interno
  e expoe campos que nao deviam sair.
- C. Ficheiro de catalogo por operador, gerado de x em x minutos. Simples, mas sem disponibilidade ao minuto e sem
  forma de saber ou desligar quem usa.

## Desenho

### Chave

- Formato (minha escolha): `sdk_` seguido de 40 caracteres aleatorios base64url (`crypto.randomBytes(30)`).
- Base de dados: tabela nova `operator_api_keys` (migracao `083_api_catalogo.sql`):
  `id uuid pk`, `operator_id uuid not null references operators(id) on delete cascade`, `key_hash text not null unique`
  (sha256 em hex da chave), `key_last4 text not null`, `created_at timestamptz default now()`,
  `last_used_at timestamptz`. Indice unico em `operator_id`: uma chave por operador. Apagar a chave apaga a linha.
- A tabela nasce fechada a `anon` e `authenticated` (as default privileges da migracao 080 ja tratam disso; a
  migracao confirma com `revoke all ... from anon, authenticated` e liga RLS sem politicas, como as outras).
- Aplicar a migracao em producao precisa de autorizacao do dono no chat.
- A chave so aparece na resposta de criar. Depois o painel mostra so `sdk_••••<last4>`, a data de criacao e o
  ultimo uso.
- `last_used_at` actualiza no maximo uma vez por minuto por chave (sem escrita em cada pedido).

### Autenticacao e limites

- Cabecalho `Authorization: Bearer <chave>`. Comparacao pelo hash (sha256 da chave recebida, procura por `key_hash`).
- Respostas de erro, em JSON `{ error, code }` como o resto da API:
  - sem chave ou chave invalida: 401 `INVALID_KEY`;
  - plano inactivo (`isPlanActive` falso): 402 `PLAN_INACTIVE`;
  - plano Starter: 403 `PLAN_REQUIRED`;
  - operador sem onboarding completo: 404 `NOT_FOUND`;
  - limite: 429 `RATE_LIMITED`.
- Ordem das verificacoes: chave, plano activo, plano Pro/Business, onboarding completo.
- Limite (minha escolha): 120 pedidos por minuto por chave, com `express-rate-limit` e `keyGenerator` pelo hash. Em
  memoria chega: a API corre num so processo (pm2 `saldesk-api`, modo fork).
- Chaves erradas (minha escolha): no maximo 30 respostas 401 por minuto por IP, contra tentativas as cegas.
- Rotas montadas em `server.js` como `/api/v1/catalog`, sem `auth` de sessao. CORS fica como esta.

### Tipos de operador (decisao do dono: todos)

O que conta como "servico" segue a regra que a pagina publica ja usa (`getUnit` em `publicController.js`):

- **Actividades:** todas as unidades activas. Com disponibilidade mensal.
- **Hotel:** os quartos (unidades activas). `price.unit` = `per_night`. Sem disponibilidade nesta fase.
- **Rent-a-car:** os veiculos (unidades activas). `price.unit` = `per_day`. Sem disponibilidade nesta fase.
- **Restaurante:** so pratos e menus de degustacao (`unit_type` `menu_item` ou `tasting_menu`), que sao os que tem
  pagina propria. As mesas nunca saem na API (a pagina publica tambem nunca as mostra como produto).
  `price.unit` = `per_person`; `category` = a categoria do menu (`meta.category`). O `booking_url` de um prato e a
  pagina do prato (`/book/<slug>/servico/<id>`), que ja tem o formulario de reserva de mesa.

Campos que so fazem sentido num tipo (`modes`, `stops`, `difficulty` nas actividades; comodidades `amenities` nos
quartos; categoria do menu nos pratos) vem vazios ou null nos outros. O construtor confirma em `ServiceDetail.jsx`
que campos do meta cada tipo mostra hoje e expoe esses, com nomes estaveis documentados por tipo.
O `price.unit` acima vale quando `price_unit` esta vazio; com valor, usa-se o `price_unit`.

### Rotas (todas GET, respostas em `{ data: ... }`)

1. `GET /api/v1/catalog/operator`
   `{ slug, name, tagline, logo_url, operator_type, currency, island: { name, slug }, booking_url, widget_url }`.
   `name` e `business_name || name`, como na pagina publica. `booking_url` = `<frontendBase>/book/<slug>`,
   `widget_url` = o mesmo com `?widget=1`.
2. `GET /api/v1/catalog/services`
   Lista dos servicos com `status = 'active'`, ordem igual a da pagina publica. Cada item no formato do ponto 3.
3. `GET /api/v1/catalog/services/:id`
   So servicos activos do operador da chave; outro id da 404 `NOT_FOUND`. Formato:
   ```
   {
     id, name, category,                 // category = unit_type
     description: { pt, en },            // meta.desc_pt / meta.desc_en; texto simples se description nao for JSON
     images: [url, ...],
     price: { from_eur, from_cve, unit },
     modes: ['group'] | ['private'] | ['group', 'private'],   // de meta.tour_type: grupo | privado | ambos
     duration_minutes, capacity,
     languages: [...],                   // meta.languages, ou languages_offered
     difficulty, included_items, important_info, stops,   // do meta, null/[] quando faltam
     location: { lat, lng } | null,      // colunas units.lat/lng; null quando vazias ou 0,0
     booking_url,                        // <frontendBase>/book/<slug>/servico/<id>
     widget_url,                         // o mesmo com ?widget=1
     availability: true|false,           // true so para operadores de actividades
     amenities: [...],                   // quartos de hotel; [] nos outros
     menu_category,                      // pratos de restaurante; null nos outros
     updated_at
   }
   ```
   Precos: `base_price` esta na moeda do operador. `from_eur`/`from_cve` usam a taxa 110.265, como
   `PublicBooking.jsx` (se a moeda for CVE, `from_cve = base_price` e `from_eur = base_price / 110.265`), arredondados
   a 2 casas (EUR) e a 0 casas (CVE). `unit` = `price_unit` ou `per_person` quando vazio. O preco "a partir de" e
   sempre `base_price`, o mesmo que o cartao da pagina publica mostra.
   `modes` vem de `meta.tour_type` (`TourForm.jsx`): `grupo` -> `['group']`, `privado` -> `['private']`,
   `ambos` -> `['group','private']`; sem valor -> `['group']`.
   Campos do meta (formatos confirmados na BD com a Zy Tours): `languages` (lista de codigos, ex. `["PT","EN"]`;
   se vazia usa `languages_offered`), `included_items` (lista de textos), `important_info` (texto), `difficulty`
   (texto), `stops` (lista de objectos `{ name, desc, desc_en, lat, lng }`; a API devolve
   `{ name, description: { pt, en }, location }`, com `location` null quando falta ou e 0,0). O construtor confirma
   em `PublicBooking.jsx`/`ServiceDetail.jsx` como estes campos sao lidos hoje e segue a mesma leitura.
   `images`: a coluna ja guarda URLs absolutos (`https://api.saldesk.cv/uploads/...`); devolver como estao, todas.
4. `GET /api/v1/catalog/services/:id/availability?month=YYYY-MM&pax=N`
   So operadores de actividades; outros tipos: 422 `AVAILABILITY_NOT_SUPPORTED`. Reutiliza `diasLivresDoMes` (mesmas regras de `getAvailabilityMonth`). Parametro `mode=group|private`; por omissao
   o primeiro de `modes`; um modo que o servico nao tem da 400 `INVALID_MODE`. `group` -> `per_person`,
   `private` -> `private` em `diasLivresDoMes`. Resposta: `{ month, days: ['YYYY-MM-DD', ...] }` (lista em vez do objecto interno).
   Mes invalido: 400 `INVALID_MONTH`; `pax` invalido ou ausente vale 1.

Os pedidos a API nao escrevem em `page_views`. As visitas que vierem pelos links continuam a ser contadas pela
pagina de reservas, como hoje.

### Rotas de gestao da chave (sessao do operador, dono da conta)

- `GET /api/v1/catalog-keys` -> `{ data: { exists, last4, created_at, last_used_at } }`
- `POST /api/v1/catalog-keys` -> cria ou substitui; devolve a chave em claro uma vez: `{ data: { key, last4, created_at } }`
- `DELETE /api/v1/catalog-keys` -> apaga.
- Protegidas por `auth`, `requireOperator`, `requirePlanActive` e `requirePlano('pro')`. Colaboradores nao gerem a
  chave (minha escolha: so o dono da conta). `requireOperator` ja garante isso: a sessao de um colaborador tem
  `req.staff` e `req.operator` vazio.

### Ecra (pagina Integracoes)

Cartao novo "API de catalogo", abaixo do da GetYourGuide, no estilo Mare dos outros cartoes.

```
API de catalogo
Para sites com servidor proprio. Documentacao: saldesk.cv/api
Chave activa · sdk_••••a1b2 · criada a 20/12/2026 · ultimo uso ha 3 min
[ Criar chave nova ]  [ Apagar chave ]
```

- Sem chave: texto curto e botao "Criar chave".
- Depois de criar: a chave aparece numa caixa com botao Copiar e o aviso "Guarde-a agora. Nao volta a aparecer."
- "Criar chave nova" e "Apagar chave" pedem confirmacao ("O site que usa a chave actual deixa de funcionar.").
- Textos nas 4 linguas (pt, en, de, nl), seguindo o catalogo anti-IA.
- O Starter nao ve o cartao: a pagina Integracoes inteira ja esta atras de `PlanGuard plan="pro"`.

### Documentacao (`website/api.html`)

- Pagina do site estatico, bilingue PT/EN com `data-lang`, sem links no menu principal (minha escolha: ligada a
  partir do cartao na app e do rodape "Para programadores").
- Conteudo: o que a API faz e nao faz, como obter a chave, cabecalho, as 4 rotas com exemplo de resposta real
  (dados da Zy Tours com textos encurtados), codigos de erro, limite, e um exemplo em PHP (cURL) com cache de 10
  minutos sugerida no lado do site.
- Segue as regras do `CLAUDE.md` do site (sem emojis, SVG inline, sem frameworks).

### Teste com a Zy Tours e as contas de demonstracao

1. Depois de implantado, gerar uma chave localmente e inserir so o hash em `operator_api_keys` para a Zy Tours
   (escrita na BD de producao: o dono autorizou "usar a Zy Tours como teste"; confirmar na hora).
2. Chamar as 4 rotas com `curl` contra `api.saldesk.cv` e comparar com o que a pagina de reservas da Zy Tours mostra
   (9 servicos, precos, links que abrem a pagina certa).
3. Repetir a leitura do catalogo nas contas de demonstracao Sal Hotel Demo, Sal Rent-a-Car Demo e Sal Restaurante
   Demo (chave temporaria em cada uma, apagada no fim): quartos, veiculos e so pratos (nenhuma mesa).
   Confirmar o plano de cada conta antes; se estiverem em Starter ou paradas, dizer ao dono em vez de mudar o plano.
4. Confirmar 401 com chave errada e que nao apareceram linhas novas em `page_views`.
5. Apagar as linhas das chaves no fim e confirmar que a chave deixa de funcionar.

## Testes automaticos

- Servidor (jest): chave valida/invalida, plano Starter, plano inactivo, servico de outro operador, servico inactivo,
  campos internos ausentes da resposta, conversao EUR/CVE nas duas moedas, descricao JSON e texto simples,
  disponibilidade so para actividades, restaurante sem mesas e com pratos, unidades por tipo (noite/dia/pessoa),
  limite de pedidos, gestao da chave (criar devolve em claro uma vez, GET nunca
  devolve a chave, criar de novo invalida a anterior, apagar).
- Ecra (vitest): cartao sem chave, com chave, chave mostrada uma vez, confirmacoes.

## Deixado ao construtor

- Nomes dos ficheiros (proposta: `backend/src/routes/catalog.js`, `backend/src/routes/catalogKeys.js`,
  `backend/src/helpers/catalogoFormato.js`).
- Valores exactos de `tour_type` que significam "privado" (ver o formulario do servico).
- Ordem dos servicos (igual a da pagina publica).
- Textos exactos do cartao e da documentacao, dentro do catalogo anti-IA.
