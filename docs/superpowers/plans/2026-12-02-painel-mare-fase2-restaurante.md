# Painel Maré fase 2: Hoje do restaurante e conta de demonstração do restaurante — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The restaurant operator's "Hoje" gets the Maré look and content, and a seed script fills a restaurant demonstration account. The content is:
- tiles with tendency;
- a dining-room tide hour by hour;
- an agenda with reservation detail;
- lunch and dinner occupancy for the coming days.

**Architecture:** Frontend only.
- **New logic:** a pure module, `salaLogic.js`, computes the dining-room curve, the series and the lunch/dinner map.
- **Reused components:**
  - `MareDoDia`, the phase-1 hourly tide, gains `tipo: 'restaurant'`;
  - `AgendaReservas` gains `tipo: 'restaurant'`;
  - `OcupacaoDias`, the phase-1 heat map, takes two rows: Lunch and Dinner.
- **The view:** `RestaurantDashboard.jsx` is rewritten the way `HotelDashboard.jsx` and `RentacarDashboard.jsx` were. Those two are the pattern.
- **Demo data:** a SQL seed next to the hotel and rent-a-car seeds. The controller runs it with the owner's authorisation; no task ever runs it.

**Tech Stack:** React 18, Vite, Tailwind 3, vitest + Testing Library (frontend), jest (backend), PostgreSQL (Supabase).

**Spec:** `docs/superpowers/specs/2026-11-29-painel-mare-fase2-design.md` (section "Restaurant"). Phase 1 rules still apply: `docs/superpowers/specs/2026-11-25-painel-mare-design.md`.

## Global Constraints

- **Scope:** frontend only, with no backend code or schema change. The seed script is a data file plus a jest test that reads it.
- **No changes to shared basics:** `components/ui/*` never changes, and there are no new dependencies.
- **Code style:** comments in Portuguese without accents. Keep each file's line endings. No emojis.
- **"Today":** `TODAY` from `pages/dashboard/shared.jsx`. Day lists come from `diasSeguintes(TODAY, n)` and date shifts from `somarDias` (`mareLogic.js`).
- **Non-cancelled:** status `pending`, `confirmed`, `checked_in` or `checked_out` (`ativa`). `cancelled` and `no_show` never count.
- **Table units:** active units (`unidadesAtivas`) whose `unit_type` is not `menu_item` or `tasting_menu`. Dishes and tasting menus are never tables.
- **Table reservations:** non-cancelled reservations whose `unit_id` is a table unit (active or not, so the agenda keeps them). The counts and the curve use only reservations on active tables.
- **Seated (spec):** a person is seated at hour H when their table reservation today overlaps H. A reservation sits from `start_time` for `duration_minutes`, else `DURACAO_MESA_MIN` = 90 (`agendaTipos.js`). Reservations with no `start_time` are left out of the curve, as phase 1 does.
- **Tide axis:** 11:00–23:00 by default, widened to include any earlier or later reservation, never past 23.
- **Lunch and dinner:** lunch is before 17:00, dinner from 17:00.
- **Seat capacity:** the sum of the active tables' `capacity_max` from the description JSON, else their `capacity`. With no capacity known, the map cell shows the people count in a neutral cell (the `OcupacaoDias` behaviour).
- **Tiles:**
  - each has a 7-day sparkline and a delta against the same weekday last week, with no badge when last week's value is 0;
  - "Por receber" is the hotel tile exactly.
- **Range request:** the same as the hotel. If the range list may be truncated (`listaPossivelmenteCortada`), show the truncation note; the tiles keep today's value with no series or delta.
- **Orders:** `listOrders()` returns the last 200 orders with `reservations(check_in, …)` joined. Treat 200 rows as possibly truncated: the pre-orders tile then shows today's count with no series and no delta.
- **Accessibility:**
  - every chart is an SVG with `role="img"` and an `aria-label`;
  - maps are `<table>`s with a caption;
  - agenda rows are `<button aria-pressed>` with `min-h-11`;
  - figures use tabular numerals.
- **Language and format:**
  - formats go through `utils/formatoLingua.js`, and short weekday labels use `diaSemanaCurto`;
  - every new string is in PT, EN, DE and NL;
  - `i18nParity.test.js` and `painelSemPortuguesFixo.test.js` stay green.
- **Layout:** works at 375, 768 and 1280 px.
- **No regressions:** the activity, hotel and rent-a-car "Hoje" outputs must not change, and their tests stay green. This covers `MareDoDia.test.jsx`, `OcupacaoDias.test.jsx`, `ActivityDashboard*.test.jsx`, `HotelDashboard.test.jsx`, `RentacarDashboard.test.jsx` and `AgendaReservas.test.jsx`.
- **Class tests:** split className into whole tokens.
- **Commits:** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Test commands:**
  - from `frontend/`: `npx vitest run <file>`, then the full `npx vitest run` and `npm run build`;
  - from `backend/`: `npx jest <file>`.

## Rulings made while planning (from reading the code)

- **Reused heat map:** the lunch/dinner map is the phase-1 `OcupacaoDias`. Its rows already have the shape `{ tourId, nome, celulas: [{ data, pessoas, capacidade, pct }] }`, and its column header already reads "Serviço". It gains a `tipo` prop for its title, subtitle and caption; the activity default is unchanged.
- **Reused tide:** `MareDoDia` gains `tipo` for its texts. For the restaurant:
  - the third figure is "Reservas hoje" and not "Saídas";
  - the chips are grouped in two labelled rows, Almoço and Jantar, each chip reading "13:00 · 4".
  - The activity default is unchanged.
- **Pre-orders:** a pre-order counts on day D when it is a non-cancelled order with a `reservation_id` whose joined `reservations.check_in` is D. This uses the orders the view already loads, with no extra request. The spec allowed dropping the sparkline; it stays, except when the orders list may be truncated.
- **Attention panel:** keeps the old restaurant input (`pendingToday`: today's pending table reservations) and gains `unpaid: porPagar`, as the other types did.
- **Shared hook removed:** the view stops using `useMolduraComum`, its last user. Delete `pages/dashboard/useMolduraComum.js` and the tests that only exercise it, after confirming by grep that nothing else imports it.
- **Kept as is:** the table map section (`TableMap`, the `TableDetailCard` overlay, `getTableState`).

## Review Focus

1. **Overlapping reservations:** a table reservation at 13:00 with no `duration_minutes` occupies 13:00–14:30, so it counts in the 13h and 14h points and not in 15h. With `duration_minutes` 60 it counts only at 13h. Tests in Task 1.
2. **Dishes:** a reservation or order on a `menu_item` or `tasting_menu` unit never counts as a table, a seat or a covered person. Tests in Task 1 and Task 4.
3. **No time:** a table reservation with no `start_time` counts in the "Reservas hoje" and "Pessoas hoje" tiles and in the agenda (last, "—"), but not in the tide. Tests in Tasks 1 and 4.
4. **Cancelled pre-order:** a pre-order whose order is `cancelled` never counts. Test in Task 1.
5. **Truncated orders:** an orders list of 200 rows gives the pre-orders tile no sparkline and no delta, while today's count stays. Test in Task 4.

---

### Task 1: Dining-room logic (`salaLogic.js`)

**Files:**
- Create: `frontend/src/pages/dashboard/salaLogic.js`
- Test: `frontend/src/__tests__/salaLogic.test.js`

**Interfaces:**
- **Consumes:**
  - from `mareLogic.js`: `ativa`, `pessoasDe`, `diasSeguintes`, `somarDias`;
  - from `agendaLogic.js`: `paraMinutos`, `paraHora`;
  - from `agendaTipos.js`: `DURACAO_MESA_MIN`;
  - from `estadiasLogic.js`: `unidadesAtivas`.
- **Produces:**
  - `mesasAtivas(unidades) -> Unit[]`: active units that are not dishes.
  - `servicoDe(minutos) -> 'almoco' | 'jantar'`: lunch when `minutos < 17*60`.
  - `curvaSala(reservas, unidades) -> { inicioHora, fimHora, pontos: [{ hora, pessoas }], pico: { hora, pessoas } | null, saidas: [{ inicio: 'HH:MM', pessoas, servico }], intervalos: [{ inicioMin, fimMin, pessoas }] }`. This is the shape `MareDoDia` reads.
    - It covers non-cancelled reservations on active tables that have a `start_time`.
    - `saidas` has one entry per distinct start time, summing people, ordered by time.
    - The axis defaults to 11 to 23.
    - De-duplicate by id.
  - `contagemMesas(reservas, unidades, fimData, n, medida: 'reservas' | 'pessoas') -> number[]`: the n days ending at `fimData`, oldest first, counting reservations on active tables by `check_in`.
  - `seriePrePedidos(pedidos, fimData, n) -> number[]`: non-cancelled orders with a `reservation_id`, by `pedido.reservations?.check_in`, de-duplicated by order id.
  - `mapaServicos(reservas, unidades, dias, rotulos: { almoco, jantar }) -> [{ tourId: 'almoco' | 'jantar', nome, celulas: [{ data, pessoas, capacidade, pct }] }]`. This is the `OcupacaoDias` row shape.
    - `capacidade` is the seat capacity (Global Constraints), or `null` when it is 0.
    - `pct` is an integer, or `null` when there is no capacity.
    - Reservations with no `start_time` count in neither row.

- [ ] **Step 1: Write the failing tests.** Fixtures: `HOJE = '2026-12-02'`; tables `m1` (`capacity_max` 4), `m2` (`capacity_max` 2) and `m3` (`inactive`); a dish `p1` (`unit_type` `menu_item`).
  - `curvaSala_mesa_de_90_minutos_ocupa_13h_e_14h`: m1 at 13:00 with 3 guests gives the 13h point 3, the 14h point 3 and the 15h point 0.
  - `curvaSala_duracao_propria`: `duration_minutes` 60 at 13:00 counts only at 13h.
  - `curvaSala_ignora_pratos_mesas_inactivas_sem_hora_e_canceladas`: none of those count.
  - `curvaSala_eixo_11_23_e_alarga`: an empty day gives `pico` null and the axis 11–23. A 10:00 reservation moves `inicioHora` to 10.
  - `curvaSala_saidas_por_hora_com_servico`: 13:00 (2 reservations, 5 people) gives one entry `{ inicio: '13:00', pessoas: 5, servico: 'almoco' }`. 20:00 gives `servico: 'jantar'`.
  - `servicoDe_17h_ja_e_jantar`: `servicoDe(17*60)` is `'jantar'` and `servicoDe(16*60+59)` is `'almoco'`.
  - `contagemMesas_reservas_e_pessoas`: the last values count today, a dish reservation is excluded, and a reservation with no time is included.
  - `seriePrePedidos_ignora_cancelados_e_sem_reserva`: a cancelled order and an order with no `reservation_id` don't count; the same order id twice counts once.
  - `mapaServicos_almoco_e_jantar_com_lotacao`: capacity 6 (m1 4 + m2 2; m3 and the dish are excluded). Today's lunch cell with 3 people gives `{ pessoas: 3, capacidade: 6, pct: 50 }`. A table with no `capacity_max` uses its `capacity`.
  - `mapaServicos_sem_lotacao_pct_null`.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/salaLogic.test.js`. Expected: FAIL (the module does not exist yet).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the file. Expected: PASS.
- [ ] **Step 5:** Commit `feat: logica da sala do restaurante (mare, series, almoco e jantar)`.

### Task 2: Dining-room tide (`MareDoDia` with `tipo: 'restaurant'`) and lunch/dinner map texts (`OcupacaoDias` with `tipo`)

**Files:**
- Modify: `frontend/src/components/dashboard/MareDoDia.jsx` and `frontend/src/components/dashboard/OcupacaoDias.jsx` (activity output unchanged)
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (`dashboard.mare.sala.*` and `dashboard.mare.occupancy.restaurant.*`)
- Test: `frontend/src/__tests__/MareDoDia.test.jsx` and `frontend/src/__tests__/OcupacaoDias.test.jsx` (add cases; existing ones unchanged)

**Interfaces:**
- **Consumes:** `curvaSala` and `mapaServicos` (Task 1).
- **Produces:**
  - **`MareDoDia({ curva, agoraMin, reservasHoje = 0, erro = null, tipo = 'activity' })`.** With `tipo='restaurant'`:
    - the texts come from `dashboard.mare.sala`;
    - the third figure is `reservasHoje` with the label `reservations`;
    - the chips render as two groups, each with a small label (Almoço or Jantar) and chips `"{inicio} · {pessoas}"` from `curva.saidas` split by `servico`;
    - a group with no entries is not shown.
  - **`OcupacaoDias({ linhas, dias, compacto, erro, cortada, tipo = 'activity' })`.** With `tipo='restaurant'`, the title, subtitle and caption come from `dashboard.mare.occupancy.restaurant`. Rows, cells, legend and the compact bars are unchanged.

**PT and EN copy.** Under `dashboard.mare.sala` (`aria` takes the same placeholders as `dashboard.mare.tide.aria`):

| key | PT | EN |
|---|---|---|
| `title` | Maré da sala | Dining-room tide |
| `subtitle` | Pessoas sentadas, hora a hora | Guests seated, hour by hour |
| `peak` | pico às {{time}} | peak at {{time}} |
| `now` | agora ({{time}}) | now ({{time}}) |
| `reservations` | reservas hoje | bookings today |
| `lunch` | Almoço | Lunch |
| `dinner` | Jantar | Dinner |
| `empty` | Sem mesas reservadas para hoje. | No tables booked for today. |
| `emptyNoTime` | As reservas de hoje não têm hora marcada. | Today's bookings have no time set. |
| `aria` | Pessoas sentadas das {{from}} às {{to}}: pico de {{peak}} às {{time}}, {{now}} agora. | Guests seated from {{from}} to {{to}}: peak of {{peak}} at {{time}}, {{now}} now. |

Under `dashboard.mare.occupancy.restaurant`:

| key | PT | EN |
|---|---|---|
| `title` | Almoço e jantar nos próximos 14 dias | Lunch and dinner over the next 14 days |
| `subtitle` | Lugares reservados por serviço | Seats booked per service |
| `caption` | Percentagem de lugares reservados ao almoço e ao jantar, por dia | Share of seats booked at lunch and at dinner, per day |

- [ ] **Step 1: Write the failing tests:**
  - `MareDoDia` with `tipo="restaurant"` and a `curvaSala` curve renders `Maré da sala`, the figure label `reservas hoje` with the value passed, and two chip groups `Almoço` (`13:00 · 5`) and `Jantar` (`20:00 · 4`);
  - with only lunch entries, there is no `Jantar` group;
  - an empty curve with `reservasHoje > 0` shows `emptyNoTime`;
  - the EN version shows `Dining-room tide` and `Lunch`;
  - `OcupacaoDias` with `tipo="restaurant"` and `mapaServicos` rows renders `Almoço e jantar nos próximos 14 dias` with row headers `Almoço` and `Jantar`;
  - every existing `MareDoDia` and `OcupacaoDias` test still passes unchanged.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement and add the keys in 4 languages.
- [ ] **Step 4:** Run both files plus `src/__tests__/i18nParity.test.js src/__tests__/ActivityDashboard.test.jsx`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: mare da sala e mapa de almoco e jantar`.

### Task 3: Agenda detail for table reservations (`AgendaReservas` with `tipo: 'restaurant'`)

**Files:**
- Modify: `frontend/src/components/dashboard/AgendaReservas.jsx` (hotel and rent-a-car output unchanged)
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (new keys under `dashboard.reservasAgenda`)
- Test: `frontend/src/__tests__/AgendaReservas.test.jsx` (add cases)

**Interfaces:**
- **Consumes:**
  - events from `eventosRestaurante` (`agendaTipos.js`): id `"mesa|<id>"`, `inicio` from `start_time`, and `detalhe` already composed;
  - the orders list.
- **Changes:**
  - **New prop:** `AgendaReservas({ ..., pedidos = [] })`, used only by the restaurant.
  - **Header:** with `tipo="restaurant"`, the summary uses the existing `dashboard.agenda.summaryRestaurant` with `{ n: reservations, p: people }`.
  - **Pills:** "Por confirmar" (alert) for `pending`. Otherwise the service: "Almoço" (ocean) when the start time is before 17:00, "Jantar" (sand) from 17:00, and "Mesa" (ocean) when there is no time.
  - **Detail rows, in order:**
    - customer and country;
    - table, built from the description JSON (`number` and `zone`: "Mesa 4 · Esplanada" with the zone from `dashboard.zones.*`), else the unit name;
    - time and people;
    - pre-order "Sim" when a non-cancelled order has this `reservation_id`, else "Não";
    - occasion and special requests, from `notes_guest` JSON (`ocasiao`, `pedidos_especiais`), each only when present;
    - status, "Por receber" and "Abrir reserva".
  - The parse of `notes_guest` never throws on invalid JSON.

**PT and EN copy** (new keys):

| key | PT | EN |
|---|---|---|
| `table` | Mesa | Table |
| `time` | Hora | Time |
| `preOrder` | Pré-pedido | Pre-order |
| `no` | Não | No |
| `occasion` | Ocasião | Occasion |
| `requests` | Pedidos especiais | Special requests |
| `pillLunch` | Almoço | Lunch |
| `pillDinner` | Jantar | Dinner |
| `pillTable` | Mesa | Table |

- [ ] **Step 1: Write the failing tests:**
  - reservations at 20:00, 13:00 and with no time list in the order 13:00, 20:00 and then "—";
  - the pills read `Almoço`, `Jantar` and `Mesa`, and a pending one reads `Por confirmar`;
  - the 20:00 detail shows `Mesa 4 · Esplanada`, `20:00`, `4` people, `Pré-pedido` `Sim` for an order with that `reservation_id`, and the occasion `Aniversário` from `notes_guest`;
  - invalid `notes_guest` JSON shows no occasion row and does not crash;
  - a cancelled order gives `Não`;
  - the header reads the `summaryRestaurant` text;
  - the EN version shows `Table`, `Pre-order` and `Lunch`;
  - the hotel and rent-a-car cases still pass.
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3:** Implement as a `linhasRestaurante` helper next to `linhasHotel` and `linhasRentacar`, and add the keys in 4 languages.
- [ ] **Step 4:** Run the file plus `src/__tests__/i18nParity.test.js`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: agenda do restaurante com detalhe da reserva de mesa`.

### Task 4: The new restaurant "Hoje"

**Files:**
- Modify: `frontend/src/pages/dashboard/RestaurantDashboard.jsx`. This rewrites the view; `TableMap`, `TableDetailCard`, `getTableState` and the table map section stay.
- Delete: `frontend/src/pages/dashboard/useMolduraComum.js` and its tests (`frontend/src/__tests__/dashboardMoldura.test.jsx`, or the cases in it that only exercise the hook). Do this only after confirming by grep that nothing else imports the hook.
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (tile keys under `dashboard.mare.restaurant.*`)
- Modify: `frontend/src/__tests__/RestaurantDashboard.test.jsx`, and any other test that asserted the old restaurant HeroCard or StatTiles
- Test: `frontend/src/__tests__/RestaurantDashboard.test.jsx`

**What the view loads** (in parallel, with the same null-on-failure pattern and error keys as the hotel view):
1. `listUnits()`;
2. `listReservations(estadiaEm(TODAY))`;
3. the range request (13 days back to 14 ahead);
4. `listReservations({ payment_status: 'pending,partial' })`, filtered by `unpaidReservations(..., TODAY)`;
5. `listOrders()` (null on failure, so the pre-orders tile shows "—").

The reservation lists are merged with `uniaoPorId`. There is no `checked_in` request: a table reservation lasts minutes, not days.

**Layout** (as the hotel):
1. `TilesTendencia`;
2. `MareDoDia tipo="restaurant"` with `curvaSala(todasHoje, units)`, `reservasHoje` set to today's table reservations and `agoraMin` from `useAgora`;
3. the grid: `AgendaReservas tipo="restaurant" pedidos={orders}` on the left and `AttentionPanel` on the right;
4. `OcupacaoDias tipo="restaurant"` with `mapaServicos(…, diasSeguintes(TODAY, 14), { almoco: t(…lunch), jantar: t(…dinner) })` in the wide view and its first 7 days in the compact view (`compacto`);
5. the existing table map section.

**Tiles** (ids `reservas`, `pessoas`, `prepedidos`, `receber`):

| id | PT label | EN label | value | delta | note |
|---|---|---|---|---|---|
| `reservas` | Reservas hoje | Bookings today | `contagemMesas(…, 'reservas')` today | `variacaoSemana` | PT "{{n}} por confirmar" / "Todas confirmadas" (the hotel keys can be reused if identical); EN "{{n}} to confirm" / "All confirmed" |
| `pessoas` | Pessoas hoje | Guests today | `contagemMesas(…, 'pessoas')` today | `variacaoSemanaPct` | PT "{{a}} ao almoço · {{j}} ao jantar"; EN "{{a}} at lunch · {{j}} at dinner" (people by service; no time = in neither) |
| `prepedidos` | Pré-pedidos hoje | Pre-orders today | `seriePrePedidos` today | `variacaoSemana` | PT "de {{n}} reservas"; EN "of {{n}} bookings" (today's table reservations) |
| `receber` | the existing `dashboard.tiles.toReceive` | | as the hotel | | |

**Attention:** `buildAttentionItems({ pendingToday: <today's pending table reservations>, unpaid: porPagar }, t)`.

- [ ] **Step 1: Rewrite the failing tests.** Keep the mocks style and add mocks for `ReservationDetailModal` and `listOrders`. Keep the table-map tests, "clicar numa mesa abre o detalhe", the attention test and "serviços a falhar". Add:
  - the four tiles render, and `Pessoas hoje` reads the total with note `3 ao almoço · 4 ao jantar`;
  - a dish reservation and a dish order never count;
  - a reservation with no time counts in `Reservas hoje` and appears last in the agenda;
  - the range request is `stay_from` -13 / `stay_to` +14;
  - a range of 1000 rows shows the truncation note on the map, and the tiles have no sparkline and no delta badge (make last week's value non-zero so the delta check can fail);
  - an orders list of 200 rows gives the pre-orders tile today's value with no sparkline;
  - the tide shows `Maré da sala` with the chip groups;
  - `Abrir reserva` opens the mocked modal;
  - `Requer atenção` lists the pending reservation and the unpaid one;
  - the wide map's first column is `TODAY`, and it has 14 day columns;
  - EN reads `Bookings today` and `Dining-room tide`.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/RestaurantDashboard.test.jsx`. Expected: FAIL.
- [ ] **Step 3:** Rewrite the view, delete the unused hook and its tests, and add the tile keys in 4 languages.
- [ ] **Step 4:** Run `npx vitest run` (full suite), then `npm run build`. Expected: all PASS, and the build succeeds.
- [ ] **Step 5:** Commit `feat: novo Hoje do restaurante no estilo Mare`.

(After this task, the controller checks it in the browser against the mock API in restaurant mode at 375, 768 and 1280 px.)

### Task 5: Restaurant demonstration seed

**Files:**
- Create: `backend/scripts/demo/seed-restaurant.sql`
- Modify: `backend/scripts/demo/LEIA-ME.md` (the restaurant seed and its check query)
- Modify: `backend/src/__tests__/demoSeedScripts.test.js` (run the same structural checks on seed-restaurant.sql)

**`seed-restaurant.sql`** has the same structure as `seed-hotel.sql` and `seed-rentacar.sql` (read both first):
- one `DO $$` block;
- the slug placeholder appears once, only in the `v_slug` declaration, with the `'__' || 'SLUG__'` guard;
- `v_hoje` is the Cape Verde date, and `created_at` is never later than `now()`;
- the data is deterministic;
- the same delete order (reviews, orders, reservations, customers, units). `order_items` cascade from `orders`;
- `@example.com` customers, no phones, no `hold_expires_at`, vouchers or `whatsapp_*`.

**Guard:** `is_demo = true` and `operator_type = 'restaurant'`.

**Units:**
- **10 tables, 9 `active` and 1 `inactive`, in two zones (`Interior` and `Esplanada`):**
  - `unit_type` is the zone label the form writes (`Interior` or `Esplanada`);
  - `name` is `Mesa <n>`;
  - `description` is the `RestaurantTableForm` JSON: `number`, `name` null, `zone` (`interior`/`esplanada`), `capacity_min` 1, `capacity_max` 2/4/6, `combinable` false, `amenities` [], `included_items` [], `important_info` null;
  - `base_price` 0, `price_unit` `'hour'`, `capacity` = `capacity_max`.
- **6 dishes:** `unit_type` `menu_item`, with a description JSON as the digital menu writes it (read `frontend/src/pages/MenuDigital.jsx`, `buildDishPayload`), `base_price` 8–25 and `price_unit` as the menu writes it.

**Reservations, on tables only:**
- **Today:** about 8 lunch reservations (12:30–14:00) and about 10 dinner reservations (19:00–21:30), 2–6 guests each, giving a clear lunch peak and a higher dinner peak.
  - 2 of them are `pending`;
  - 1 has no `start_time`;
  - 3 have a `notes_guest` JSON with `ocasiao` (e.g. "Aniversário") and/or `pedidos_especiais`;
  - lunch reservations earlier than now in Cape Verde time may be `checked_out`.
- **Days −10 to +14:** 6–14 reservations per day, more on Fridays and Saturdays.
- **History:** over the last 12 months, 4–8 `checked_out` reservations per 30-day block.
- **Prices and payment:**
  - `total_price` 0 for most (the customer pays at the table), with a deposit of 20–50 on group reservations;
  - exactly 2 unpaid `partial` reservations with `check_in <= v_hoje` (status `confirmed`, `checked_in` or `checked_out`).
- **Sources:** mixed `direct`, `public` and `manual`.
- `duration_minutes` is null (the default of 90 applies) except on 2 reservations with 120.

**Pre-orders:**
- 4 of today's reservations and 3 from earlier days get an `orders` row: `unit_id` = the table, `source` `'reservation'`, `status` `'received'` (today) or `'delivered'` (past), `total_price` = the sum of the items, `reservation_id` set;
- each order has 1–3 `order_items` on the dishes (`unit_name`, `unit_price`, `quantity`).

**Reviews:** 6 reviews, rated 4 and 5, on distinct `checked_out` reservations.

**End:** `RAISE NOTICE` with the counts.

- [ ] **Step 1: Write the failing tests:** extend `demoSeedScripts.test.js` so every structural check applied to the other seeds also runs on `seed-restaurant.sql`, and add a check that its guard requires `operator_type` `'restaurant'`.
- [ ] **Step 2:** Run `npx jest src/__tests__/demoSeedScripts.test.js` from `backend/`. Expected: FAIL (the file is missing).
- [ ] **Step 3:** Write the SQL and the LEIA-ME section. Do NOT run it against any database.
- [ ] **Step 4:** Run the same file, then `npx jest`. Expected: PASS, apart from the known pre-existing `precoActividade.test.js` failure (fixed date 2026-12-01), which this task does not touch.
- [ ] **Step 5:** Commit `feat: script da conta de demonstracao do restaurante`.

---

## After the plan (controller, not a task)

1. Browser check after Task 4: the mock API in restaurant mode, at 375, 768 and 1280 px.
2. Merge, deploy the frontend and push, when the owner says so.
3. Ask the owner to register the restaurant demonstration account and give the slug.
4. With authorisation, run `marcar-demo.sql`, then `seed-restaurant.sql`, then the check query.
