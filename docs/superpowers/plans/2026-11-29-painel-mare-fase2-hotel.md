# Painel Maré fase 2: Hoje do hotel e conta de demonstração do hotel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The hotel operator's "Hoje" gets the Maré look and content (tiles with tendency, an occupancy tide night by night, an agenda with detail, a 14-night room map), and a seed script fills a hotel demonstration account.

**Architecture:** Frontend only. A new pure logic module (`estadiasLogic.js`) computes occupied nights, series and the room map. Three new sibling widgets are built as reusable pieces for the rent-a-car plan:
- `MareNoites`, sharing the SVG drawing helpers with `MareDoDia`;
- `AgendaReservas`;
- `OcupacaoUnidades`.

`HotelDashboard.jsx` is rewritten around them. The demonstration data is SQL kept under `backend/scripts/demo/`, run by the controller with the owner's authorisation, never by a task.

**Tech Stack:** React 18, Vite, Tailwind 3, vitest + Testing Library (frontend), jest (backend), PostgreSQL (Supabase).

**Spec:** `docs/superpowers/specs/2026-11-29-painel-mare-fase2-design.md` (phase 1 spec, whose rules still apply: `docs/superpowers/specs/2026-11-25-painel-mare-design.md`).

## Global Constraints

- **Frontend only,** no backend code or schema change. The seed scripts are data files plus a jest test that reads them.
- **`components/ui/*` never changes.** No new dependencies.
- **Comments** in Portuguese without accents. Keep each file's line endings. No emojis.
- **"Today"** is `TODAY` from `pages/dashboard/shared.jsx`, the operator's local day.
- **Non-cancelled** = status `pending`, `confirmed`, `checked_in` or `checked_out` (`ativa` in `mareLogic.js`). `cancelled` and `no_show` never count.
- **Active room** = `status` not `inactive` or `maintenance` and `is_active !== false`.
- **Occupied night N:** non-cancelled, `check_in <= N < check_out`, on an active room, rooms counted once per night.
- **Tiles:**
  - 7-day sparkline and a delta against the same weekday last week; no badge when last week's value is 0;
  - "Por receber" is the activity tile exactly (`porReceber` over the unpaid list, count in the badge, `aviso` tone);
  - the occupancy delta is in percentage points.
- **Tide:** 7 nights before tonight to 14 after (22 points). The gold "now" line sits on tonight, and the y axis tops at the number of active rooms.
- **Range request:** one request from 13 days before today to 14 after: `listReservations(estadiaEm(somarDias(TODAY, -13), somarDias(TODAY, 14)))`. When `listaPossivelmenteCortada` is true for it, the widgets show phase 1's truncation note.
- **Accessibility and format:**
  - every chart is an SVG with `role="img"` and an `aria-label`; maps are `<table>`s with a caption;
  - agenda rows are `<button aria-pressed>`; touch targets are at least 44 px; figures use tabular numerals;
  - formats go through `utils/formatoLingua.js`; PT money keeps `€1860`;
  - every new string is in PT, EN, DE and NL; `i18nParity.test.js` and `painelSemPortuguesFixo.test.js` stay green;
  - layout works from 375 px to wide desktops.
- **The activity "Hoje" output must not change.** `MareDoDia.test.jsx`, `AgendaSaidas.test.jsx`, `OcupacaoDias.test.jsx`, `ActivityDashboard*.test.jsx` and `mareLogic.test.js` stay green, untouched except for the import change in Task 2.
- **Class tests** split className into whole tokens (`className.split(/\s+/)`), never substring checks.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Test commands** (run from `frontend/`): `npx vitest run <file>`, and the full suite `npx vitest run`. The backend (from `backend/`): `npx jest <file>`.

## Rulings made while planning (from reading the code)

- **Overstay:** a `checked_in` reservation whose `check_out <= TODAY` still counts as occupied for tonight only. The old view did this, and test "check-in feito com saída ultrapassada mantem o quarto ocupado" pins it. It is not projected into future nights.
- **"Abrir reserva"** opens the existing `components/reservations/ReservationDetailModal` (`{ reservationId, open, onClose }`, which loads by itself) inside the dashboard. The reservations page has no open-by-id route.
- **Hotel requests:**
  - the "Requer atenção" panel gains `unpaid: porPagar` (as activity), so the seeded unpaid stays show there;
  - the all-months `pending` request and the "Reservas pendentes", "Avaliação" and "Valor médio" tiles go away with StatTiles;
  - `HotelDashboard` stops using `useMolduraComum` and loads the unpaid list itself, `listReservations({ payment_status: 'pending,partial' })` filtered by `unpaidReservations(..., TODAY)`;
  - the rent-a-car and restaurant views keep `useMolduraComum` until their own plans.
- **Unit statuses:** the database CHECK allows only `active` or `inactive` for `units.status`, and the backend never writes `maintenance` or `cleaning`. So the seed cannot create rooms in maintenance or cleaning; it makes 11 active rooms and 1 inactive. The front code keeps reading those statuses, because they are harmless.
- **Notification of a pre-existing gap:** the hotel maintenance and cleaning alerts can never fire in production. Reported to the owner, not fixed here.

## Review Focus

1. **A hotel with active rooms and no bookings in the 22-night window:** the tide shows its calm empty state, never a flat line at 0 (phase 1 rule). Test in Task 2.
2. **Overstay:** a `checked_in` stay past its `check_out` counts tonight in the occupancy tile, the tide's tonight point and the map's today column, and nowhere else. Tests in Task 1 and Task 5.
3. **Duplicates:** the same reservation returned by the today, checked-in and range requests counts once everywhere. Tests in Task 1 (logic de-duplicates by id) and Task 5.
4. **Truncation:** a range list possibly cut at 1000 rows makes the tide and the map show the truncation note, and the tiles lose sparkline and delta but keep today's value. Test in Task 5.
5. **Bad references:** a reservation on an unknown or inactive room, or with missing `check_out` or `guests`, is skipped, with no crash and no count. Test in Task 1.

---

### Task 1: Occupancy logic for stays (`estadiasLogic.js`)

**Files:**
- Create: `frontend/src/pages/dashboard/estadiasLogic.js`
- Modify: `frontend/src/pages/dashboard/mareLogic.js` (export the existing private `somarDias(data, dias)`; no behaviour change)
- Test: `frontend/src/__tests__/estadiasLogic.test.js`

**Interfaces:**
- Consumes: from `mareLogic.js` `ativa`, `diasSeguintes(inicio, n)`, `somarDias` (now exported).
- Produces:
  - `unidadesAtivas(unidades) -> Unit[]`.
  - `ocupaNoite(reserva, noite: 'YYYY-MM-DD', hoje: 'YYYY-MM-DD') -> boolean`: non-cancelled and `check_in <= noite < check_out`. Also `true` when `noite === hoje`, `status === 'checked_in'` and `check_out <= hoje` (the overstay).
  - `ocupaDia(reserva, dia) -> boolean`: non-cancelled and `check_in <= dia <= check_out`. Exported for the rent-a-car plan; not used by the hotel.
  - `curvaOcupacao(reservas, unidades, hoje, { antes = 7, depois = 14, regra = 'noite' } = {}) -> { dias: [{ data, ocupadas }], capacidade, pico: { data, ocupadas } | null, hoje: { ocupadas, livres } }`:
    - `regra` is `'noite'` (uses `ocupaNoite`) or `'dia'` (uses `ocupaDia`, overstay not applied);
    - `capacidade` is `unidadesAtivas(unidades).length`;
    - `pico` is the first day with the maximum `ocupadas`, or `null` when the maximum is 0;
    - `livres = max(0, capacidade - ocupadas)`.
  - `contagemPorDia(reservas, fimData, n, campo: 'check_in' | 'check_out') -> number[]`: non-cancelled reservations whose `campo` equals each of the n days ending at `fimData`, oldest first.
  - `serieOcupacaoPct(reservas, unidades, fimData, n, hoje) -> number[]`: integer % per night for the n nights ending at `fimData`, using `ocupaNoite`. All zeros when there are no active rooms.
  - `mapaUnidades(reservas, unidades, dias: string[], hoje, regra = 'noite') -> { linhas: [{ unidadeId, nome, celulas: [{ data, ocupada }] }], total: [{ data, ocupadas, capacidade, pct }] }`: one row per active unit, in the order received; `pct` is an integer, or `null` when `capacidade` is 0.
  - `reservaDoEvento(evento, reservas) -> Reservation | null`: the reservation whose id is the part after `|` in `evento.id` (agendaTipos ids are `"<tipo>|<reservaId>"`).
- All functions de-duplicate reservations by `id` and skip reservations on units that are not active, or with no `check_in` or no `check_out`.

- [ ] **Step 1: Write the failing tests** in `estadiasLogic.test.js`, with `HOJE = '2026-11-29'`, three active rooms `q1 q2 q3` and one `inactive` room `q4`:
  - `ocupaNoite`: a stay 27→29 occupies 27 and 28 but not 29.
  - `ocupaNoite`: a `checked_in` stay 25→28 occupies `HOJE` (overstay) but not `'2026-11-30'`, and a `confirmed` stay 25→28 does not occupy `HOJE`.
  - `ocupaNoite`: `cancelled` and `no_show` never occupy.
  - `ocupaDia`: a 27→29 rental is out on 27, 28 and 29.
  - `curvaOcupacao`: has 22 `dias`, from `'2026-11-22'` to `'2026-12-13'`, with `capacidade` 3. With stays q1 28→30 and q2 29→01, `hoje` is `{ ocupadas: 2, livres: 1 }` and `pico` is `{ data: '2026-11-29', ocupadas: 2 }`.
  - `curvaOcupacao`: the same stay given twice (same id) counts once; a stay on `q4` or on an unknown unit id counts zero; a stay with no `check_out` counts zero.
  - `curvaOcupacao`: with active rooms and no stays, `pico` is `null` and every `ocupadas` is 0.
  - `contagemPorDia([...], HOJE, 14, 'check_out')`: has length 14 and the last value counts today's departures.
  - `serieOcupacaoPct`: with 3 active rooms and 2 occupied tonight, the last value is 67.
  - `mapaUnidades`: has 3 rows (q4 excluded), row q1 is `ocupada` on 29 and false on 30, and `total` on 29 is `{ ocupadas: 2, capacidade: 3, pct: 67 }`.
  - `reservaDoEvento({ id: 'chegada|r7' }, [{ id: 'r7' }])` returns that reservation; an unknown id returns `null`.
- [ ] **Step 2: Run** `npx vitest run src/__tests__/estadiasLogic.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `estadiasLogic.js` with the signatures above, and export `somarDias` from `mareLogic.js`.
- [ ] **Step 4: Run** the same file, then `npx vitest run src/__tests__/mareLogic.test.js`. Expected: both PASS.
- [ ] **Step 5: Commit** `feat: logica de ocupacao por noite para o painel Mare do hotel`.

### Task 2: The occupancy tide (`MareNoites`) and shared drawing helpers

**Files:**
- Create: `frontend/src/components/dashboard/mareDesenho.jsx` (moved out of `MareDoDia.jsx` unchanged: `caminhoSuave(pontos)`, `desenhaAoEntrar(el)`, `Numero({ valor, rotulo, destaque })`, and the constants `LARGURA` 760, `ALTURA` 210, `TOPO` 8, `BASE` 190)
- Modify: `frontend/src/components/dashboard/MareDoDia.jsx` (import them; no output change)
- Create: `frontend/src/components/dashboard/MareNoites.jsx`
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (keys under `dashboard.mare.nights.hotel.*`)
- Test: `frontend/src/__tests__/MareNoites.test.jsx`

**Interfaces:**
- Consumes: `curvaOcupacao` output (Task 1).
- Produces: `MareNoites({ curva, tipo = 'hotel', erro = null, cortada = false })`, where `tipo` picks the i18n branch `dashboard.mare.nights.<tipo>`. It renders:
  - the dark ocean card of `MareDoDia`, with heading id `mare-noites-titulo`;
  - three figures: peak (value, with label "Pico · {date}"), tonight (`curva.hoje.ocupadas`), and free (`curva.hoje.livres`);
  - the curve, with x evenly spaced over `curva.dias` and y from 0 to `curva.capacidade`;
  - the dashed sand "now" line and dot on the tonight index (7), and the darker mask after it;
  - date labels: every 2nd day on `md+`, and on phones only days −7, 0, +7 and +14; day number plus short weekday, via `formatarData`.
- Empty state (no figures, no chart) when `erro` is set, `curva.capacidade === 0` (key `.noUnits`), or `curva.pico === null` (key `.empty`).
- When `cortada` is true, the card shows the text of `dashboard.mare.truncated.days` under the figures.

**PT and EN copy** (DE and NL translated by the implementer):

| key | PT | EN |
|---|---|---|
| `title` | Maré da ocupação | Occupancy tide |
| `subtitle` | Quartos ocupados noite a noite | Rooms occupied night by night |
| `peak` | Pico · {{date}} | Peak · {{date}} |
| `tonight` | Esta noite | Tonight |
| `free` | Livres esta noite | Free tonight |
| `empty` | Sem quartos ocupados nestas noites. | No rooms booked on these nights. |
| `noUnits` | Ainda não há quartos activos para mostrar a maré. | There are no active rooms to show the tide yet. |
| `aria` | Quartos ocupados de {{from}} a {{to}}: pico de {{peak}} a {{date}}, {{now}} esta noite, de {{total}} quartos. | Rooms occupied from {{from}} to {{to}}: peak of {{peak}} on {{date}}, {{now}} tonight, out of {{total}} rooms. |

- [ ] **Step 1: Write the failing tests** in `MareNoites.test.jsx`:
  - it renders `Maré da ocupação`, the three figures with values `2`, `2` and `1` for the Task 1 example curve, and an `svg[role="img"]` whose `aria-label` contains `pico de 2` and `de 3 quartos`;
  - the now line's `left` style is `${(7/21)*100}%`;
  - with `capacidade: 0` it shows the `noUnits` text and no `svg`;
  - with `pico: null` it shows the `empty` text and no `svg`;
  - with `erro: 'x'` it shows `x`;
  - with `cortada` it shows the truncation text;
  - with the language set to `en` it renders `Occupancy tide` and `Free tonight`.
- [ ] **Step 2: Run** `npx vitest run src/__tests__/MareNoites.test.jsx`. Expected: FAIL.
- [ ] **Step 3: Extract** the helpers into `mareDesenho.jsx`, import them in `MareDoDia.jsx`, implement `MareNoites.jsx`, and add the keys in 4 languages.
- [ ] **Step 4: Run** `npx vitest run src/__tests__/MareNoites.test.jsx src/__tests__/MareDoDia.test.jsx src/__tests__/i18nParity.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: mare da ocupacao noite a noite (MareNoites)`.

### Task 3: Agenda with reservation detail (`AgendaReservas`)

**Files:**
- Create: `frontend/src/components/dashboard/AgendaReservas.jsx`
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (keys under `dashboard.reservasAgenda.*`)
- Test: `frontend/src/__tests__/AgendaReservas.test.jsx`

**Interfaces:**
- Consumes:
  - events from `eventosHotel` (`agendaTipos.js`: `{ id, tipo: 'chegada' | 'partida', inicio, inicioMin, titulo, detalhe, pendentes }`);
  - `reservaDoEvento` (Task 1);
  - `ordenarAgenda` (`agendaLogic.js`);
  - `ReservationDetailModal` (`components/reservations/ReservationDetailModal.jsx`);
  - `eurosDecimais` (`pages/reservations/shared`);
  - country names in the panel language via `Intl.DisplayNames(..., { type: 'region' })`, as `QuemSaoClientes` does.
- Produces: `AgendaReservas({ eventos, reservas, unidades, tipo = 'hotel', vazio, erro = null })`.
  - **Header:** the title `dashboard.agenda.title`, plus the summary `dashboard.agenda.summaryHotel` (`{ a, d }`, existing key).
  - **Rows:** ordered by `ordenarAgenda`. Each row is a `<button aria-pressed>`, at least 44 px tall, with the time in mono, a tone dot, the title and `detalhe`, and a pill:
    - "Por confirmar" (alert tone) when the reservation is `pending`;
    - else "Chegada" (ocean) or "Partida" (sand).
  - **Default selection:** the first row.
  - **Detail panel** (`<aside aria-label>`), from the selected event's reservation:
    - guest name, then country name (when `customer_country` is set);
    - room name, from `unidades` by `unit_id`;
    - entry and exit dates via `formatarData`, nights (`check_out − check_in`, at least 1) and guests;
    - status label (existing `dashboard.status.*` keys via the same map the old view used: `checked_in → active`, `checked_out → completed`);
    - "Por receber": `eurosDecimais(max(0, total_price − amount_paid))`;
    - the "Abrir reserva" button (44 px, the AgendaSaidas manifest-button style), which sets the modal's `reservationId`.
  - **Edge states:** `erro` replaces the list; with no events it shows `vazio`; when the reservation cannot be found, the panel shows the event's title and `detalhe` only, with no button.
  - `tipo` is accepted for the rent-a-car and restaurant plans; only `'hotel'` is implemented and tested here.

**PT and EN copy:**

| key | PT | EN |
|---|---|---|
| `detail` | Detalhe da reserva | Booking detail |
| `hint` | Escolha uma linha para ver o detalhe. | Pick a row to see its detail. |
| `guest` | Hóspede | Guest |
| `country` | País | Country |
| `room` | Quarto | Room |
| `checkIn` | Entrada | Check-in |
| `checkOut` | Saída | Check-out |
| `nights` | Noites | Nights |
| `people` | Pessoas | Guests |
| `status` | Estado | Status |
| `toReceive` | Por receber | To receive |
| `open` | Abrir reserva | Open booking |
| `pillArrival` | Chegada | Arrival |
| `pillDeparture` | Partida | Departure |
| `pillToConfirm` | Por confirmar | To confirm |

- [ ] **Step 1: Write the failing tests** in `AgendaReservas.test.jsx`, mocking `ReservationDetailModal` to render `modal:<id>` when open:
  - with one departure (11:00) and one pending arrival (14:00), the rows appear in that order, the first has `aria-pressed="true"`, and the pills read `Partida` and `Por confirmar`;
  - clicking the second row selects it, and the panel shows its guest, the country name `Alemanha` for `DE`, the room name, `2` nights and the text of `eurosDecimais(120)` to receive (for `total_price` 200 and `amount_paid` 80);
  - clicking `Abrir reserva` renders `modal:<that id>`;
  - an event whose reservation is missing shows no `Abrir reserva`;
  - `erro` shows the error text and no rows; no events shows `vazio`;
  - every row button carries the token `min-h-11` (whole-token check);
  - in EN it renders `Open booking` and `Germany`.
- [ ] **Step 2: Run** `npx vitest run src/__tests__/AgendaReservas.test.jsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the component and the keys in 4 languages.
- [ ] **Step 4: Run** the same file plus `src/__tests__/i18nParity.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: agenda do hotel com detalhe da reserva (AgendaReservas)`.

### Task 4: Room map for the next 14 nights (`OcupacaoUnidades`)

**Files:**
- Create: `frontend/src/components/dashboard/OcupacaoUnidades.jsx`
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (keys under `dashboard.mare.units.hotel.*`)
- Test: `frontend/src/__tests__/OcupacaoUnidades.test.jsx`

**Interfaces:**
- Consumes: `mapaUnidades` output (Task 1).
- Produces: `OcupacaoUnidades({ mapa, dias, tipo = 'hotel', compacto = false, erro = null, cortada = false })`.
  - **Wide view:** a `<table>` with `<caption class="sr-only">`. The first body row is the total ("Ocupação", one cell per day with `pct%` using `OcupacaoDias`'s four ocean steps, `—` when `pct` is null). Then one row per unit, whose cell is `bg-ocean-700` with text "Ocupado" in the `title` when `ocupada`, or `bg-ocean-50` "Livre" when not.
  - **Columns:** day headers as in `OcupacaoDias` (short weekday plus day number, darker weekends, `aria-label` with the long weekday). It scrolls sideways inside its card; the table keeps `min-w-[760px]`.
  - **Legend:** Livre and Ocupado.
  - **Compact view:** title `dashboard.activity.next7Days` (existing key), with 7 bars whose height is the total `pct` and `aria-label` `{{day}}: {{pct}}%`.
  - **Edge states:** `erro` shows the error text; `cortada` shows `dashboard.mare.truncated.days` and dashes instead of values; no rows shows `.empty`.

**PT and EN copy:**

| key | PT | EN |
|---|---|---|
| `title` | Quartos nos próximos 14 dias | Rooms over the next 14 days |
| `subtitle` | Ocupado ou livre, noite a noite | Booked or free, night by night |
| `total` | Ocupação | Occupancy |
| `busy` | Ocupado | Booked |
| `free` | Livre | Free |
| `unit` | Quarto | Room |
| `caption` | Quartos ocupados por noite nos próximos 14 dias | Rooms booked per night over the next 14 days |
| `empty` | Ainda não há quartos activos. | There are no active rooms yet. |
| `barAria` | {{day}}: {{pct}}% | {{day}}: {{pct}}% |

- [ ] **Step 1: Write the failing tests** in `OcupacaoUnidades.test.jsx`:
  - for the Task 1 example over 14 days, the table has a caption, 1 total row plus 3 room rows, the total cell for 29 reads `67%`, room q1's 29 cell has the token `bg-ocean-700` and its 30 cell the token `bg-ocean-50`;
  - `compacto` renders 7 elements with `role="img"`, and the first `aria-label` ends in `67%`;
  - `cortada` shows the truncation text and no `%` values;
  - `erro` shows the error text;
  - EN renders `Rooms over the next 14 days`.
- [ ] **Step 2: Run** `npx vitest run src/__tests__/OcupacaoUnidades.test.jsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the component (reuse the step colours by copying the four step classes; do not import from `OcupacaoDias.jsx` internals) and the keys in 4 languages.
- [ ] **Step 4: Run** the same file plus `src/__tests__/i18nParity.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: mapa dos quartos nos proximos 14 dias (OcupacaoUnidades)`.

### Task 5: The new hotel "Hoje"

**Files:**
- Modify: `frontend/src/pages/dashboard/HotelDashboard.jsx` (rewrite of the view; the room map section and its detail overlay stay as they are)
- Modify: `frontend/src/i18n/{pt,en,de,nl}.json` (tile keys under `dashboard.mare.hotel.*`; remove keys only if no other file uses them, checked by grep)
- Modify: `frontend/src/__tests__/HotelDashboard.test.jsx`, and any of `dashboard.smoke.test.jsx`, `dashboardMoldura.test.jsx` or `dashboardUi.test.jsx` that assert the old hotel HeroCard or StatTiles
- Test: `frontend/src/__tests__/HotelDashboard.test.jsx`

**Interfaces:**
- Consumes:
  - Tasks 1 to 4;
  - `TilesTendencia`, `AttentionPanel`, `buildAttentionItems`, `unpaidReservations`, `porReceber`, `eventosHotel`, `uniaoPorId`, `TODAY`;
  - `variacaoSemana` and `variacaoSemanaPct` (`mareLogic.js`);
  - `listaPossivelmenteCortada` (`resumoLogic.js`);
  - `eurosInteiros` (`pages/reservations/shared`).
- Produces: nothing new for later tasks.

**What the view loads** (in parallel; each request falls to `null` on failure, read as an empty list, and the screen shows the phase 1 error keys `dashboard.mare.errors.today`, `.units` and `.days`):
1. `listUnits()`;
2. `listReservations(estadiaEm(TODAY))`;
3. `listReservations({ status: 'checked_in' })`;
4. the range request (Global Constraints);
5. `listReservations({ payment_status: 'pending,partial' })`.

All reservation lists are merged with `uniaoPorId` before counting.

**Layout** (top to bottom):
1. `TilesTendencia`;
2. `MareNoites tipo="hotel"`;
3. the grid `lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]` with `AgendaReservas` on the left and `AttentionPanel` on the right;
4. `OcupacaoUnidades` (`hidden md:block` wide over the 14 days from today; `md:hidden` compact over 7);
5. the existing room map section and its overlay.

HeroCard, StatTiles, Shortcuts and NextDaysStrip are no longer rendered by the hotel view.

**Tiles** (ids `chegadas`, `partidas`, `ocupacao`, `receber`):

| id | PT label | EN label | value | delta | note |
|---|---|---|---|---|---|
| `chegadas` | Chegadas hoje | Arrivals today | `contagemPorDia(..., 'check_in')` today | `variacaoSemana` | PT "{{n}} por confirmar" when any are pending, else "Todas confirmadas"; EN "{{n}} to confirm" / "All confirmed" |
| `partidas` | Partidas hoje | Departures today | `contagemPorDia(..., 'check_out')` today | `variacaoSemana` | PT "{{n}} ainda no hotel"; EN "{{n}} still in" (departures today still `checked_in`) |
| `ocupacao` | Ocupação esta noite | Occupancy tonight | `serieOcupacaoPct` last value + `%` | PT and EN "{{d}} pp" from `variacaoSemana` on the % values | PT "{{n}} de {{total}} quartos"; EN "{{n}} of {{total}} rooms" |
| `receber` | the existing `dashboard.tiles.toReceive` | | as the activity tile | | |

- **Series:** each tile's series is the last 7 values of a 14-day series ending today, and "last week" is index 6.
- **Failures:** if the today request failed, the tiles show `—` (the activity rule). If the range list is null or possibly cut, the tiles keep today's value with no series and no delta, and `MareNoites` and `OcupacaoUnidades` get `cortada`, or `erro` when it is null.

**Attention:** `buildAttentionItems({ maintenance, unconfirmed, cleaning, unpaid: porPagar }, t)`, keeping the old view's three inputs.

- [ ] **Step 1: Rewrite the failing tests** in `HotelDashboard.test.jsx`. Keep the existing mocks and test data style, and add a mock for `ReservationDetailModal`. Replace tests that assert HeroCard or StatTiles text, and keep the attention-panel, room-map and "serviços a falhar" tests. The new tests:
  - the four tiles render with labels `Chegadas hoje`, `Partidas hoje`, `Ocupação esta noite`, `Por receber`, and occupancy reads `67%` with note `2 de 3 quartos` for 3 active rooms and 2 occupied tonight;
  - a `checked_in` stay whose `check_out` is yesterday counts in `Ocupação esta noite` (the existing overstay test, now against the tile);
  - the same reservation returned by the today, checked-in and range mocks counts once in the tiles;
  - the range request is called with `stay_from` 13 days before `TODAY` and `stay_to` 14 days after;
  - a range mock returning 1000 rows shows the truncation note, and the tiles have no sparkline (`svg` inside `[data-tile]`);
  - the agenda shows a departure row and an arrival row, and clicking the arrival then `Abrir reserva` renders the mocked modal with its id;
  - `Requer atenção` lists the unpaid reservation;
  - the room map still renders the rooms;
  - in EN the tiles read `Arrivals today` and the tide `Occupancy tide`.
- [ ] **Step 2: Run** `npx vitest run src/__tests__/HotelDashboard.test.jsx`. Expected: FAIL.
- [ ] **Step 3: Rewrite** `HotelDashboard.jsx` as above, and add the tile keys in 4 languages.
- [ ] **Step 4: Run** the full suite, `npx vitest run`. Expected: all PASS (fix other dashboard tests only where they asserted the removed hotel UI). Then `npm run build`. Expected: success.
- [ ] **Step 5: Verify in the browser** against the local mock API in hotel mode (the controller supplies the mock launcher; extend its data so it has 12 rooms and stays around today if needed; the mock lives outside the repository). Check at 375, 768 and 1280 px:
  - no console errors;
  - `main.scrollWidth - main.clientWidth` is 0;
  - the tide, agenda detail, modal and map all render.

  Report the measurements in the task report.
- [ ] **Step 6: Commit** `feat: novo Hoje do hotel no estilo Mare`.

### Task 6: Hotel demonstration scripts

**Files:**
- Create: `backend/scripts/demo/marcar-demo.sql`
- Create: `backend/scripts/demo/seed-hotel.sql`
- Create: `backend/scripts/demo/LEIA-ME.md` (how the controller runs them: replace the placeholder, ask the owner, run through the database tool, run the check query)
- Test: `backend/src/__tests__/demoSeedScripts.test.js` (jest; reads the files as text)

**Interfaces:** none in code. Both scripts take the operator slug as the literal placeholder `__SLUG__`, replaced by the controller before running. Each script is one `DO $$ ... $$;` block, so it is atomic.

**`marcar-demo.sql`:**
- Finds the operator by slug.
- `RAISE EXCEPTION` if the operator is not found, or if it has any reservation. This stops it marking a real operator, because a freshly registered demo account has none.
- Sets `is_demo = true`, `plan = 'business'`, `plan_status = 'active'`, `plan_paid_until = now() + interval '10 years'`, `trial_ends_at = now() + interval '10 years'`, `onboarding_complete = true`, `tour_completed_at = now()`, `timezone = 'Atlantic/Cape_Verde'`.
- Sets `island_id` to the island of `sal-adventures-demo` when the account has none.

**`seed-hotel.sql`:**
- **Guard:** `RAISE EXCEPTION` unless the operator exists, has `is_demo = true` and has `operator_type = 'hotel'`.
- **Delete,** for that operator only, in this order: reviews, orders, reservations, customers, units.
- **Units:** 12 rooms, 11 `active` and 1 `inactive`.
  - `unit_type` from `'Double'`, `'Twin'` and `'Suite'` (the `HotelRoomForm` values);
  - `name` as `'<number> — <name>'`, for example `'101 — Vista Mar'`;
  - `description` is the JSON `HotelRoomForm` writes (`number`, `name`, `floor`, `view`, `capacity_kids` 0, `amenities` [], `included_items` [], `important_info` null, `description` null, `price_low`/`price_mid`/`price_high`/`price_peak` null);
  - `capacity` 2 (suites 3), `base_price` 85 Twin, 95 Double, 160 Suite, `conect_status` `'draft'`.
- **Reservations,** every date written as `current_date + <offset>`, deterministic (no `random()`):
  - nights booked over the 22-night window between about 55 % and 95 % of the 11 active rooms, with weekends higher;
  - tonight: 8 of the 11 rooms (73 %);
  - today: 3 arrivals (1 `pending`, 2 `confirmed`), 2 departures (`checked_in` with `check_out = current_date`), and at least 4 more in-house `checked_in`;
  - past stays (`check_out < current_date`) are `checked_out`;
  - over the 12 previous months, 4 to 8 `checked_out` stays per month;
  - `total_price` = nights × `base_price`; `payment_status` and `amount_paid` are consistent (`paid` gives the total, `partial` 30 %, `pending` 0);
  - exactly 2 stays with `check_in <= current_date` that are `confirmed`, `checked_in` or `checked_out` and `partial`, so "Por receber" and "Requer atenção" show them;
  - sources about 40 % `direct`, 30 % `booking_com`, 15 % `airbnb` and 15 % `public`;
  - `payment_method` from `'cash'`, `'transfer'` and `'paypal'`;
  - `guests` from 1 to the room's capacity;
  - `customer_country` from PT, DE, GB, FR, IT, NL, CV, US, BE and ES;
  - `created_at` set to `check_in` minus a lead of 3 to 60 days;
  - `hold_expires_at`, `voucher_id`, `customer_phone` and every `whatsapp_*` column are left null.
- **Customers:** one row per fictional person, unique `email` at `@example.com`, `country_code` set, `language` `'pt'` or `'en'`. Reservations reference them by `customer_id`. `total_visits` and `total_spent` are updated at the end from that customer's `checked_out` stays.
- **Reviews:** 8 reviews, ratings 4 and 5, short PT and EN comments, `is_public = true`, on distinct `checked_out` reservations, with `customer_id` set and `created_at` one day after `check_out`.
- **End:** `RAISE NOTICE` with counts of units, reservations, customers and reviews.

**`LEIA-ME.md`** also gives the check query the controller runs after a seed, returning tonight's occupied count, today's arrivals and departures, and the unpaid count.

- [ ] **Step 1: Write the failing jest test** `demoSeedScripts.test.js`. For each of the two files:
  - it contains `__SLUG__`;
  - it contains `RAISE EXCEPTION`;
  - it is a single `DO $$` block.

  For `seed-hotel.sql` also:
  - it contains `is_demo` and `operator_type` in the guard;
  - no email literal outside `@example.com` (regex over `'[^']+@[^']+'`);
  - no date literal (`/\d{4}-\d{2}-\d{2}/`) and no `random(`;
  - no `customer_phone`, `hold_expires_at` or `whatsapp_` assignments;
  - the delete statements appear in the order reviews, orders, reservations, customers, units.

  For `marcar-demo.sql`: it refuses when reservations exist (it contains a `reservations` count check before the `UPDATE`).
- [ ] **Step 2: Run** `npx jest src/__tests__/demoSeedScripts.test.js` from `backend/`. Expected: FAIL (files missing).
- [ ] **Step 3: Write** the two SQL files and `LEIA-ME.md` as specified. Do NOT run them against any database: running is the controller's job, with the owner's authorisation.
- [ ] **Step 4: Run** the same jest file. Expected: PASS. Then run the whole backend suite, `npx jest`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scripts da conta de demonstracao do hotel`.

---

## After the plan (controller, not a task)

1. Merge, deploy the frontend and push, when the owner says so.
2. Ask the owner to register the hotel demonstration account and give the slug.
3. With authorisation, run `marcar-demo.sql`, then `seed-hotel.sql`, then the check query.
4. Ask the owner to log in and look at the account.
