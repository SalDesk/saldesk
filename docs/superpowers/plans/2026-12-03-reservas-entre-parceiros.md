# Reservas entre parceiros, fase 1 (passeios e actividades) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A seller operator adds a partner's tour or activity to one of its own reservations. The service comes with the partner's real places and enters the provider's calendar already confirmed. Both sides then see what is owed, and the provider marks it paid.

**Architecture:**
- **Part A, Tasks 1-3:** fix the three prerequisites from the 2026-12-03 verification. Part A can be merged and deployed on its own.
- **Part B, Tasks 4-14:** build the feature with two linked reservations (option A).
- **Data:** two new tables, `partner_offers` and `partner_bookings`, in migration 079.
- **SQL functions:** three PL/pgSQL functions do the multi-row writes in one transaction:
  - create;
  - cancel;
  - mark paid.
  This means a failure can never leave half a booking.
- **Backend:** new routes `/partner-offers` and `/partner-bookings`, plus hooks in `reservationsController.mudarStatus`.
- **Frontend:**
  - an offer section in the tour form;
  - a partner-services section in the reservation;
  - an "Contas" tab in Parcerias.

**Tech Stack:** Node/Express + jest (backend), React 18 + Vite + Tailwind + vitest/Testing Library (frontend), Supabase Postgres.

**Spec:** `docs/superpowers/specs/2026-12-03-reservas-entre-parceiros-design.md`. Read it whole, including "Escolhas minhas depois da revisão" and "Respostas do dono depois da revisão".

## Global Constraints

- **Branch:** work on branch `feat/reservas-entre-parceiros` from `main`, in `C:\Users\RITS DELGADO\saldesk-recuperacao`. Never touch `C:\Users\RITS DELGADO\saldesk`.
- **Production database:** never write to it.
  - Migration 079 is applied by the controller only, with the owner's authorisation in chat, before the backend is deployed.
  - Read-only queries are fine.
- **Git:** no `git pull` on the VPS. No deploy or push without the owner's explicit request.
- **Commits:** every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Code style:**
  - comments in Portuguese without accents;
  - keep each file's line endings;
  - no emojis;
  - no new dependencies;
  - `components/ui/*` does not change.
- **Error codes:** every new backend error code gets a translation in `errors.code` of `frontend/src/i18n/en.json`, `de.json` and `nl.json` in the same task.
  - `frontend/src/__tests__/mensagemErro.test.js` reads `backend/src` and fails otherwise.
  - Run it in every backend task that adds a code.
- **Error responses:** server error bodies are `{ error: '<texto pt>', code: '<CODE>' }`. The Portuguese texts are fixed in the table below.
- **UI copy:**
  - every visible string goes through `useT()`, with keys added to `pt.json`, `en.json`, `de.json` and `nl.json`;
  - the Portuguese copy below is exact;
  - English, German and Dutch copy is the implementer's translation.
- **Money and dates:**
  - "today" in Cabo Verde comes from `hojeEHoraCaboVerde()` (backend `helpers/bookingHelpers.js`);
  - Cabo Verde time is UTC-1;
  - money values are rounded to cents with `Math.round(x * 100) / 100`.
- **Who can use it:** only the operator. New routes use `auth` + `requireOperator` + `requirePlanActive`, like `routes/partners.js`. Staff (beach sellers) are out of scope.
- **Silence towards the tourist:** a reservation with `source = 'partner'` never triggers any customer contact (spec section 3). Notices go to operators only, by panel notification plus email to `operators.email`. No WhatsApp.

### New backend error codes (Portuguese text is exact)

| Code | HTTP | Text |
|------|------|------|
| `PARTNER_OFFER_NEEDS_SLOTS` | 400 | Para partilhar com parceiros, o passeio precisa de horários com lugares |
| `PARTNER_OFFER_INVALID` | 400 | Preço de parceiro, base ou prazo de cancelamento inválidos |
| `PARTNER_NOT_PARTNER` | 403 | Este operador não é seu parceiro |
| `PARTNER_CURRENCY_MISMATCH` | 409 | Este parceiro usa outra moeda. Por agora, só é possível reservar serviços de parceiros com a mesma moeda. |
| `PARTNER_OFFER_UNAVAILABLE` | 404 | Este serviço já não está disponível para parceiros |
| `PARTNER_RESERVATION_NOT_ELIGIBLE` | 409 | Só pode juntar serviços de parceiros a reservas pendentes ou confirmadas, de hoje em diante |
| `PARTNER_DATE_OUT_OF_STAY` | 400 | A data do serviço tem de estar dentro das datas da reserva |
| `PARTNER_UNAVAILABLE` | 409 | O parceiro não tem vagas suficientes neste horário |
| `PARTNER_CANCEL_DEADLINE` | 409 | O prazo de cancelamento deste serviço já passou. Fale com o parceiro. |
| `PARTNER_BOOKING_NOT_ACTIVE` | 409 | Este serviço de parceiro já foi cancelado |
| `PARTNER_BOOKING_LOCKED` | 409 | Numa reserva de parceiro, a data e as pessoas não se mudam. O vendedor pode cancelar e reservar de novo. |
| `PARTNER_BOOKING_LINKED` | 409 | Esta reserva está ligada a um serviço de parceiro. Cancele-a em vez de a apagar. |
| `PARTNER_COUNTS_AUTOMATIC` | 409 | Com operadores SalDesk, as reservas são contadas automaticamente |
| `PARTNER_MESSAGES_DISABLED` | 409 | As reservas de parceiro não recebem mensagens automáticas |
| `PARTNER_PAY_INVALID` | 400 | Escolha os serviços e o método de pagamento (transferência ou numerário) |
| `INVALID_MONTH` (already exists, translated; reuse the text) | 400 | Mês inválido (YYYY-MM) |

## Review Focus

1. **Two sellers book the last places of the same slot at the same moment.** The provider must never end up over capacity.
   - `criar_reserva_parceiro` locks the unit row and recounts inside the transaction.
   - Task 4 has the live check for this.
2. **The seller cancels its own reservation after the deadline.** The seller's reservation is cancelled, but the provider's reservation and the debt stay. The provider gets the "late" notice.
   - Task 8: test `cancelar reserva do vendedor depois do prazo mantem a do prestador`.
3. **A seller reservation that was already paid gets a partner service added.**
   - `payment_status` becomes `partial`.
   - When the service is removed again it goes back to `paid`.
   - A `paid` reservation with `amount_paid` null is treated as fully paid at the old total.
   - Task 4 has the live check for this.
4. **The partnership is removed while offers and bookings exist.**
   - Offers disappear from that partner's list.
   - Existing partner bookings and the debt stay.
   - Task 5: test `ofertas de ex-parceiro nao aparecem`.
5. **The provider edits or deletes a partner reservation.**
   - Changing the date or guests gives 409 `PARTNER_BOOKING_LOCKED`.
   - Deleting either linked reservation gives 409 `PARTNER_BOOKING_LINKED`.
   - Editing the notes still works.
   - Task 7.

---

# Part A — Prerequisites

### Task 1: Calendar shows same-day reservations

**Files:**
- Modify: `backend/src/controllers/calendarController.js:22-30` (`getCalendar`)
- Test: `backend/src/__tests__/calendarMesmoDia.test.js` (create)

**Interfaces:**
- Produces: `GET /calendar` reservations also carry `source` and `start_time`. Task 12 reads `source`.

- [ ] **Step 1: Write the failing test.**
  - Mock `../config/supabase` the way `criarReservaConfirmacao.test.js` does, with a builder that records the calls.
  - Mock `../helpers/otaSyncHelper`.
  - The `reservations` query resolves to the following rows, with `start='2026-12-10'` and `end='2026-12-16'`:

```js
const LINHAS = [
  { id: 'tour', check_in: '2026-12-10', check_out: '2026-12-10', status: 'confirmed' },   // um so dia, no 1.o dia
  { id: 'saiu', check_in: '2026-12-08', check_out: '2026-12-10', status: 'confirmed' },   // hotel que sai no 1.o dia
  { id: 'hotel', check_in: '2026-12-09', check_out: '2026-12-12', status: 'confirmed' },
];
it('inclui reservas de um so dia no primeiro dia do periodo', async () => {
  await getCalendar({ query: { start: '2026-12-10', end: '2026-12-16' }, operator: { id: 'op1' } }, res, next);
  const ids = res.json.mock.calls[0][0].data.reservations.map((r) => r.id);
  expect(ids).toEqual(expect.arrayContaining(['tour', 'hotel']));
  expect(ids).not.toContain('saiu');
});
it('pede source e start_time', async () => { /* select das reservations contem 'source' e 'start_time' */ });
```

- [ ] **Step 2: Run the test and see it fail.**
  - Run: `cd backend && npx jest src/__tests__/calendarMesmoDia.test.js`
  - Expected: FAIL. `tour` is missing because the query filters `.gt('check_out', start)`. The mock should apply `gt`/`gte` to the rows, so write it to filter.

- [ ] **Step 3: Change the query in `getCalendar`.**
  - Use `.gte('check_out', start)` instead of `.gt('check_out', start)`.
  - Then filter in JS: keep `r` when `r.check_out > start || r.check_in === r.check_out`.
  - Add `source, start_time` to the select.

- [ ] **Step 4: Run the test and see it pass.**
  - Run: `cd backend && npx jest src/__tests__/calendarMesmoDia.test.js`
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `fix: calendario mostra reservas de um so dia`

### Task 2: Cancel and Check-in actually change the status

**Files:**
- Modify: `frontend/src/pages/Calendar.jsx:239-250` (`handleStatusChange`) and its imports.
- Modify: `frontend/src/pages/reservations/ActivityTable.jsx:111-121` (row menu).
- Modify: the i18n files (`pt/en/de/nl.json`).
- Test: `frontend/src/__tests__/Calendar.test.jsx` and `frontend/src/__tests__/ReservationsActivityTable.test.jsx` (add cases).

**Interfaces:**
- Consumes: `changeStatus(id, status)` from `services/reservationsService.js`, which calls `PUT /reservations/:id/status`.

- [ ] **Step 1: Write the failing tests.**
  - `Calendar.test.jsx`:
    - mock `changeStatus` in the existing `reservationsService` mock;
    - open a confirmed reservation's detail and click Cancelar;
    - expect `changeStatus` to have been called with `(id, 'cancelled')` and `updateReservation` not to have been called;
    - with Check-in, expect `(id, 'checked_in')`;
    - when `changeStatus` rejects with `{ response: { data: { error: 'Transição não permitida', code: 'INVALID_TRANSITION' } } }`, the text `Transição não permitida` is shown on screen.
  - `ReservationsActivityTable.test.jsx`:
    - a `confirmed` row's "..." menu has `Cancelar reserva`;
    - with `window.confirm` returning true, clicking it calls `changeStatus('r1', 'cancelled')` and `onUpdate` with the result;
    - `cancelled`, `no_show` and `checked_out` rows do not have the item.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd frontend && npx vitest run src/__tests__/Calendar.test.jsx src/__tests__/ReservationsActivityTable.test.jsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement the calendar change.**
  - In `Calendar.jsx`, `handleStatusChange` calls `changeStatus` (import it from `reservationsService`).
  - On error, it shows `mensagemErro(err, t)` in the detail modal instead of `console.error`.
  - Remove the `updateReservation` import only if nothing else uses it. Drag still uses it.

- [ ] **Step 4: Implement the Activity table change.**
  - Add the menu item `cancelar` with:
    - label key `reservations.actions.cancelReservation`, pt `Cancelar reserva`;
    - the `XCircle` icon;
    - `danger: true`.
  - It shows for `pending`, `confirmed` and `checked_in`.
  - It asks `window.confirm(t('reservations.confirmCancel', { name: r.customer_name }))`, pt `Cancelar a reserva de {name}?`.
  - Then it calls `changeStatus(r.id, 'cancelled')` and `onUpdate(updated)`.

- [ ] **Step 5: Run the tests and see them pass.**
  - Run: the same command, then the whole suite with `cd frontend && npx vitest run`.
  - Expected: PASS.

- [ ] **Step 6: Commit.**
  - Message: `fix: cancelar e check-in no calendario e cancelar nas reservas de actividades`

### Task 3: Removing an accepted partnership removes both sides

**Files:**
- Modify: `backend/src/controllers/partnersController.js:60-81` (`eliminar`)
- Test: `backend/src/__tests__/parceriaRemover.test.js` (create)

- [ ] **Step 1: Write the failing tests.**
  - Supabase mock: the `partners` builder records `.delete()` and the `.eq` calls.
  - Test `remover parceria aceite apaga as duas linhas e avisa o outro lado`:
    - the row has `{ status: 'accepted', partnership_group_id: 'g1', partner_operator_id: 'op2' }`;
    - expect the delete to filter `partnership_group_id = 'g1'`;
    - expect a `notifications` insert `{ operator_id: 'op2', notification_type: 'partnership_ended', content: 'Teste A terminou a parceria', link: '/parcerias' }`, with `req.operator.name = 'Teste A'`.
  - Test `remover parceria recusada so apaga a propria linha`: expect the delete to filter `id` and `operator_id`.
  - Test `remover pedido pendente continua a apagar as duas`: this is the existing behaviour.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd backend && npx jest src/__tests__/parceriaRemover.test.js`
  - Expected: the accepted case FAILS.

- [ ] **Step 3: Implement.**
  - Statuses `pending` and `accepted` with a `partnership_group_id` delete by group.
  - `accepted` also calls `notificarOperador(linha.partner_operator_id, 'partnership_ended', \`${req.operator.name} terminou a parceria\`, '/parcerias')`.
  - Add `partner_operator_id` to the select.
  - Update the comment.

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `fix: remover parceria aceite apaga os dois lados`

---

# Part B — Reservas entre parceiros

### Task 4: Migration 079 (tables, origin `partner`, transactional functions)

**Files:**
- Create: `database/079_reservas_entre_parceiros.sql`
- Test: `backend/src/__tests__/migracao079.test.js` (create). It reads the SQL file as text, the same way `demoSeedScripts.test.js` reads SQL.

**Interfaces:**
- **Table `partner_offers`:**
  - `id uuid pk default gen_random_uuid()`;
  - `operator_id uuid not null references operators(id) on delete cascade`;
  - `unit_id uuid not null unique references units(id) on delete cascade`;
  - `partner_price numeric(10,2) not null check (>= 0)`;
  - `price_basis text not null default 'per_person' check in ('per_person','per_booking')`;
  - `cancel_hours integer not null default 24 check (>= 0 and <= 720)`;
  - `active boolean not null default true`;
  - `created_at` and `updated_at timestamptz not null default now()`.
- **Table `partner_bookings`:**
  - `id uuid pk`;
  - `seller_operator_id` and `provider_operator_id`: `uuid not null references operators(id)`;
  - `seller_reservation_id uuid not null references reservations(id) on delete restrict`;
  - `provider_reservation_id uuid not null unique references reservations(id) on delete restrict`;
  - `offer_id uuid null references partner_offers(id) on delete set null`;
  - `unit_name text not null`;
  - `service_date date not null`;
  - `start_time time not null`;
  - `guests integer not null check (> 0)`;
  - `partner_price numeric(10,2) not null check (>= 0)`. This is the total owed for the booking.
  - `sale_price numeric(10,2) not null check (>= 0)`;
  - `currency text not null`;
  - `cancel_deadline timestamptz not null`;
  - `status text not null default 'active' check in ('active','cancelled_by_seller','cancelled_by_provider')`;
  - `paid_at timestamptz null`;
  - `paid_method text null check in ('transfer','cash')`;
  - `created_at` and `updated_at`.
  - Indexes on `(seller_operator_id, service_date)`, `(provider_operator_id, service_date)` and `(seller_reservation_id)`.
- **Origin check:** `reservations_source_check` is recreated with the 038 list plus `'partner'`.
- **RLS:** enable it on both tables with no policies. Only the service role reaches them, like the other backend-only tables.
- **SQL functions:** all have `language plpgsql`, `set search_path = public, pg_temp`, and qualified table names (see `059_security_fixes.sql`).
  - Any error is raised with `raise exception '<CODE>'`. The backend maps the message to the HTTP code.
- **Payment rule after a total change** (used by functions 1 and 2):
  - only when `payment_status in ('paid','partial')`;
  - `paid_ref = coalesce(amount_paid, <old total_price> if payment_status = 'paid' else 0)`;
  - the new status is `'paid'` if `paid_ref >= new total`, else `'partial'`;
  - when `amount_paid` was null and the status was `paid`, also set `amount_paid = paid_ref`.
- **Function 1:**

  ```
  public.criar_reserva_parceiro(p_provider_operator_id uuid, p_unit_id uuid, p_customer_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text, p_service_date date, p_start_time time, p_guests int, p_capacity int, p_partner_total numeric, p_notes text, p_seller_operator_id uuid, p_seller_reservation_id uuid, p_offer_id uuid, p_unit_name text, p_sale_price numeric, p_currency text, p_cancel_deadline timestamptz) returns uuid
  ```

  In order:
  1. Lock the seller reservation `for update`. If it is not found under `p_seller_operator_id`, or its status is not in (`pending`,`confirmed`), raise `PARTNER_RESERVATION_NOT_ELIGIBLE`.
  2. Lock the unit row `for update` (`units.id = p_unit_id and operator_id = p_provider_operator_id`).
  3. Recount the guests of `reservations` where `unit_id`, `check_in = p_service_date`, `start_time = p_start_time` and `status in ('pending','confirmed','checked_in')`. Any `is_group_booking` row counts as full. If the count plus `p_guests` is over `p_capacity`, raise `PARTNER_UNAVAILABLE`.
  4. Insert the provider reservation:
     - `operator_id`, `unit_id`, `customer_id`, `customer_name`, `customer_email`, `customer_phone`;
     - `check_in = check_out = p_service_date`, `start_time`;
     - `guests`, `total_price = p_partner_total`;
     - `status 'confirmed'`, `source 'partner'`, `payment_status 'pending'`;
     - `notes = p_notes`;
     - `is_group_booking false`, `whatsapp_opt_in false`.
  5. Insert the `partner_bookings` row.
  6. Add `p_sale_price` to the seller reservation's `total_price` and apply the payment rule.
  7. Return the `partner_bookings.id`.
- **Function 2:**

  ```
  public.cancelar_reserva_parceiro(p_id uuid, p_novo_estado text, p_cancelar_prestador boolean, p_ajustar_total boolean) returns void
  ```

  - Lock the row. If its status is not `active`, raise `PARTNER_BOOKING_NOT_ACTIVE`.
  - Set the status to `p_novo_estado` (it must be one of the two cancelled values).
  - If `p_cancelar_prestador` is set, cancel the provider reservation when its status is in (`pending`,`confirmed`,`checked_in`).
  - If `p_ajustar_total` is set, subtract `sale_price` from the seller reservation's total (floor at 0) and apply the payment rule.
- **Function 3:**

  ```
  public.marcar_reservas_parceiro_pagas(p_provider_operator_id uuid, p_ids uuid[], p_method text, p_date date) returns int
  ```

  - It only touches rows with `id = any(p_ids)`, `provider_operator_id = p_provider_operator_id`, `status = 'active'` and `paid_at is null`.
  - For each row:
    - set `paid_at = now()` and `paid_method`;
    - set the provider reservation to `payment_status 'paid'`, `amount_paid = partner_price`, `payment_method = p_method`;
    - insert into `expenses` for the seller:
      - `category 'Parceiros'`, `amount = partner_price`, `currency`, `date = p_date`;
      - `notes = unit_name || ' — ' || provider operators.name || ' — ' || to_char(service_date,'DD/MM/YYYY') || ' — ' || guests || ' pessoas'`.
  - Return the number of rows marked.
- **Header comment:** "ATENCAO: aplicar ANTES de implantar o backend".

- [ ] **Step 1: Write the failing test.**
  - `migracao079.test.js` reads the file and asserts that it contains:
    - `create table if not exists partner_offers` and `partner_bookings`;
    - `'partner'` inside the `reservations_source_check` definition, together with all nine existing values;
    - the three `create or replace function public.` names;
    - `set search_path = public, pg_temp` three times;
    - `for update` at least three times;
    - `enable row level security` twice.

- [ ] **Step 2: Run the test and see it fail.**
  - Run: `cd backend && npx jest src/__tests__/migracao079.test.js`
  - Expected: FAIL (file missing).

- [ ] **Step 3: Write `database/079_reservas_entre_parceiros.sql`** as specified above. Make it idempotent (`if not exists`, `drop constraint if exists`).

- [ ] **Step 4: Run the test and see it pass.**
  - Run: the same command.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: migracao 079 para reservas entre parceiros`

- [ ] **Step 6 (controller only, STOP: needs the owner's authorisation in chat): live check.**
  - Run this only when the owner authorises applying 079.
  - Apply the migration.
  - Run one SQL script in `begin; ... rollback;` that uses the test accounts A (`0d284290-...`) and B (`039d61db-...`) and their tour unit `12733b12-...`. It proves:
    - (a) creating a booking inserts the three writes;
    - (b) a second call that exceeds capacity raises `PARTNER_UNAVAILABLE`;
    - (c) on a `paid` seller reservation the status becomes `partial`, and cancelling with an adjusted total brings it back to `paid`;
    - (d) marking paid inserts one `expenses` row.
  - Expected: every assertion `select` returns the expected values, and after `rollback` nothing remains.

### Task 5: Backend — partner offers

**Files:**
- Create: `backend/src/controllers/partnerOffersController.js`
- Create: `backend/src/routes/partnerOffers.js`, mounted in `backend/server.js` as `app.use('/api/v1/partner-offers', ...)` next to the `partners` line (line 145).
- Create: `backend/src/helpers/parceiros.js`
- Test: `backend/src/__tests__/partnerOffers.test.js` (create)
- Modify: `frontend/src/i18n/{en,de,nl}.json`, adding the codes `PARTNER_OFFER_NEEDS_SLOTS`, `PARTNER_OFFER_INVALID` and `PARTNER_NOT_PARTNER`.

**Interfaces:**
- **Produces, in `helpers/parceiros.js`:**
  - `async function parceirosAceites(operatorId) -> Array<{ partner_operator_id, name }>`: the `partners` rows with `operator_id = operatorId`, `status = 'accepted'`, `active = true` and `partner_operator_id not null`.
  - `async function saoParceiros(a, b) -> boolean`: true when `a` has an accepted, active row for `b`.
  - `function prazoCancelamento(date 'YYYY-MM-DD', time 'HH:MM[:SS]', horas) -> Date`: returns `new Date(\`${date}T${HH:MM}:00-01:00\`)` minus `horas` hours.
  - `function totalParceiro(offer, guests) -> number`: `per_person` gives `partner_price * guests`, `per_booking` gives `partner_price`, rounded to cents.
- **Produces, the HTTP endpoints:**
  - `GET /partner-offers/unit/:unitId`:
    - returns `{ data: offer | null }`;
    - the unit must belong to the operator, else 404 `NOT_FOUND`.
  - `PUT /partner-offers/unit/:unitId`:
    - body `{ active, partner_price, price_basis, cancel_hours }`, upserted on `unit_id`;
    - returns `{ data: offer }`;
    - validation, in order:
      1. the unit is not the operator's → 404 `NOT_FOUND`;
      2. the unit has no `time_slots` with capacity > 0 (`parseUnitMeta`) → 400 `PARTNER_OFFER_NEEDS_SLOTS`;
      3. `partner_price` is not a number >= 0, or `price_basis` is not one of the two, or `cancel_hours` is not an integer from 0 to 720 → 400 `PARTNER_OFFER_INVALID`.
  - `GET /partner-offers/available?date=YYYY-MM-DD`:
    - returns `{ data: { offers: [...], other_currency_partners: ['Nome', ...] } }`;
    - an offer is `{ id, unit_id, unit_name, partner_operator_id, partner_name, partner_price, price_basis, cancel_hours, slots: [{ time, capacity, remaining }] }`;
    - it covers active offers of accepted partners whose `operators.currency` equals the requester's currency;
    - partners with another currency go only into `other_currency_partners`;
    - `slots` comes from `listarSlotsComDisponibilidade`; slots already started today (`slotJaComecou`) come with `remaining: 0`;
    - only `units.status = 'active'` counts;
    - an invalid date gives 400 `INVALID_DATE` (the existing code).

- [ ] **Step 1: Write the failing tests.**
  - `guardar oferta valida faz upsert e devolve a oferta`.
  - `oferta sem horarios da PARTNER_OFFER_NEEDS_SLOTS`.
  - `preco negativo da PARTNER_OFFER_INVALID`.
  - `unidade de outro operador da 404`.
  - `disponiveis so de parceiros aceites e activos`: a rejected partnership and a partnership with `active: false` contribute nothing.
  - `ofertas de ex-parceiro nao aparecem`: no partner row, so no offers.
  - `parceiro com outra moeda vai para other_currency_partners`.
  - `prazoCancelamento('2026-12-20','09:00',24)` equals `new Date('2026-12-19T10:00:00Z')`.
  - `totalParceiro({ partner_price: 30, price_basis: 'per_person' }, 4)` is `120`; `per_booking` gives `30`.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd backend && npx jest src/__tests__/partnerOffers.test.js`
  - Expected: FAIL.

- [ ] **Step 3: Implement the helper, the controller and the route.**

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `cd frontend && npx vitest run src/__tests__/mensagemErro.test.js`.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: ofertas de parceiro (backend)`

### Task 6: Backend — booking a partner service

**Files:**
- Create: `backend/src/controllers/partnerBookingsController.js` (`criar`, `listarDaReserva`)
- Create: `backend/src/routes/partnerBookings.js`, mounted in `backend/server.js` as `app.use('/api/v1/partner-bookings', ...)`.
- Create: `backend/src/helpers/avisosParceiro.js`
- Modify: `backend/src/helpers/emailTemplates.js`, adding `avisoParceiroEmail({ titulo, texto, ctaUrl })` built on `wrapEmail`, with CTA label `Abrir no SalDesk`.
- Test: `backend/src/__tests__/partnerBookingsCriar.test.js` (create)
- Modify: the frontend `en/de/nl.json` codes for `PARTNER_CURRENCY_MISMATCH`, `PARTNER_OFFER_UNAVAILABLE`, `PARTNER_RESERVATION_NOT_ELIGIBLE`, `PARTNER_DATE_OUT_OF_STAY` and `PARTNER_UNAVAILABLE`.

**Interfaces:**
- **Consumes:** `saoParceiros`, `prazoCancelamento` and `totalParceiro` (Task 5); `criar_reserva_parceiro` (Task 4); `verificarDisponibilidadeSlot`, `parseUnitMeta`, `hojeEHoraCaboVerde` and `slotJaComecou` (bookingHelpers); `obterOuCriarCliente` (customerHelper).
- **Produces, in `helpers/avisosParceiro.js`:**
  - `async function avisarOperador({ operatorId, tipo, texto, assunto }) -> void`.
  - It inserts a `notifications` row `{ operator_id, notification_type: tipo, content: texto, link: '/reservas' }`.
  - It emails `operators.email` with `avisoParceiroEmail({ titulo: assunto, texto, ctaUrl: \`${frontendBase()}/reservas\` })`.
  - It never throws: errors are logged with `console.error('[Parceiros] ...')`.
  - Notification types: `partner_booking_new`, `partner_booking_cancelled`, `partner_booking_late_cancel`, `partner_booking_provider_cancelled`.
  - `function dataCurta('2026-12-20') -> '20/12'`, `function horaCurta('09:00:00') -> '09:00'`.
- **Produces, the HTTP endpoints:**
  - `POST /partner-bookings`, with body `{ seller_reservation_id, offer_id, service_date, start_time, guests, sale_price }`. On success it returns 201 `{ data: { id } }`.
  - `GET /partner-bookings?reservation_id=X` returns `{ data: [ { id, unit_name, provider_name, service_date, start_time, guests, partner_price, sale_price, currency, status, cancel_deadline, paid_at, can_cancel } ] }`.
    - Only rows where the requester is the seller and `seller_reservation_id = X`.
    - `can_cancel = status === 'active' && now < cancel_deadline`.
- **`criar` steps, in order** (every refusal creates nothing):
  1. Missing fields, or `guests` not an integer >= 1, or `sale_price` not a number >= 0 → 400 `MISSING_FIELDS`.
  2. Load the seller reservation (`operator_id = me`). Not found → 404 `NOT_FOUND`.
  3. Status not in (`pending`,`confirmed`), or `check_out` < today in CV → 409 `PARTNER_RESERVATION_NOT_ELIGIBLE`.
  4. `service_date` < today, or outside `[check_in, check_out]` → 400 `PARTNER_DATE_OUT_OF_STAY`.
  5. Load the offer with its unit and operator. Not found, `active=false`, or unit not `active` → 404 `PARTNER_OFFER_UNAVAILABLE`.
  6. `saoParceiros(me, offer.operator_id)` is false → 403 `PARTNER_NOT_PARTNER`.
  7. Currencies differ → 409 `PARTNER_CURRENCY_MISMATCH`.
  8. The slot is missing from `time_slots` → 400 `INVALID_TIME_SLOT` (existing code).
  9. The slot has already started (`slotJaComecou`), or `verificarDisponibilidadeSlot(supabaseAdmin, unit_id, service_date, slot.time, guests, slot.capacity)` is false → 409 `PARTNER_UNAVAILABLE`.
  10. Get or create the provider's customer for the seller: `obterOuCriarCliente(provider, { name: seller.name, email: seller.email, phone: seller.phone })`.
  11. Notes for the provider: `` `Cliente: ${primeiroNome(seller reservation customer_name)} | ${guests} pessoas` ``, plus `` ` | Recolha: ${hotel}${room ? ' — Quarto/Apto ' + room : ''}` `` when the seller reservation's `notes_guest` JSON has `hotel`.
  12. Call `supabaseAdmin.rpc('criar_reserva_parceiro', {...})` with every parameter from Task 4.
      - `p_capacity` is the slot capacity.
      - `p_partner_total` is `totalParceiro`.
      - `p_cancel_deadline` is `prazoCancelamento(...).toISOString()`.
      - `p_unit_name` is `unit.name`.
      - If the RPC error message contains `PARTNER_UNAVAILABLE` or `PARTNER_RESERVATION_NOT_ELIGIBLE`, return that code with its HTTP status. Any other error goes to `next`.
  13. `dispararSyncImediato(provider)`.
  14. `avisarOperador` to the provider:
      - type `partner_booking_new`;
      - texto `` `${seller.name} reservou ${unit.name} para ${guests} pessoas a ${dataCurta} às ${horaCurta}` ``;
      - assunto `` `Nova reserva de parceiro: ${unit.name}, ${dataCurta}` ``.
  15. Return 201.
- Never call `confirmacaoClienteEmail`, `criarNotificacaoViajante`, the messaging service or `avisosReserva`.

- [ ] **Step 1: Write the failing tests.**
  - Supabase mock records `rpc` calls and `notifications` inserts, and mocks `emailHelper`.
  - `cria via rpc com preco de parceiro, prazo e notas sem dados do turista`:
    - `p_partner_total` is `120` for 4 x 30 per person;
    - `p_notes` is `'Cliente: Ana | 4 pessoas | Recolha: Hotel Morabeza — Quarto/Apto 12'`, with seller `customer_name: 'Ana Ferreira'` and `notes_guest: '{"hotel":"Hotel Morabeza","room":"12"}'`;
    - `p_customer_email` is the seller operator's email, never the tourist's;
    - `p_cancel_deadline` is `'2026-12-19T10:00:00.000Z'` for 2026-12-20 09:00 with 24 h;
    - the response is 201.
  - `avisa o prestador com o texto certo`: notification content `'Logan reservou Buggy para 4 pessoas a 20/12 às 09:00'`.
  - `nao contacta o turista`: `enviarEmail` is called only with `to: provider email`.
  - `sem vagas da 409 PARTNER_UNAVAILABLE e nao chama rpc`.
  - `rpc a dizer PARTNER_UNAVAILABLE da 409`.
  - `reserva do vendedor cancelada da 409 PARTNER_RESERVATION_NOT_ELIGIBLE`.
  - `data fora da estadia da 400`.
  - `nao parceiros da 403`.
  - `moedas diferentes da 409`.
  - `oferta inactiva da 404 PARTNER_OFFER_UNAVAILABLE`.
  - `listarDaReserva calcula can_cancel`.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd backend && npx jest src/__tests__/partnerBookingsCriar.test.js`
  - Expected: FAIL.

- [ ] **Step 3: Implement** the helper, the email template, the controller and the route.

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `cd frontend && npx vitest run src/__tests__/mensagemErro.test.js`.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: reservar servico de parceiro (backend)`

### Task 7: Backend — silence towards the tourist, and locks on linked reservations

**Files:**
- Modify: `backend/src/services/cronService.js:46-51` (`processarUmaAutomacao`): add `.neq('source', 'partner')`.
- Modify: `backend/src/messaging/service.js`:
  - add `source` to the `carregarReserva` select;
  - in `enviarParaReserva`, when `reserva.source === 'partner'`, throw `erro(409, 'PARTNER_MESSAGES_DISABLED', <text>)`.
- Modify: `backend/src/controllers/reservationsController.js`:
  - `mudarStatus`: skip `criarNotificacaoViajante` when `reserva.source === 'partner'`. `source` is already in the select.
  - `actualizar`: when the reservation's `source === 'partner'` and the body brings `check_in`, `check_out` or `guests` → 409 `PARTNER_BOOKING_LOCKED`. Other fields still update.
  - `eliminar`: when a `partner_bookings` row has this id as `seller_reservation_id` or `provider_reservation_id` → 409 `PARTNER_BOOKING_LINKED`, before deleting.
- Test: `backend/src/__tests__/reservaParceiroSilencio.test.js` (create). Add a case to `pedidoAvaliacao.test.js`: `origem partner nao recebe pedido de avaliacao`. This already passes; it pins existing behaviour.
- Modify: the frontend `en/de/nl.json` codes for `PARTNER_MESSAGES_DISABLED`, `PARTNER_BOOKING_LOCKED` and `PARTNER_BOOKING_LINKED`.

- [ ] **Step 1: Write the failing tests.**
  - `automacoes ignoram reservas de parceiro`: the reservations builder received `neq('source','partner')`.
  - `whatsapp para reserva de parceiro da 409 PARTNER_MESSAGES_DISABLED`.
  - `mudar estado de reserva de parceiro nao notifica viajante`.
  - `editar data de reserva de parceiro da 409 PARTNER_BOOKING_LOCKED`.
  - `editar notas de reserva de parceiro funciona`.
  - `apagar reserva ligada da 409 PARTNER_BOOKING_LINKED e nao apaga`.
  - `apagar reserva sem ligacao apaga`.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd backend && npx jest src/__tests__/reservaParceiroSilencio.test.js src/__tests__/pedidoAvaliacao.test.js`
  - Expected: the new cases FAIL, except the review-request pin.

- [ ] **Step 3: Implement** the changes listed under Files.

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `cd backend && npx jest`, plus `cd frontend && npx vitest run src/__tests__/mensagemErro.test.js`.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: reservas de parceiro sem contacto ao cliente e protegidas contra edicao`

### Task 8: Backend — cancellations

**Files:**
- Modify: `backend/src/controllers/partnerBookingsController.js`, adding `cancelar`.
- Modify: `backend/src/routes/partnerBookings.js`, adding `POST /:id/cancel`.
- Modify: `backend/src/controllers/reservationsController.js` (`mudarStatus`).
- Create: `backend/src/helpers/cancelamentoParceiro.js`
- Test: `backend/src/__tests__/partnerBookingsCancelar.test.js` (create)
- Modify: the frontend `en/de/nl.json` codes for `PARTNER_CANCEL_DEADLINE` and `PARTNER_BOOKING_NOT_ACTIVE`.

**Interfaces:**
- **Consumes:** `cancelar_reserva_parceiro` (Task 4) and `avisarOperador`, `dataCurta`, `horaCurta` (Task 6).
- **Produces, in `helpers/cancelamentoParceiro.js`:**
  - `async function aoCancelarReservaDoVendedor(sellerOperator, sellerReservationId) -> void`. For each `active` link of that seller reservation:
    - **before the deadline:** RPC with `('cancelled_by_seller', true, false)`, then notify the provider (`partner_booking_cancelled`): `` `${seller} cancelou ${unit} de ${dd/mm} às ${HH:MM} (${guests} pessoas)` ``.
    - **after the deadline:** no RPC. Notify the provider (`partner_booking_late_cancel`): `` `O cliente de ${seller} cancelou a reserva de ${unit} de ${dd/mm} às ${HH:MM}. A reserva mantém-se; pode cancelá-la do seu lado se quiser libertar a vaga.` ``
  - `async function aoCancelarReservaDoPrestador(providerOperator, providerReservationId) -> boolean`.
    - If an `active` link has this provider reservation, call the RPC with `('cancelled_by_provider', true, <seller reservation status not in cancelled/no_show/checked_out>)` and return true. Otherwise return false.
    - Notify the seller (`partner_booking_provider_cancelled`): `` `${provider} cancelou ${unit} de ${dd/mm} às ${HH:MM} (${guests} pessoas). O serviço saiu do total da reserva; o reembolso ao cliente fica consigo.` ``
    - Email subjects: `` `Reserva de parceiro cancelada: ${unit}, ${dd/mm}` ``, and for the late case `` `Cliente de parceiro cancelou: ${unit}, ${dd/mm}` ``.
- **Produces, the HTTP endpoint** `POST /partner-bookings/:id/cancel` (seller removes the service; the seller reservation stays active):
  - the link is not the requester's as seller → 404;
  - the link is not active → 409 `PARTNER_BOOKING_NOT_ACTIVE`;
  - now >= `cancel_deadline` → 409 `PARTNER_CANCEL_DEADLINE`;
  - otherwise call the RPC with `('cancelled_by_seller', true, true)`, notify the provider as above, and call `dispararSyncImediato(provider)`.
- **`mudarStatus` with `status === 'cancelled'`:**
  - when `reserva.source === 'partner'`, call `aoCancelarReservaDoPrestador`. If it returns true, the RPC has already cancelled the reservation: reload it for the response instead of updating it again. If it returns false, keep the normal update.
  - otherwise, call `aoCancelarReservaDoVendedor` before the normal update. If it throws, return the error and do not cancel.

- [ ] **Step 1: Write the failing tests.**
  - `remover servico antes do prazo cancela os dois e ajusta total`: RPC args `('cancelled_by_seller', true, true)`.
  - `remover servico depois do prazo da 409 PARTNER_CANCEL_DEADLINE`.
  - `remover servico ja cancelado da 409`.
  - `cancelar reserva do vendedor antes do prazo cancela a do prestador sem ajustar total`: args `(..., true, false)`.
  - `cancelar reserva do vendedor depois do prazo mantem a do prestador`: no RPC; the provider gets `partner_booking_late_cancel` with the exact text.
  - `prestador cancela reserva de parceiro`: RPC `('cancelled_by_provider', true, true)`; the seller notification text is exact.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd backend && npx jest src/__tests__/partnerBookingsCancelar.test.js`
  - Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `cd backend && npx jest`, plus the `mensagemErro` test.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: cancelamentos das reservas de parceiro`

### Task 9: Backend — accounts with partners and real counters

**Files:**
- Modify: `backend/src/controllers/partnerBookingsController.js`, adding `contas` and `marcarPagas`.
- Modify: `backend/src/routes/partnerBookings.js`, adding `GET /accounts` and `POST /mark-paid`, declared before `/:id`.
- Modify: `backend/src/controllers/partnersController.js`:
  - `listar` gains the real counts;
  - `registarReserva` returns 409 `PARTNER_COUNTS_AUTOMATIC` when the row has `partner_operator_id`.
- Test: `backend/src/__tests__/partnerAccounts.test.js` (create)
- Modify: the frontend `en/de/nl.json` codes for `PARTNER_COUNTS_AUTOMATIC` and `PARTNER_PAY_INVALID`.
- Routes are mounted in `backend/server.js` (see line 145: `app.use('/api/v1/partners', partnersRoutes)`). Tasks 5 and 6 add their two routers there, the same way.

**Interfaces:**
- **`GET /partner-bookings/accounts?month=YYYY-MM`:**
  - Response: `{ data: { month, receber: Grupo[], pagar: Grupo[] } }`.
  - `Grupo = { partner_operator_id, partner_name, total, pendente, linhas: [{ id, service_date, start_time, unit_name, guests, partner_price, paid_at, paid_method }] }`.
  - **Receber:** rows where I am the provider. **Pagar:** rows where I am the seller.
  - Only `status = 'active'` rows with `service_date` inside the month.
  - `total` is the sum of `partner_price`; `pendente` is that sum over the rows with `paid_at` null.
  - Groups are sorted by `partner_name`; lines by `service_date`, then `start_time`.
  - A bad month → 400 `INVALID_MONTH`.
- **`POST /partner-bookings/mark-paid`:**
  - Body: `{ ids: string[], method: 'transfer'|'cash' }`.
  - Empty `ids` or a bad method → 400 `PARTNER_PAY_INVALID`.
  - It calls `rpc('marcar_reservas_parceiro_pagas', { p_provider_operator_id: me, p_ids, p_method, p_date: hoje CV })` and returns `{ data: { marked } }`.
  - Only the provider can mark: the SQL filters by provider, and a seller's ids mark 0.
- **`GET /partners` (`listar`)**, for each row with `partner_operator_id` and `status = 'accepted'`:
  - it overwrites `bookings_sent` with the count of my active links as seller to that partner, and `bookings_received` with the count as provider;
  - it adds `to_receive` (unpaid `partner_price` where I am the provider) and `to_pay` (unpaid `partner_price` where I am the seller);
  - it adds `counts_automatic: true`;
  - this takes one query over `partner_bookings` where I am the seller or the provider, reduced in JS.

- [ ] **Step 1: Write the failing tests.**
  - `contas agrupa a receber e a pagar por parceiro no mes`.
  - `contas ignora canceladas e outros meses`.
  - `mes invalido da 400 INVALID_MONTH`.
  - `marcar pagas chama rpc com data de hoje em Cabo Verde`.
  - `marcar pagas sem ids da 400 PARTNER_PAY_INVALID`.
  - `listar parceiros SalDesk traz contagens reais e counts_automatic`.
  - `parceiro externo mantem contadores manuais`.
  - `registarReserva em parceiro SalDesk da 409 PARTNER_COUNTS_AUTOMATIC`.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd backend && npx jest src/__tests__/partnerAccounts.test.js`
  - Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `cd backend && npx jest`, plus the `mensagemErro` test.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: contas com parceiros e contadores reais`

### Task 10: Frontend — service and the "Partilhar com parceiros" section in the tour form

**Files:**
- Create: `frontend/src/services/partnerBookingsService.js`
- Create: `frontend/src/components/partners/PartnerOfferSection.jsx`
- Modify: `frontend/src/components/units/forms/TourForm.jsx`. Render `<PartnerOfferSection unit={unit} />` after the time-slots section, only when `unit?.id`. When there is no id, show the hint instead.
- Modify: the i18n files.
- Test: `frontend/src/__tests__/PartnerOfferSection.test.jsx` (create)

**Interfaces:**
- **Produces, `partnerBookingsService.js`**, all returning `data.data`:
  - `getPartnerOffer(unitId)`;
  - `savePartnerOffer(unitId, { active, partner_price, price_basis, cancel_hours })`;
  - `listAvailableOffers(date)`;
  - `listPartnerBookings(reservationId)`;
  - `createPartnerBooking(dados)`;
  - `cancelPartnerBooking(id)`;
  - `getPartnerAccounts(month)`;
  - `markPartnerBookingsPaid({ ids, method })`.
- **PT copy (exact):**
  - title `Partilhar com parceiros`;
  - toggle `Disponível para parceiros`;
  - `Preço de parceiro`;
  - `Base do preço`, with options `Por pessoa` and `Por reserva`;
  - `Prazo de cancelamento (horas antes)`;
  - button `Guardar partilha`;
  - success `Partilha guardada`;
  - hint without an id: `Guarde o passeio primeiro para o partilhar com parceiros.`;
  - helper `Os seus parceiros vêem este passeio com o preço de parceiro e reservam com as vagas reais.`
- Defaults when there is no offer: active true, empty price, `per_person`, `24`.
- The section saves on its own button. It does not change `TourForm`'s `onSave` payload.

- [ ] **Step 1: Write the failing tests.**
  - `carrega a oferta e guarda com os valores escritos`: `savePartnerOffer` is called with `('u1', { active: true, partner_price: 30, price_basis: 'per_person', cancel_hours: 24 })`.
  - `mostra o erro do servidor`: the `PARTNER_OFFER_NEEDS_SLOTS` text appears.
  - `sem unit.id mostra a dica e nao chama o servico`.
  - Rendering `UnitForm` with `operatorType="activity"` and an existing unit shows `Partilhar com parceiros` (mock the service).

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd frontend && npx vitest run src/__tests__/PartnerOfferSection.test.jsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Follow the Maré look of the surrounding `SectionLabel` blocks.
  - Errors go through `mensagemErro`.

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `npx vitest run src/__tests__/TourFormOpcoes.test.jsx`.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: partilhar passeio com parceiros na ficha`

### Task 11: Frontend — partner services on the seller's reservation

**Files:**
- Create: `frontend/src/components/partners/PartnerServicesSection.jsx`
- Create: `frontend/src/components/partners/AddPartnerServiceModal.jsx`
- Modify: `frontend/src/components/reservations/ReservationDetailModal.jsx`, rendering the section under the reservation details.
- Modify: `frontend/src/components/reservations/ReservationForm.jsx`, rendering the section when editing an existing reservation (`reservation?.id`).
- Modify: `frontend/src/pages/reservations/RescheduleModal.jsx`. When `listPartnerBookings(r.id)` returns any `active` row, show the warning.
- Modify: the i18n files.
- Test: `frontend/src/__tests__/PartnerServices.test.jsx` (create)

**Interfaces:**
- `PartnerServicesSection({ reservation, onChanged })`.
  - It lists `listPartnerBookings(reservation.id)`.
  - The "Adicionar" button shows only when `reservation.status` is in (`pending`,`confirmed`) and `reservation.check_out >= hoje`.
  - `onChanged()` is called after an add or a removal, so the parent reloads the total.
- `AddPartnerServiceModal({ reservation, open, onClose, onCreated })`.
  - The date defaults to `reservation.check_in`, or today if that is earlier.
  - The date is limited to `[max(check_in, hoje), check_out]`.
  - The guests default to `reservation.guests`.
  - The offers and slots come from `listAvailableOffers(date)` and reload when the date changes.
  - The displayed cost is `per_person ? partner_price * guests : partner_price`.
  - A slot with `remaining < guests` is disabled.
  - Confirm calls `createPartnerBooking({ seller_reservation_id, offer_id, service_date, start_time, guests, sale_price })`.
- **PT copy (exact):**
  - section `Serviços de parceiros`;
  - button and modal title `Adicionar serviço de parceiro`;
  - `Parceiro e serviço`, `Data`, `Horário`, `Pessoas`;
  - `Custo (preço de parceiro)`, `Preço de venda ao cliente`;
  - slot option `{time} · {n} lugares livres`;
  - confirm `Reservar no parceiro`;
  - empty `Os seus parceiros ainda não partilharam serviços para esta data.`;
  - other currency `{nomes}: usa outra moeda. Por agora só é possível reservar serviços de parceiros com a mesma moeda.`;
  - line `{unit_name}, {provider_name}, {guests} pessoas, {sale_price}`, with the cost underneath as `Custo {partner_price}`;
  - remove `Remover serviço`;
  - after the deadline, the remove button is disabled with the title `Prazo de cancelamento passou`;
  - status `Cancelado pelo parceiro` / `Cancelado`;
  - reschedule warning `Esta reserva tem serviços de parceiros. Mudar a data aqui não muda esses serviços.`

- [ ] **Step 1: Write the failing tests.**
  - `lista os servicos e o custo`.
  - `adicionar envia os dados escolhidos e recarrega`: expect `createPartnerBooking` with `{ seller_reservation_id: 'r1', offer_id: 'o1', service_date: '2026-12-20', start_time: '09:00', guests: 4, sale_price: 160 }`, then `onChanged`.
  - `horario sem lugares suficientes fica desactivado`.
  - `mostra parceiros com outra moeda`.
  - `erro PARTNER_UNAVAILABLE aparece no modal`.
  - `remover chama cancelPartnerBooking e depois do prazo esta desactivado`.
  - `reserva cancelada nao mostra Adicionar`.
  - `reagendar avisa quando ha servicos de parceiros`.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd frontend && npx vitest run src/__tests__/PartnerServices.test.jsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Money uses the same formatter as `ReservationDetailModal` (`eurosDecimais`).
  - Removal asks `window.confirm(t('partnerBookings.confirmRemove'))`, pt `Remover este serviço? A reserva no parceiro é cancelada.`

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `npx vitest run src/__tests__/ReservationsModals.test.jsx src/__tests__/ReservationForm.test.jsx`.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: adicionar servico de parceiro a reserva`

### Task 12: Frontend — "Parceiro: Logan" tag on the provider side

**Files:**
- Modify: `frontend/src/pages/reservations/shared.jsx`:
  - `rotuloOrigem('partner')` gives pt `Parceiro`;
  - `SourceBadge({ source, partnerName })` shows `Parceiro: {partnerName}` when `source === 'partner'` and a name is given.
- Modify: `frontend/src/pages/reservations/ActivityTable.jsx`. Both `SourceBadge` uses pass `partnerName={r.customer_name}`.
- Modify: `frontend/src/pages/Calendar.jsx`, detail modal. When `selectedEvent.source === 'partner'`, show a badge `Parceiro: {customer_name}`.
- Modify: `frontend/src/pages/dashboard/agendaLogic.js:102`. A `partner` reservation adds `Parceiro: <customer_name>` to the list. The logic file stays free of `t`: it pushes `{ nome, parceiro: true }`, and `AgendaSaidas` renders the label through `t`. Adjust both.
- Modify: the i18n files (`reservations.source.partner`, `reservations.partnerTag`).
- Test: add cases to `ReservationsActivityTable.test.jsx`, `Calendar.test.jsx` and `AgendaSaidas.test.jsx`.

- [ ] **Step 1: Write the failing tests.**
  - The Activity table row with `{ source: 'partner', customer_name: 'Logan' }` shows `Parceiro: Logan`.
  - The calendar detail of such a reservation shows `Parceiro: Logan`.
  - The Hoje departures list shows `Parceiro: Logan`.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd frontend && npx vitest run src/__tests__/ReservationsActivityTable.test.jsx src/__tests__/Calendar.test.jsx src/__tests__/AgendaSaidas.test.jsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `npx vitest run`.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: etiqueta Parceiro nas reservas do prestador`

### Task 13: Frontend — "Contas" tab and real dashboard values in Parcerias

**Files:**
- Create: `frontend/src/pages/partners/ContasParceiros.jsx`
- Modify: `frontend/src/pages/Partners.jsx`:
  - TABS gains `{ id: 'contas', label: t('partnersPage.tabs.accounts') }` (pt `Contas`) after `pedidos`;
  - rows with `counts_automatic` hide the manual +/- booking buttons;
  - the dashboard changes as described below.
- Modify: the i18n files.
- Test: `frontend/src/__tests__/ContasParceiros.test.jsx` (create), plus cases in `Partners.test.jsx`.

**Interfaces:**
- **`ContasParceiros`:**
  - a month picker (previous and next arrows around the current month label), loading `getPartnerAccounts('YYYY-MM')`;
  - two blocks, `A receber` and `A pagar`, one card per partner with `total` and `pendente`;
  - lines with date, service, guests, value and status `Pago` / `Por pagar`;
  - in `A receber` only:
    - a `Marcar como pago` button on each unpaid line;
    - a `Marcar o mês como pago` button on the card, which sends every unpaid id of that group;
    - both first ask for the method, `Transferência` (`transfer`) or `Numerário` (`cash`), then call `markPartnerBookingsPaid` and reload.
  - empty state `Sem reservas de parceiros neste mês.`
- **Dashboard:**
  - two new `MareStat`s, `A receber de parceiros SalDesk` (sum of `to_receive`) and `A pagar a parceiros SalDesk` (sum of `to_pay`), over accepted rows;
  - the commission estimates now use only rows without `partner_operator_id`, with the direction fixed:
    - receivable = `bookings_sent * avg * pct`;
    - payable = `bookings_received * avg * pct`.

- [ ] **Step 1: Write the failing tests.**
  - `mostra a receber e a pagar do mes`.
  - `marcar o mes como pago envia todos os ids por pagar com o metodo escolhido`: `markPartnerBookingsPaid` is called with `{ ids: ['b1','b2'], method: 'transfer' }`.
  - `a pagar nao tem botao de marcar`.
  - `mes vazio mostra a mensagem`.
  - In `Partners.test.jsx`:
    - `parceiro SalDesk nao tem botoes manuais`;
    - `dashboard mostra valores reais`;
    - `estimativa de comissao usa a direccao certa`, updating existing expectations that encoded the inverted direction.

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd frontend && npx vitest run src/__tests__/ContasParceiros.test.jsx src/__tests__/Partners.test.jsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the tests and see them pass.**
  - Run: the same command, plus `npx vitest run`.
  - Expected: PASS.

- [ ] **Step 5: Commit.**
  - Message: `feat: contas com parceiros e dashboard com valores reais`

### Task 14: Expense category "Parceiros" in Financeiro

**Files:**
- Modify: `frontend/src/pages/financial/shared.jsx:52`. `CATEGORIA_DESPESA_CHAVE` gains `'Parceiros': 'partners'`.
- Modify: the i18n files under the same prefix as the other expense categories (pt `Parceiros`).
- Test: a case in `FinancialDespesas.test.jsx`.

- [ ] **Step 1: Write the failing test.**
  - `despesa da categoria Parceiros aparece traduzida em ingles` (en `Partners`).
  - The category appears in the filter list.

- [ ] **Step 2: Run the test and see it fail.**
  - Run: `cd frontend && npx vitest run src/__tests__/FinancialDespesas.test.jsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the test and see it pass.**
  - Run: the same command, plus `cd frontend && npx vitest run`, plus `cd backend && npx jest`.
  - Expected: PASS everywhere.

- [ ] **Step 5: Commit.**
  - Message: `feat: categoria de despesa Parceiros`

---

## Deploy notes (controller, only when the owner asks)

1. **Part A:** Tasks 1-3 have no migration and can ship first.
2. **Part B:** apply 079 with the owner's authorisation, then run the Task 4 Step 6 live check, then deploy the backend and the frontend (usual VPS flow, no `git pull`).
3. **After the deploy:** test the full flow with test accounts A and B. Clean up that data with the owner's authorisation.
