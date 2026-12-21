# Excursões, Fase 1 (saídas e pickup): plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIO: superpowers:subagent-driven-development ou superpowers:executing-plans, tarefa a tarefa. Os passos usam caixas (`- [ ]`).

**Objectivo:** cada actividade pode ligar "saídas" (actividade + data + hora com capacidade e estado próprios) e locais de pickup com preço, hora de recolha e quota. Todos os canais respeitam as mesmas vagas, e a base de dados recusa o overbooking.

**Arquitectura:** a migração 085 já põe as regras de lugares na BD (gatilhos com `FOR UPDATE` na saída). O backend ganha um módulo `helpers/saidas.js`: criar a saída quando é precisa, aplicar capacidade e estado às vagas, pickups e preço do pickup, traduzir os erros da BD. Os canais existentes (página pública, painel, Beach Seller, GYG, Parcerias) passam a usá-lo. Ficam também corrigidos os erros 1, 2, 3, 4 e 12 do diagnóstico.

**Tecnologia:** Node/Express + supabase-js (jest); React 18 + Vite + Tailwind (vitest); lucide-react; i18n próprio (`frontend/src/i18n/{pt,en,de,nl}.json`).

**Spec:** `docs/excursoes/2026-12-21-fase0-diagnostico.md` (secções 2, 3 e 4/Fase 1), mais as decisões do dono:
1. Actividades ficam como hoje até o operador ligar as saídas nelas.
2. Pickup: por pessoa nos passeios em grupo, por viatura nos privados.
3. Testes contra o projecto Supabase `saldesk-testes`.
4. Erros que já existem: corrigir.

## Regras globais

- Nenhuma migração em produção sem aprovação do dono: mostrar o SQL e o plano de reversão primeiro. Até lá, a 085 só existe no `saldesk-testes`.
- Actividades sem `uses_departures` continuam a funcionar como hoje, com uma única excepção aprovada: o erro 1 (ver Tarefa 3).
- Preço, desconto e vagas calculados sempre no servidor. O total enviado pelo ecrã só é aceite quando vem do dono da conta (`req.operator`), nunca de colaboradores (`req.staff`).
- Isolamento: todas as leituras e escritas filtram por `operator_id`. As tabelas novas não dão acesso a `anon` nem a `authenticated`.
- Textos novos do painel nas 4 línguas (`pt`, `en`, `de`, `nl`); o teste `i18nParity` tem de continuar verde. A página pública mantém o padrão actual de PT/EN, mas num objecto `TEXTOS` no topo do componente, nunca espalhado pelo JSX.
- Mobile-first, sem emojis, ícones lucide-react com `strokeWidth={1.75}`. As opções avançadas (modo quota, minutos antes) ficam fechadas por omissão.
- Nenhuma dependência nova.
- Todo o texto visível segue o catálogo anti-IA (sem "experiência única", sem exclamações).
- Testes de BD em `backend/src/__tests__/bd/` (correm só com `backend/.env.test`). Os restantes testes seguem os padrões de mock já usados no ficheiro de teste vizinho.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Decisões tomadas neste plano (o dono pode corrigir)

- As saídas só podem ser ligadas em actividades com horários (`meta.time_slots`, pelo menos um). Sem hora, não há saída.
- O pickup é obrigatório quando a actividade tem pickups activos e não tem `meta.meeting_point`. Com ponto de encontro, o cliente pode escolher "Ponto de encontro" (sem pickup).
- Ofertas e vouchers não descontam o pickup: o pickup soma-se depois do desconto.
- Um passeio privado sem opção "por viatura" conta 1 viatura.
- Mudar a capacidade de um horário na ficha da actividade actualiza as saídas futuras que o operador não alterou à mão (`capacity_custom = false`). As que não podem baixar (já têm mais pessoas) ficam como estão e vêm num aviso.
- GYG a "mudar quantidade" de uma reserva existente: o novo retido fica sem `departure_id`, para não contar a reserva antiga e a nova em dobro. A conta real é feita pelo gatilho no `book`.
- Aviso à GYG: um só envio por actividade em cada 10 s; uma nova tentativa ao fim de 60 s se falhar; erros registados no log.

## Pontos de atenção na revisão

1. Reserva com saída a que o painel muda a data ou a hora: `departure_id` tem de passar para a saída nova. Se não passar, o gatilho recusa com `DEPARTURE_MISMATCH`. (teste na Tarefa 5)
2. GYG a mudar a quantidade de uma reserva confirmada numa saída quase cheia: não pode ser recusada por contar a reserva antiga e a nova. (teste na Tarefa 6)
3. Operador desliga `uses_departures` com reservas já ligadas a saídas: as reservas continuam visíveis e editáveis, e as vagas voltam à regra dos horários. (teste na Tarefa 8)
4. O operador muda `pickup_mode` da actividade depois de haver saídas criadas: as saídas futuras passam ao modo novo, as passadas ficam. (teste na Tarefa 8)
5. Colaborador (Beach Seller) envia `total_amount` inferior ao preço: a reserva fica com o preço do servidor. (teste na Tarefa 5)

---

### Tarefa 1: acertos na migração 085

**Ficheiros:**
- Modificar: `database/085_saidas_pickup.sql`
- Teste: `backend/src/__tests__/bd/saidasConcorrencia.test.js`

**Interfaces:**
- Produz: `departures.capacity_custom boolean not null default false`; `criar_reserva_parceiro(..., p_departure_id uuid default null)`, que grava `departure_id` na reserva do prestador.

- [ ] **Passo 1: testes que falham** em `saidasConcorrencia.test.js`:
  - `'saida nova tem capacity_custom falso'`: insere uma saída e espera `capacity_custom === false`.
  - `'reserva de parceiro numa saida cheia e recusada pela BD'`: cria dois operadores (vendedor com uma reserva `pending`, prestador com actividade e saída de capacidade 2 já com 2 pessoas). Chama `db.rpc('criar_reserva_parceiro', {..., p_capacity: 10, p_departure_id: saida})` e espera um erro com `DEPARTURE_FULL`.
- [ ] **Passo 2:** `cd backend && npx jest src/__tests__/bd/saidasConcorrencia.test.js`. Esperado: os dois testes novos falham (coluna e parâmetro inexistentes).
- [ ] **Passo 3: editar a 085.**
  - Na tabela `departures`, junta `capacity_custom boolean not null default false`.
  - Junta `drop function public.criar_reserva_parceiro(uuid, uuid, uuid, text, text, text, date, time, integer, integer, numeric, text, uuid, uuid, uuid, text, numeric, text, timestamptz)`.
  - Recria a função com o mesmo corpo e mais `p_departure_id uuid default null`. Esse parâmetro vai no `insert` como `departure_id`.
  - Repõe o `revoke` de `public, anon, authenticated` e o `grant` a `service_role`.
  - Na reversão, recria a função antiga a partir de `database/079_*.sql`.
- [ ] **Passo 4:** aplicar no `saldesk-testes` só a diferença (coluna e função), com `apply_migration` e o nome `085b_acertos`. Correr de novo. Esperado: 7/7 PASS.
- [ ] **Passo 5:** commit `feat(excursoes): 085 com capacity_custom e saida na reserva de parceiro`.

### Tarefa 2: módulo `helpers/saidas.js`

**Ficheiros:**
- Criar: `backend/src/helpers/saidas.js`
- Testes: `backend/src/__tests__/saidasHelpers.test.js` (funções puras); `backend/src/__tests__/bd/saidasHelpersBd.test.js` (funções com BD)

**Interfaces (produz):**
- `horaRecolha(startTime: string, minutesBefore: number) -> 'HH:MM'`: dá a volta à meia-noite.
- `precoPickup(unitPickup: {price}, { pessoas: number, privado: boolean, viaturas?: number }) -> number`: privado = `price × max(1, viaturas || 1)`; grupo = `price × pessoas`; arredondado a 2 casas.
- `capacidadeEfectiva(slot: {capacity}, saida?: {capacity, status}) -> { capacity: number, closed: boolean }`
- `saidasEmLote(supabase, unitId, dataInicio, dataFimExclusiva) -> { [date]: { ['HH:MM']: { id, capacity, status, pickup_mode, capacity_custom } } }`
- `obterOuCriarSaida(supabase, unit, meta, date, time) -> departure | null`: `null` quando `unit.uses_departures` é falso. Lança `{ code: 'INVALID_TIME_SLOT' }` sem horário correspondente. Cria com `capacity = slot.capacity` e `pickup_mode = unit.pickup_mode` (`upsert` com `onConflict: 'unit_id,date,start_time'` e `ignoreDuplicates`, depois `select`).
- `erroDeLugar(error) -> { status: 409, code, error, message_en } | null`: reconhece `DEPARTURE_FULL`, `PICKUP_FULL`, `DEPARTURE_CLOSED`, `DEPARTURE_MISMATCH` e `CAPACITY_BELOW_BOOKED` em `error.message`.
- `pickupsDaActividade(supabase, unitId, { saida?, startTime?, lang? }) -> [{ pickup_point_id, name, address, minutes_before, pickup_time, price, quota, remaining }]`:
  - só pickups activos de pontos activos, ordenados por `sort`;
  - `remaining` é `quota − pessoas desse pickup na saída` no modo quota com saída existente, `quota` no modo quota sem saída, e `null` no modo partilhado;
  - `name` é `name_en` quando `lang === 'en'` e existe; nos outros casos é `name_pt`.
- `resolverPickup(supabase, unit, meta, { pickupPointId, saida, startTime, pessoas, privado, viaturas }) -> { pickup: {pickup_point_id, pickup_name, pickup_time, pickup_price, pickup_total} | null, error?: {code} }`:
  - `INVALID_PICKUP` quando o ponto não é desta actividade ou está inactivo;
  - `PICKUP_REQUIRED` quando há pickups activos, não vem `pickupPointId` e não há `meta.meeting_point`.

- [ ] **Passo 1: testes puros.**
  - `horaRecolha('09:00', 30) === '08:30'`, `horaRecolha('00:15', 30) === '23:45'`, `horaRecolha('09:00:00', 0) === '09:00'`
  - `precoPickup({price: 5}, {pessoas: 3, privado: false}) === 15`, `precoPickup({price: 20}, {pessoas: 6, privado: true, viaturas: 2}) === 40`, `precoPickup({price: 20}, {pessoas: 6, privado: true}) === 20`
  - `capacidadeEfectiva({capacity: 10}) → {capacity: 10, closed: false}`, `capacidadeEfectiva({capacity: 10}, {capacity: 6, status: 'closed'}) → {capacity: 6, closed: true}`
  - `erroDeLugar({message: 'DEPARTURE_FULL'}).code === 'DEPARTURE_FULL'`, `erroDeLugar({message: 'x'}) === null`
- [ ] **Passo 2: testes de BD.**
  - `obterOuCriarSaida` chamada duas vezes em paralelo devolve o mesmo `id`.
  - Com `uses_departures = false` devolve `null`.
  - Uma hora fora dos horários lança `INVALID_TIME_SLOT`.
  - `pickupsDaActividade`, no modo quota com 2 de 3 lugares vendidos no Hotel A, devolve `remaining: 1` para o Hotel A.
  - `resolverPickup` com um ponto de outro operador devolve `INVALID_PICKUP`.
- [ ] **Passo 3:** correr os dois ficheiros. Esperado: FAIL (módulo inexistente).
- [ ] **Passo 4:** implementar `helpers/saidas.js`.
- [ ] **Passo 5:** correr os dois ficheiros e depois `npx jest`. Esperado: tudo PASS.
- [ ] **Passo 6:** commit `feat(excursoes): helpers de saidas e pickups`.

### Tarefa 3: vagas com saídas e regra de capacidade sem horários (erro 1)

**Ficheiros:**
- Modificar: `backend/src/helpers/bookingHelpers.js`, `backend/src/services/discoverCatalogService.js`
- Testes: `backend/src/__tests__/vagasSaidas.test.js`, mais os ficheiros existentes que cobrem `diasLivresDoMes` e `perdeuOLugar` (actualizar as expectativas da regra de um por dia)

**Interfaces:**
- Consome: `saidasEmLote` e `capacidadeEfectiva` (Tarefa 2).
- Produz (assinaturas mantidas):
  - `listarSlotsComDisponibilidade(...)`: cada slot ganha `closed: boolean`; a capacidade vem da saída se existir; uma saída fechada dá `remaining: 0` e `privateAvailable: false`.
  - `verificarDisponibilidadeSlot(...)`: usa a capacidade e o estado da saída se existir.
  - `diasLivresDoMes(...)`: aplica as saídas. Sem horários usa a regra nova.
  - `perdeuOLugar(supabase, reserva, { slotTime, capacidade })`: sem `slotTime` e com `capacidade > 0` usa a soma em vez de "qualquer reserva anterior".
  - Novo: `verificarLugarDia(supabase, unit, date, pessoas, privado, excluirReservaId = null) -> boolean`.
  - Novo: `ocupacaoDiasEmLote(supabase, unitId, dataInicio, dataFimExclusiva) -> { [date]: number | Infinity }`.

**Regra nova (sem horários):** ocupados = soma de `guests` das reservas activas do dia mais os retidos GYG válidos que cobrem o dia. Uma reserva ou retido privado conta `Infinity`. Uma reserva privada só cabe com 0 ocupados; uma em grupo cabe se `ocupados + pessoas ≤ units.capacity`. Com `units.capacity` vazio conta 1. Os dias bloqueados nunca têm lugar.

- [ ] **Passo 1: testes.**
  - `verificarLugarDia` com capacidade 10 e uma reserva de 4 aceita 6 e recusa 7.
  - Com uma reserva privada no dia recusa 1.
  - Privado com 1 pessoa já reservada é recusado.
  - `diasLivresDoMes` sem horários marca o dia livre com 4 de 10 ocupados e `pax = 6`, e ocupado com `pax = 7`.
  - Com horários e uma saída `closed` nesse dia e hora, o dia só é livre se outro horário tiver lugar.
  - `listarSlotsComDisponibilidade` com a saída a capacidade 6 e 2 ocupados devolve `remaining: 4`.
  - `perdeuOLugar` sem horário, capacidade 10, com 4 antes e esta de 6, devolve `false`; com esta de 7 devolve `true`.
  - O Discover (`discoverCatalogService`) mostra uma actividade sem horários com 4 de 10 ocupados como disponível nesse dia.
- [ ] **Passo 2:** correr. Esperado: FAIL nos testes da regra nova.
- [ ] **Passo 3: implementar.**
  - No Discover, para unidades de operadores `activity`, trocar "qualquer reserva bloqueia" por soma contra `units.capacity`, com privadas exclusivas. Os outros tipos ficam como estão.
- [ ] **Passo 4:** correr `npx jest`. Esperado: tudo PASS, com os testes antigos da regra de um por dia actualizados e cada mudança justificada no commit.
- [ ] **Passo 5:** commit `fix(actividades): vagas por capacidade sem horarios e saidas nas vagas`.

### Tarefa 4: página pública (pickups, cotação, reserva)

**Ficheiros:**
- Modificar: `backend/src/controllers/publicController.js`, `backend/src/routes/public.js`
- Teste: `backend/src/__tests__/publicSaidasPickup.test.js`

**Interfaces:**
- Consome: Tarefas 2 e 3.
- Produz:
  - `GET /api/v1/public/:slug/units/:unitId/pickups?date=YYYY-MM-DD&time=HH:MM&lang=pt|en` → `{ data: [...] }`, no formato de `pickupsDaActividade`, mais `price_basis: 'person' | 'vehicle'` (consoante o modo pedido em `mode`).
  - `GET .../quote` aceita `pickup` (id do ponto), `date` e `time`. Junta a linha `{ type: 'pickup', description: <nome>, quantity: <pessoas ou viaturas>, total }` depois do desconto. Os erros `PICKUP_REQUIRED` e `INVALID_PICKUP` vêm em `data.error`, como os outros erros da cotação.
  - `POST /:slug/reservations` aceita `pickup_point_id`:
    - com `uses_departures`, grava `departure_id`, `pickup_point_id`, `pickup_name`, `pickup_time`, `pickup_price` e `pickup_total`;
    - `total_price` inclui `pickup_total`;
    - os erros do gatilho passam por `erroDeLugar` e dão 409;
    - não faz `perdeuOLugar` quando há `departure_id`;
    - sem horários usa `verificarLugarDia`.
  - Sem `uses_departures`, o pickup é aceite na mesma (preço e cópias gravados, sem `departure_id`), e a quota não é verificada.

- [ ] **Passo 1: testes**, com o mock do supabase usado em `criarReservaRetencao.test.js`:
  - `'cotacao com pickup soma o pickup depois do desconto'`: voucher de 10 % em 2 × 40 e pickup de 5 por pessoa dão total 82 (72 + 10).
  - `'reserva com pickup grava as copias e o total'`.
  - `'reserva sem pickup numa actividade que o exige da 400 PICKUP_REQUIRED'`.
  - `'pickup de outro operador da 400 INVALID_PICKUP'`.
  - `'DEPARTURE_FULL do insert da 409 com message_en'`.
  - `'actividade sem horarios aceita a segunda familia no mesmo dia'` (erro 1).
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar. A rota `pickups` fica antes de `/:slug` em `routes/public.js`, como as outras de `units/:unitId`.
- [ ] **Passo 4:** correr `npx jest`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `feat(excursoes): pickup e saidas na reserva publica`.

### Tarefa 5: painel e Beach Seller no servidor (erro 3)

**Ficheiros:**
- Modificar: `backend/src/controllers/reservationsController.js`
- Teste: `backend/src/__tests__/reservasPainelSaidas.test.js`

**Interfaces:**
- Consome: Tarefas 2 e 3.
- Produz:
  - `POST /api/v1/reservations`:
    - aceita `pickup_point_id`;
    - `total_amount` só substitui o preço do servidor quando `req.operator` existe;
    - com `req.staff`, o total é sempre o do servidor (incluindo o pickup);
    - actividades com saídas gravam `departure_id` e as cópias do pickup;
    - actividades sem saídas (com ou sem horários) fazem `perdeuOLugar` depois de inserir: se perderam o lugar, apagam a reserva e devolvem 409 `UNAVAILABLE`;
    - sem horários usam `verificarLugarDia`.
  - `PUT /api/v1/reservations/:id` (mudança de data, hora ou pessoas numa actividade com saídas): obtém a saída nova com `obterOuCriarSaida` e grava o novo `departure_id`; os erros do gatilho passam por `erroDeLugar`.
  - O pickup não muda nesta rota. Mudar de pickup fica fora da Fase 1.

- [ ] **Passo 1: testes.**
  - `'colaborador com total_amount 10 fica com o preco do servidor'`.
  - `'dono com total_amount 10 fica com 10'`.
  - `'mudar a hora de uma reserva com saida grava o departure_id novo'`.
  - `'segunda reserva no ultimo lugar e desfeita pelo perdeuOLugar'`.
  - `'reserva do painel com pickup grava pickup_total no total'`.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** correr `npx jest`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `fix(reservas): preco do servidor para colaboradores e saidas no painel`.

### Tarefa 6: GYG (erros 1, 2 e 12, e saídas)

**Ficheiros:**
- Modificar: `backend/src/controllers/gygIntegratorController.js`, `backend/src/services/cronService.js`
- Testes: `backend/src/__tests__/gygSaidas.test.js`, `backend/src/__tests__/bd/gygRetidosBd.test.js`

**Interfaces:**
- Consome: Tarefas 2 e 3.
- Produz:
  - Retidos e reservas GYG gravam `check_out = check_in` (erro 2).
  - Sem horários: as vagas são `capacity − ocupados`, com `ocupacaoDiasEmLote` (erro 1), em `queryAvailability`, `notifyAvailabilityChanged` e `createReservation`.
  - Com horários: as vagas aplicam `saidasEmLote` (capacidade e fechadas a 0).
  - `createReservation` grava `departure_id` no retido quando a actividade usa saídas, excepto na mudança de quantidade (ver Decisões). `DEPARTURE_FULL` e `DEPARTURE_CLOSED` dão `NO_AVAILABILITY`.
  - `createBooking` grava `departure_id` (o da saída, também na mudança de quantidade) e `ota_hold_id: hold.id`. Os erros do gatilho dão `NO_AVAILABILITY`, com a reactivação da reserva antiga que já existe.
  - Novo em `cronService.js`: `expirarRetidosGyg() -> Promise<number>`, a cada 5 minutos. Passa a `expired` os retidos `held` com `expires_at < now()` e regista no log quantos mudaram e os erros. A corrida seguinte volta a tentar.

- [ ] **Passo 1: testes.**
  - `'retido grava check_out igual a check_in'`.
  - `'duas reservas GYG no mesmo dia em horarios diferentes sao aceites'` (BD).
  - `'actividade sem horarios anuncia capacidade menos ocupados'`.
  - `'saida fechada anuncia 0 vagas'`.
  - `'mudar quantidade de 3 para 4 numa saida de 4 e aceite'` (BD).
  - `'expirarRetidosGyg passa a expired so os vencidos'` (BD).
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** correr `npx jest`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `fix(gyg): saidas, vagas por capacidade, check_out no proprio dia e retidos expirados`.

### Tarefa 7: aviso de vagas à GYG em todos os canais (erro 4)

**Ficheiros:**
- Criar: `backend/src/services/gygAviso.js`
- Modificar: `publicController.js` (reserva criada; pagamento confirmado ou retido cancelado, onde já se trata a reserva), `reservationsController.js` (criar, actualizar, mudar estado, eliminar), `partnerBookingsController.js` (criar, cancelar), `cronService.js` (`expirarRetencoes`). A rota de saídas (Tarefa 8) liga-se ao `avisarGyg` na própria Tarefa 8.
- Teste: `backend/src/__tests__/gygAviso.test.js`

**Interfaces:**
- Produz `avisarGyg(unitId: string) -> void`. Não bloqueia. Junta os pedidos da mesma actividade numa janela de 10 s. Chama `notifyAvailabilityChanged`, que já sai sem fazer nada se a actividade não está ligada à GYG. Se falhar, regista no log e tenta mais uma vez ao fim de 60 s.

- [ ] **Passo 1: testes** com `jest.useFakeTimers()` e `notifyAvailabilityChanged` em mock:
  - três chamadas em 2 s dão um envio;
  - uma falha dá uma segunda tentativa aos 60 s e nenhuma terceira;
  - `criar` do painel chama `avisarGyg(unit_id)`.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar e ligar nos pontos acima.
- [ ] **Passo 4:** correr `npx jest`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `fix(gyg): avisar vagas quando qualquer canal muda reservas`.

### Tarefa 8: API de saídas, pontos de pickup e configuração da actividade

**Ficheiros:**
- Criar: `backend/src/controllers/departuresController.js`, `backend/src/routes/departures.js`, `backend/src/controllers/pickupPointsController.js`, `backend/src/routes/pickupPoints.js`
- Modificar: `backend/server.js` (registar `/api/v1/departures` e `/api/v1/pickup-points` com os mesmos middlewares de `routes/units.js`), `backend/src/controllers/unitsController.js`, `backend/src/routes/units.js`
- Testes: `backend/src/__tests__/departuresApi.test.js`, `backend/src/__tests__/pickupPointsApi.test.js`, `backend/src/__tests__/unitsSaidas.test.js`

**Interfaces (produz):**
- `GET /api/v1/departures?unit_id&from&to`:
  - no máximo 62 dias;
  - devolve uma linha por dia e horário: `{ date, start_time, departure_id | null, capacity, status, capacity_custom, booked, held, pickup_mode }`;
  - inclui horários sem saída criada (`departure_id: null`, capacidade do horário).
- `PATCH /api/v1/departures` com corpo `{ unit_id, date, start_time, capacity?, status?: 'open' | 'closed' }`:
  - cria a saída se não existir;
  - mudar a capacidade grava `capacity_custom = true`;
  - `CAPACITY_BELOW_BOOKED` dá 409;
  - chama `avisarGyg`.
- `GET|POST /api/v1/pickup-points`, `PUT|DELETE /api/v1/pickup-points/:id`:
  - `DELETE` de um ponto em uso passa `active = false` e devolve `{ data: { deactivated: true } }`;
  - campos: `name_pt` (obrigatório), `name_en`, `address`, `lat`, `lng`, `active`.
- `GET /api/v1/units/:id/pickups` e `PUT /api/v1/units/:id/pickups`:
  - o `PUT` substitui a lista `[{ pickup_point_id, minutes_before, price, quota, active, sort }]`;
  - pontos de outro operador dão 400 `INVALID_PICKUP`.
- `GET /api/v1/units/:id/pickups-availability?date&time`: o mesmo formato da rota pública, para o painel e o Beach Seller.
- `PUT /api/v1/units/:id` aceita `uses_departures` e `pickup_mode`:
  - `uses_departures: true` sem horários dá 400 `DEPARTURES_NEED_TIME_SLOTS`;
  - mudar `pickup_mode` actualiza as saídas com `date >= hoje` (Cabo Verde);
  - mudar a capacidade de um horário actualiza as saídas futuras com `capacity_custom = false`, uma a uma, e devolve `warnings: [{ date, start_time, code: 'CAPACITY_BELOW_BOOKED' }]` para as que não baixaram.

- [ ] **Passo 1: testes.** Cobrir cada rota acima, incluindo:
  - o isolamento: PATCH numa actividade de outro operador dá 404;
  - os pontos de atenção 3 e 4: desligar `uses_departures` mantém as reservas e o GET de saídas continua a responder; `pickup_mode` só muda nas saídas futuras.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** correr `npx jest`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `feat(excursoes): API de saidas, pontos de pickup e configuracao da actividade`.

### Tarefa 9: Parcerias com saídas

**Ficheiros:**
- Modificar: `backend/src/controllers/partnerBookingsController.js`
- Teste: `backend/src/__tests__/partnerBookingsCriar.test.js` (acrescentar)

**Interfaces:**
- Consome: `obterOuCriarSaida`, `erroDeLugar`, `criar_reserva_parceiro(..., p_departure_id)` (Tarefa 1).
- Produz: se a actividade do prestador usa saídas, passa `p_departure_id` e `p_capacity = saida.capacity`. Uma saída fechada ou cheia dá a resposta que já existe para `PARTNER_UNAVAILABLE`.

- [ ] **Passo 1: testes.**
  - `'prestador com saidas passa p_departure_id'`.
  - `'saida fechada da PARTNER_UNAVAILABLE sem chamar a funcao'`.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** correr `npx jest`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `feat(excursoes): reservas de parceiro respeitam as saidas`.

### Tarefa 10: ficha da actividade (painel)

**Ficheiros:**
- Criar: `frontend/src/components/units/forms/SaidasPickupSeccao.jsx`
- Modificar: `frontend/src/components/units/forms/TourForm.jsx`, `frontend/src/i18n/{pt,en,de,nl}.json` (bloco `units.departures.*`)
- Teste: `frontend/src/__tests__/SaidasPickupSeccao.test.jsx`

**O que o operador vê:** uma secção "Saídas e pickup", fechada por omissão, com:
- um interruptor "Gerir saídas por data". Fica desligado e com uma frase a explicar quando a actividade não tem horários.
- "Locais de pickup": uma linha por local, com o nome, o preço e uma etiqueta "por pessoa" ou "por viatura (privado)". O botão "Adicionar local" deixa escolher um local existente do operador ou criar um novo (nome PT, nome EN opcional, morada).
- "Opções avançadas", fechadas: minutos antes da saída para cada local, modo de lugares (partilhados / quota por local) e a quota de cada local (só visível no modo quota).
- Ao gravar, o `PUT /units/:id` e o `PUT /units/:id/pickups` são chamados. Os `warnings` aparecem numa lista curta ("A saída de 12/01 às 09:00 tem 9 pessoas e ficou com 9 lugares").

- [ ] **Passo 1: testes.**
  - O interruptor fica desactivado sem horários.
  - Adicionar um local existente mostra a linha.
  - O campo de quota só aparece no modo quota.
  - Gravar envia o corpo esperado.
  - Use `input.click()` nos interruptores.
- [ ] **Passo 2:** `cd frontend && npx vitest run src/__tests__/SaidasPickupSeccao.test.jsx`. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx vitest run`. Esperado: tudo PASS, incluindo `i18nParity`.
- [ ] **Passo 5:** commit `feat(excursoes): saidas e pickup na ficha da actividade`.

### Tarefa 11: gestão das saídas (painel)

**Ficheiros:**
- Criar: `frontend/src/components/units/SaidasModal.jsx`
- Modificar: `frontend/src/pages/Units.jsx` (botão "Saídas", com o ícone `CalendarClock`, só em actividades com `uses_departures`), i18n
- Teste: `frontend/src/__tests__/SaidasModal.test.jsx`

**O que o operador vê:** os próximos 14 dias, agrupados por dia. Em cada horário: hora, "7 de 10 lugares", estado. Há duas acções:
- "Alterar lugares": campo numérico. Com 409, mostra "Já há {{n}} pessoas nesta saída".
- "Fechar saída" / "Reabrir".

Os botões "Semana anterior" e "Semana seguinte" mudam o intervalo. O ecrã funciona a 375 px.

- [ ] **Passo 1: testes.**
  - Mostra "7 de 10".
  - Alterar para 5 com resposta 409 mostra a mensagem.
  - Fechar chama `PATCH` com `status: 'closed'`.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx vitest run`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `feat(excursoes): ecra de saidas por data`.

### Tarefa 12: pickup no painel e no Beach Seller

**Ficheiros:**
- Modificar: `frontend/src/components/reservations/ReservationForm.jsx`, `frontend/src/pages/BeachSale.jsx`, i18n
- Criar: `frontend/src/utils/precoPickup.js` (mesma regra que `precoPickup` do backend, com um comentário a dizer que é espelho)
- Testes: `frontend/src/__tests__/ReservationForm.test.jsx`, `frontend/src/__tests__/BeachSale.test.jsx` (acrescentar), `frontend/src/__tests__/precoPickup.test.js`

**Interfaces:**
- Consome: `GET /units/:id/pickups-availability` (Tarefa 8) e `POST /reservations` com `pickup_point_id` (Tarefa 5).
- Comportamento:
  - Escolhidos a data e o horário, aparece "Pickup" com os locais (nome, hora de recolha, preço e vagas no modo quota). Locais sem vagas ficam desactivados.
  - O Beach Seller soma o pickup à estimativa. Depois de gravar, mostra o total devolvido pelo servidor.
  - O campo "Hotel" do Beach Seller continua, para quem não usa pickups.

- [ ] **Passo 1: testes.**
  - A lista aparece depois da hora.
  - O local esgotado fica desactivado.
  - O corpo enviado leva `pickup_point_id`.
  - O Beach Seller mostra o `total_price` da resposta.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx vitest run`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `feat(excursoes): pickup no painel e no Beach Seller`.

### Tarefa 13: pickup na página pública

**Ficheiros:**
- Criar: `frontend/src/components/servico/PickupReserva.jsx`
- Modificar: `frontend/src/components/servico/ReservaActividade.jsx`, `frontend/src/pages/ServiceDetail.jsx` (`ActivityModal`: enviar `pickup_point_id` e mostrar o pickup no resumo)
- Testes: `frontend/src/__tests__/ReservaActividade.test.jsx` (acrescentar), `frontend/src/__tests__/PickupReserva.test.jsx`

**Interfaces:**
- Consome: `GET /public/:slug/units/:id/pickups` e `quote?pickup=` (Tarefa 4).
- Comportamento:
  - Depois de escolhida a hora (ou a data, sem horários), aparece "Onde o vamos buscar?". A lista mostra o nome, "recolha às 08:30" e o preço ("+5 € por pessoa" ou "+20 € por viatura").
  - Com `meta.meeting_point` aparece também a opção "Vou ter ao ponto de encontro".
  - Locais sem vagas ficam desactivados com "Esgotado".
  - `podeReservar` exige uma escolha quando o pickup é obrigatório.
  - A escolha vai para a cotação e para `onReservar` como `pickupPointId`. O total mostrado é o da cotação.

- [ ] **Passo 1: testes.**
  - Sem escolha não reserva quando é obrigatório.
  - A cotação é pedida com `pickup=`.
  - A opção de ponto de encontro só aparece com `meeting_point`.
  - O `ActivityModal` envia `pickup_point_id`.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar, com os textos num objecto `TEXTOS = { pt, en }`.
- [ ] **Passo 4:** `npx vitest run`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `feat(excursoes): escolha de pickup na pagina publica`.

### Tarefa 14: o pickup visível depois da reserva

**Ficheiros:**
- Modificar: `frontend/src/pages/reservations/ManifestoModal.jsx` (coluna do hotel: `pickup_name · pickup_time` quando existe, senão o que mostra hoje), o detalhe da reserva no painel (o componente que hoje mostra `notes_guest`; procurar com `grep -rn notes_guest frontend/src/pages`), `backend/src/helpers/emailTemplates.js` (`confirmacaoClienteEmail` e `notificacaoOperadorEmail`: linha "Pickup" com o nome e a hora, com escape de HTML), o local onde esses emails recebem os dados da reserva, i18n
- Testes: `frontend/src/__tests__/ManifestoModal.test.jsx` (criar ou acrescentar), `backend/src/__tests__/emailPickup.test.js`

- [ ] **Passo 1: testes.**
  - O manifesto mostra "Hotel A · 08:30".
  - O email inclui "Hotel A" e "08:30".
  - Um nome `<b>x</b>` aparece escapado.
- [ ] **Passo 2:** correr. Esperado: FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx jest` e `npx vitest run`. Esperado: tudo PASS.
- [ ] **Passo 5:** commit `feat(excursoes): pickup no manifesto, no detalhe e nos emails`.

---

## Fecho da fase

- [ ] Correr `cd backend && npx jest` e `cd frontend && npx vitest run && npx vite build`. Esperado: tudo verde e build sem erros.
- [ ] Revisão final do ramo por um revisor novo, no modelo mais capaz.
- [ ] Teste manual no `saldesk-testes` com o backend local apontado para ele (`.env.test`). Percurso: operador liga as saídas, cria 2 pickups com quota, faz uma reserva pública, uma do painel e uma do Beach Seller, fecha uma saída e baixa a capacidade.
- [ ] Mostrar ao dono o SQL final da 085 e o plano de reversão. **Só com a aprovação dele**: aplicar em produção, implantar o backend e o frontend, e empurrar a `main`.
- [ ] Relatório ao dono: o que mudou, os testes com resultados, como testar à mão e o que ficou por fazer.

**Fora desta fase:**
- mudar o pickup de uma reserva já feita;
- pickups na API de catálogo;
- datas bloqueadas por horário (hoje bloqueiam o dia todo);
- horários retirados da ficha que ainda têm reservas;
- a lista A4 por pickup (Fase 3).
