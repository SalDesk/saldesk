# Painel Maré fase 2: Hoje do rent-a-car e conta de demonstração do rent-a-car — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The rent-a-car operator's "Hoje" gets the Maré look and content (tiles with tendency, a fleet tide day by day, an agenda with reservation detail, a 14-day vehicle map), and a seed script fills a rent-a-car demonstration account.

**Architecture:** Frontend only. The pieces built for the hotel take a second type:
- `estadiasLogic.js` with `regra: 'dia'`;
- `MareNoites`, `AgendaReservas` and `OcupacaoUnidades` with `tipo: 'rentacar'`.

`RentacarDashboard.jsx` is rewritten around them, the way `HotelDashboard.jsx` was (read it: it is the pattern). The demonstration data is a SQL seed next to the hotel's, run by the controller with the owner's authorisation, never by a task.

**Tech Stack:** React 18, Vite, Tailwind 3, vitest + Testing Library (frontend), jest (backend), PostgreSQL (Supabase).

**Spec:** `docs/superpowers/specs/2026-11-29-painel-mare-fase2-design.md` (section "Rent-a-car"). Phase 1 rules still apply: `docs/superpowers/specs/2026-11-25-painel-mare-design.md`. The hotel plan, `docs/superpowers/plans/2026-11-29-painel-mare-fase2-hotel.md`, built the shared pieces.

## Global Constraints

- **Frontend only,** no backend code or schema change. The seed script is a data file plus a jest test that reads it.
- **`components/ui/*` never changes.** No new dependencies.
- **Comments** in Portuguese without accents. Keep each file's line endings. No emojis.
- **"Today"** is `TODAY` from `pages/dashboard/shared.jsx`, and day lists come from `diasSeguintes(TODAY, n)` (`mareLogic.js`).
- **Non-cancelled** = status `pending`, `confirmed`, `checked_in` or `checked_out` (`ativa`). `cancelled` and `no_show` never count.
- **Active vehicle** = `unidadesAtivas` (status not `inactive` or `maintenance`, `is_active !== false`).
- **Car out on day D** (spec): non-cancelled, `check_in <= D <= check_out`, on an active vehicle; pickup and return days both count; vehicles counted once per day.
- **Tiles:**
  - 7-day sparkline and a delta against the same weekday last week; no badge when last week's value is 0;
  - "Por receber" is the activity and hotel tile exactly.
- **Tide:** 7 days before today to 14 after (22 points). The gold "now" line sits on today, and the y axis tops at the number of active vehicles.
- **Range request:** one request from 13 days before today to 14 after, as the hotel view does. When `listaPossivelmenteCortada` is true, show the truncation note (tiles keep today's value with no series or delta).
- **Accessibility and format:**
  - every chart is an SVG with `role="img"` and an `aria-label`; maps are `<table>`s with a caption;
  - agenda rows are `<button aria-pressed>` with `min-h-11`; figures use tabular numerals;
  - formats go through `utils/formatoLingua.js`; short weekday labels use `diaSemanaCurto`;
  - every new string is in PT, EN, DE and NL; `i18nParity.test.js` and `painelSemPortuguesFixo.test.js` stay green;
  - layout works at 375, 768 and 1280 px.
- **No regressions:** the hotel and activity "Hoje" outputs must not change, and their tests stay green.
- **Class tests** split className into whole tokens.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Test commands** from `frontend/`: `npx vitest run <file>`, then the full `npx vitest run` and `npm run build`. From `backend/`: `npx jest <file>`.

## Rulings made while planning (from reading the code)

- **Overdue return:** a `checked_in` rental whose `check_out < TODAY` is still out today, and only today. The old view did this, and test "aluguer levantado com devolução ultrapassada mantem a viatura alugada" pins it. The hotel overstay rule is the same idea, so `ocupaDia` gains the same `hoje` exception.
- **"Carros na rua hoje":** the value is the count of cars out (not a %), with the note "{{n}} de {{total}} viaturas" and a plain count delta (`variacaoSemana`).
- **Attention panel:** keeps the old rent-a-car input (`docAlerts: computeDocAlerts(units, t)`, the document and revision alerts) and gains `unpaid: porPagar`, as the hotel did. The view stops using `useMolduraComum` and loads the unpaid list itself.
- **What stays:** the fleet section (`VehicleFleet`, `VehicleDetailCard`, the old `getVehicleState` colouring) stays as it is.
- **Unit statuses:** `units.status` only allows `active` and `inactive` in the database. So the seed makes 7 active vehicles and 1 inactive. The vehicle form's "maintenance" and "breakdown" options are a pre-existing gap, reported to the owner, not fixed here.

## Review Focus

1. **Overdue return:** a `checked_in` rental past its `check_out` counts in "Carros na rua hoje", the tide's today point and the map's today column, and nowhere else. Tests in Task 1 and Task 5.
2. **Return day:** a rental returning today counts as out today (pickup and return days both count), even with status `confirmed`. Test in Task 1.
3. **Duplicates:** the same reservation from the today, checked-in and range requests counts once everywhere. Test in Task 5.
4. **Hotel unchanged:** `regra: 'noite'` results and the hotel widgets render exactly as before. Covered by the existing hotel tests staying green, plus a Task 1 test that `ocupaNoite` ignores the new `ocupaDia` behaviour.
5. **A pickup with no time:** a rental with no `start_time` lists last in the agenda, with "—" for the time, and the detail panel still opens. Test in Task 3.

---

### Task 1: Day rule with the overdue-return exception, and a count series

**Files:**
- Modify: `frontend/src/pages/dashboard/estadiasLogic.js`
- Test: `frontend/src/__tests__/estadiasLogic.test.js`

**Interfaces:**
- Changes:
  - `ocupaDia(reserva, dia, hoje?) -> boolean`: as before, plus `true` when `hoje` is given, `dia === hoje`, `status === 'checked_in'` and `check_out < hoje`.
  - `curvaOcupacao(..., { regra: 'dia' })` and `mapaUnidades(..., 'dia')` pass `hoje` to it.
- Produces: `serieOcupadas(reservas, unidades, fimData, n, hoje, regra = 'noite') -> number[]`. It gives the count of occupied units per day for the n days ending at `fimData`, oldest first, with the same validity filter (`reservasValidas`) as the other functions. `serieOcupacaoPct` keeps its behaviour; reimplement it on top of `serieOcupadas` only if that stays identical.

- [ ] **Step 1: Write the failing tests**, with `HOJE = '2026-12-02'`, active vehicles `v1 v2 v3` and an inactive `v4`:
  - `ocupaDia_devolucao_em_atraso_conta_so_hoje`: a `checked_in` 2026-11-28→2026-12-01 is out on `HOJE` (with `hoje`) and not on `'2026-12-03'`; a `confirmed` stay with the same dates is not out on `HOJE`;
  - `ocupaDia_dia_da_devolucao_conta`: a `confirmed` rental 2026-11-30→2026-12-02 is out on `HOJE`;
  - `curvaOcupacao_regra_dia`: 22 days, capacity 3; with rentals v1 12-01→12-03 and v2 overdue `checked_in` 11-28→12-01, `hoje.ocupadas` is 2;
  - `serieOcupadas_dia`: the last value of a 14-day series ending today is 2 for the same data, and with `regra: 'noite'` it is 1 (v1 only; the overstay applies to the hotel rule only when `check_out <= hoje`);
  - `mapaUnidades_regra_dia`: the today column marks v1 and v2 out, and the total is `{ ocupadas: 2, capacidade: 3, pct: 67 }`;
  - every existing `estadiasLogic` test still passes unchanged.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/estadiasLogic.test.js`. Expected: FAIL on the new cases.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same file plus `src/__tests__/HotelDashboard.test.jsx src/__tests__/MareNoites.test.jsx src/__tests__/OcupacaoUnidades.test.jsx`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: regra do dia com devolucao em atraso e serie de unidades ocupadas`.

### Task 2: Fleet tide and vehicle map texts (`tipo: 'rentacar'`)

**Files:**
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (add `dashboard.mare.nights.rentacar.*` and `dashboard.mare.units.rentacar.*`, with the same key names as the `hotel` branches)
- Modify, only if a label is hard-wired to the hotel: `frontend/src/components/dashboard/MareNoites.jsx` and `frontend/src/components/dashboard/OcupacaoUnidades.jsx`
- Test: `frontend/src/__tests__/MareNoites.test.jsx` and `frontend/src/__tests__/OcupacaoUnidades.test.jsx` (add cases)

**PT and EN copy:**

`nights.rentacar`:

| key | PT | EN |
|---|---|---|
| `title` | Maré da frota | Fleet tide |
| `subtitle` | Carros na rua dia a dia | Cars out day by day |
| `peak` | Pico · {{date}} | Peak · {{date}} |
| `tonight` | Hoje | Today |
| `free` | Livres hoje | Free today |
| `empty` | Sem carros na rua nestes dias. | No cars out on these days. |
| `noUnits` | Ainda não há viaturas activas para mostrar a maré. | There are no active vehicles to show the tide yet. |
| `aria` | Carros na rua de {{from}} a {{to}}: pico de {{peak}} a {{date}}, {{now}} hoje, de {{total}} viaturas. | Cars out from {{from}} to {{to}}: peak of {{peak}} on {{date}}, {{now}} today, out of {{total}} vehicles. |

`units.rentacar`:

| key | PT | EN |
|---|---|---|
| `title` | Viaturas nos próximos 14 dias | Vehicles over the next 14 days |
| `subtitle` | Na rua ou livre, dia a dia | Out or free, day by day |
| `total` | Na rua | Out |
| `busy` | Na rua | Out |
| `free` | Livre | Free |
| `unit` | Viatura | Vehicle |
| `caption` | Viaturas na rua por dia nos próximos 14 dias | Vehicles out per day over the next 14 days |
| `empty` | Ainda não há viaturas activas. | There are no active vehicles yet. |
| `barAria` | {{day}}: {{pct}}% | {{day}}: {{pct}}% |

- [ ] **Step 1: Write the failing tests:**
  - `MareNoites` with `tipo="rentacar"` and a `regra: 'dia'` curve renders `Maré da frota`, the labels `Hoje` and `Livres hoje`, and an aria-label containing `viaturas`;
  - `OcupacaoUnidades` with `tipo="rentacar"` renders `Viaturas nos próximos 14 dias` and a busy cell titled `Na rua`;
  - both in EN: `Fleet tide`, `Vehicles over the next 14 days`.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Add the keys in 4 languages, and make the components read every label from `tipo` if any is still hotel-only.
- [ ] **Step 4:** Run both files plus `src/__tests__/i18nParity.test.js src/__tests__/HotelDashboard.test.jsx`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: textos da mare da frota e do mapa das viaturas`.

### Task 3: Agenda detail for rentals (`AgendaReservas` with `tipo: 'rentacar'`)

**Files:**
- Modify: `frontend/src/components/dashboard/AgendaReservas.jsx`
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (new keys under `dashboard.reservasAgenda`)
- Test: `frontend/src/__tests__/AgendaReservas.test.jsx` (add cases; hotel cases unchanged)

**Interfaces:**
- Consumes: events from `eventosRentacar` (`agendaTipos.js`: ids `"levantamento|<id>"` and `"devolucao|<id>"`, time from the reservation's `start_time`, which may be null).
- Changes, with `tipo="rentacar"`:
  - **Header summary:** the existing `dashboard.agenda.summaryRentacar` with `{ a: pickups, d: returns }`. The hotel keeps `summaryHotel`.
  - **Pills:** "Por confirmar" (alert) for a `pending` reservation, else "Levantamento" (ocean) or "Devolução" (sand).
  - **Detail rows:**
    - customer and country;
    - vehicle: brand, model and plate from the unit's description JSON (`parseVehicleMeta` in `pages/dashboard/shared.jsx`), else the unit name;
    - pickup date and return date;
    - days: `check_out − check_in`, minimum 1;
    - guests are not shown for rentals;
    - chauffeur "Sim" only when `driver_included` is true;
    - status, "Por receber", "Abrir reserva".

**PT and EN copy** (new keys):

| key | PT | EN |
|---|---|---|
| `vehicle` | Viatura | Vehicle |
| `pickup` | Levantamento | Pick-up |
| `return` | Devolução | Return |
| `days` | Dias | Days |
| `chauffeur` | Motorista | Chauffeur |
| `yes` | Sim | Yes |
| `customer` | Cliente | Customer |
| `pillPickup` | Levantamento | Pick-up |
| `pillReturn` | Devolução | Return |

- [ ] **Step 1: Write the failing tests:**
  - a pickup at 09:30 and a return with no time: the pickup lists first, the return last with `—`;
  - the pills read `Levantamento` and `Devolução`, and a pending pickup reads `Por confirmar`;
  - choosing the return shows `Toyota Yaris · AB-12-CD` (brand, model and plate from meta), `3` days, `Motorista` `Sim` when `driver_included`, and no `Pessoas` row;
  - the header reads the `summaryRentacar` text;
  - `Abrir reserva` opens the mocked modal with that id;
  - the EN render reads `Pick-up`, `Return` and `Vehicle`;
  - the existing hotel cases still pass.
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3:** Implement and add the keys in 4 languages.
- [ ] **Step 4:** Run the file plus `src/__tests__/i18nParity.test.js`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: agenda do rent-a-car com detalhe do aluguer`.

### Task 4: The new rent-a-car "Hoje"

**Files:**
- Modify: `frontend/src/pages/dashboard/RentacarDashboard.jsx` (rewrite of the view; `VehicleFleet`, `VehicleDetailCard`, `computeDocAlerts` and the fleet section stay)
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (tile keys under `dashboard.mare.rentacar.*`)
- Modify: `frontend/src/__tests__/RentacarDashboard.test.jsx`, and any other dashboard test that asserted the old rent-a-car HeroCard or StatTiles
- Test: `frontend/src/__tests__/RentacarDashboard.test.jsx`

**What the view loads** (in parallel, the same pattern and error keys as `HotelDashboard.jsx`):
1. `listUnits()`;
2. `listReservations(estadiaEm(TODAY))`;
3. `listReservations({ status: 'checked_in' })`;
4. the range request;
5. `listReservations({ payment_status: 'pending,partial' })` filtered by `unpaidReservations(..., TODAY)`.

All reservation lists are merged with `uniaoPorId`. The lists passed to `contagemPorDia` are filtered to active vehicles.

**Layout** (as the hotel):
1. `TilesTendencia`;
2. `MareNoites tipo="rentacar"` with `curvaOcupacao(..., { regra: 'dia' })`;
3. the grid with `AgendaReservas tipo="rentacar"` on the left and `AttentionPanel` on the right;
4. `OcupacaoUnidades tipo="rentacar"` (wide over `diasSeguintes(TODAY, 14)`, compact over its first 7), with `mapaUnidades(..., 'dia')`;
5. the existing fleet section and detail card.

**Tiles** (ids `levantamentos`, `devolucoes`, `narua`, `receber`):

| id | PT label | EN label | value | delta | note |
|---|---|---|---|---|---|
| `levantamentos` | Levantamentos hoje | Pick-ups today | `contagemPorDia(..., 'check_in')` today | `variacaoSemana` | PT "{{n}} por confirmar" / "Todos confirmados"; EN "{{n}} to confirm" / "All confirmed" (count over active vehicles) |
| `devolucoes` | Devoluções hoje | Returns today | `contagemPorDia(..., 'check_out')` today | `variacaoSemana` | PT "{{n}} ainda na rua"; EN "{{n}} still out" (returns today still `checked_in`) |
| `narua` | Carros na rua hoje | Cars out today | `serieOcupadas(..., 'dia')` last value | `variacaoSemana` | PT "{{n}} de {{total}} viaturas"; EN "{{n}} of {{total}} vehicles" |
| `receber` | existing `dashboard.tiles.toReceive` | | as the hotel | | |

**Attention:** `buildAttentionItems({ docAlerts: computeDocAlerts(units, t), unpaid: porPagar }, t)`.

- [ ] **Step 1: Rewrite the failing tests**, keeping the existing mocks style plus a `ReservationDetailModal` mock. Keep the document-alert tests, the fleet test and "serviços a falhar". New or changed tests:
  - the four tiles show their labels, and `Carros na rua hoje` reads `2` with note `2 de 3 viaturas` for 3 active vehicles;
  - an overdue `checked_in` rental counts in `Carros na rua hoje` (the existing overdue test, now against the tile);
  - the same reservation from the three requests counts once;
  - the range request uses `stay_from` 13 days before `TODAY` and `stay_to` 14 days after;
  - a range of 1000 rows shows the truncation note at least twice, and the tiles have no sparkline and no delta badge while `Levantamentos hoje` keeps today's value;
  - the agenda lists a pickup and a return, and `Abrir reserva` opens the mocked modal;
  - `Requer atenção` lists a document alert and the unpaid rental;
  - the wide map's first column is `TODAY`;
  - in EN the tiles read `Pick-ups today` and the tide `Fleet tide`.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/RentacarDashboard.test.jsx`. Expected: FAIL.
- [ ] **Step 3:** Rewrite the view and add the tile keys in 4 languages.
- [ ] **Step 4:** Run `npx vitest run` (full suite), then `npm run build`. Expected: all PASS, build succeeds.
- [ ] **Step 5:** Commit `feat: novo Hoje do rent-a-car no estilo Mare`.

(The controller checks it in the browser against the mock API in rent-a-car mode at 375, 768 and 1280 px after this task.)

### Task 5: Rent-a-car demonstration seed

**Files:**
- Create: `backend/scripts/demo/seed-rentacar.sql`
- Modify: `backend/scripts/demo/LEIA-ME.md` (the rent-a-car seed and its check query)
- Modify: `backend/src/__tests__/demoSeedScripts.test.js` (run the seed-hotel structural checks for seed-rentacar.sql too)

**`seed-rentacar.sql`:** the same structure as `seed-hotel.sql` (read it first). That means:
- one `DO $$` block with the slug placeholder once, in the `v_slug` declaration;
- the `v_hoje` Cape Verde date, and `created_at` never later than `now()`;
- deterministic data;
- the same delete order;
- `@example.com` customers with no phones, and no `hold_expires_at`, vouchers or `whatsapp_*`.

Its own content:
- **Guard:** `is_demo = true` and `operator_type = 'rentacar'`.
- **Units:** 8 vehicles (7 `active`, 1 `inactive`):
  - `unit_type` from `Economico`, `Compacto`, `SUV`, `Pickup` and `Executivo`;
  - `name` = brand + model;
  - `description` = the `RentacarVehicleForm` JSON (`brand`, `model`, `year`, `plate` in Cape Verde style like `ST-12-AB`, `color`, `seats`, `transmission` `manual` or `automatico`, `fuel` `gasolina` or `diesel`, `amenities` [], `included_items` [], `seguro_expiry`, `iuc_expiry` and `inspecao_expiry` as dates relative to `v_hoje`, with one expiring within 30 days so "Requer atenção" shows a document alert, `current_km`, `next_revision_km`, `maintenance_history` []);
  - `base_price` 30–90 per day, `price_unit` `'day'`, `capacity` = seats.
- **Reservations,** with no overlapping rentals on the same vehicle:
  - today: 5 of 7 active vehicles out;
  - today: 2 pickups (1 `pending`, 1 `confirmed`, with `start_time` 09:00 and 15:30);
  - today: 2 returns (`checked_in`, `check_out = v_hoje`, `start_time` 11:00 and 18:00);
  - 1 overdue `checked_in` rental with `check_out = v_hoje - 1`;
  - the window from -10 to +14 days filled to about 40–90 % of the fleet;
  - 4–8 `checked_out` rentals per 30-day block over the last 12 months;
  - `total_price` = days × `base_price`, plus `chauffeur_price` 40 per day on one `Executivo` rental with `driver_included = true`;
  - exactly 2 unpaid `partial` rentals with `check_in <= v_hoje`;
  - sources and payments mixed as in the hotel seed;
  - `guests` 1–4.
- **Reviews:** 6 reviews, ratings 4 and 5, on distinct `checked_out` rentals.
- **End:** `RAISE NOTICE` with the counts.

- [ ] **Step 1: Write the failing tests:** extend `demoSeedScripts.test.js` so every structural check applied to `seed-hotel.sql` also runs on `seed-rentacar.sql`, and add a check that its guard requires `operator_type` `'rentacar'`.
- [ ] **Step 2:** Run `npx jest src/__tests__/demoSeedScripts.test.js` from `backend/`. Expected: FAIL (file missing).
- [ ] **Step 3:** Write the SQL and the LEIA-ME section. Do NOT run it against any database.
- [ ] **Step 4:** Run the same file, then `npx jest`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: script da conta de demonstracao do rent-a-car`.

---

## After the plan (controller, not a task)

1. Browser check after Task 4 (mock API in rent-a-car mode, 375, 768 and 1280 px).
2. Merge, deploy the frontend and push, when the owner says so.
3. Ask the owner to register the rent-a-car demonstration account and give the slug.
4. With authorisation, run `marcar-demo.sql`, then `seed-rentacar.sql`, then the check query.
