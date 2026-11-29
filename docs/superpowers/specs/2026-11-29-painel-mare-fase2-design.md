# Painel "Maré", fase 2: o "Hoje" do hotel, do rent-a-car e do restaurante, com contas de demonstração

Date: 2026-11-29. Owner: Rits Delgado.

## Intent and why

Phase 1 (`docs/superpowers/specs/2026-11-25-painel-mare-design.md`, live since 2026-11-25) gave the activity operator a new "Hoje" built around the "Maré" tide curve, and gave every operator type the new "Resumo". Hotel, rent-a-car and restaurant operators still see the old "Hoje" (HeroCard, StatTiles, Shortcuts, NextDaysStrip).

Phase 2 gives those three types their own Maré "Hoje".

**Who it is for (owner, 2026-11-29):** sales demonstrations to hotels, rent-a-cars and restaurants the owner wants to bring in.
- Today the database has 19 activity operators and only 4 hotels, 1 rent-a-car and 1 restaurant. None of those six has data: the hotels and the restaurant have no units, and there were no reservations in the last 60 days.
- A demonstration only convinces with data. So phase 2 also creates one demonstration account per type, filled with fictional but believable data around today (owner's choice, option 1).

**Order (owner):** hotel, then rent-a-car, then restaurant. Each type ships on its own: its "Hoje", then its demonstration account.

**Generic dashboard:** left out. Every operator has a type, so `GenericDashboard` serves nobody today.

## How it works today (what the builder starts from)

- **Dispatch:** `pages/Dashboard.jsx` picks `HotelDashboard`, `RentacarDashboard`, `RestaurantDashboard` or `GenericDashboard` by `operator.operator_type`. The header, `TrialStrip` and the Hoje/Resumo switch sit above every view and stay as they are.
- **The three old views** (`pages/dashboard/*Dashboard.jsx`):
  - load units and today's reservations (`listReservations(estadiaEm(TODAY))`);
  - hotel and rent-a-car also load all `checked_in` reservations, the restaurant loads today's orders;
  - they use `useMolduraComum` for the month summary, rating and unpaid list.
- **Shared logic they use:**
  - agenda events from `agendaTipos.js`: `eventosHotel` (departures at 11:00, arrivals at 14:00), `eventosRentacar` (pickups and returns at the reservation's `start_time`) and `eventosRestaurante` (one per table reservation, `duration_minutes` else `DURACAO_MESA_MIN` = 90);
  - the attention items from `buildAttentionItems`;
  - money rules from `porReceber` (`total_price - amount_paid`) and `unpaidReservations`.
- **Unit maps stay:** each view ends with its map (room map `HotelMap`, `VehicleFleet`, `TableMap`) and a detail overlay. They were restyled in the "Maré on every page" work.
- **Phase 1 pieces to build on:**
  - `TilesTendencia` and `Sparkline`;
  - `MareDoDia` and `mareLogic.js` (`curvaMare`, `serieDias`, `variacaoSemana`, `variacaoSemanaPct`, `ocupacaoDias`);
  - `AgendaSaidas` (agenda with a detail panel; activity-specific today);
  - `OcupacaoDias` (14-day heat-map, 7-day bars on the phone);
  - `resumoLogic.js` (`LIMITE_LINHAS`, `listaPossivelmenteCortada`).
- **Demonstration accounts already exist as a concept.** `operators.is_demo = true`:
  - makes the account read-only (the auth middleware answers 403 `DEMO_READ_ONLY` to any write);
  - keeps it out of Discover and the public catalogue;
  - keeps it out of the founder metrics;
  - stops automatic review requests.

  The only demonstration account today is `sal-adventures-demo`, an activity operator with `plan = business`, `plan_status = active`, far-future `plan_paid_until` and `trial_ends_at`, `onboarding_complete = true`, and an island set. Its last reservation is from 2026-09-02.
- **Database facts relevant to the seed:**
  - `reservations`, `units`, `customers`, `reviews` and `orders` have only `updated_at` triggers, so inserting rows sends nothing;
  - the backend cron jobs act only on operators with automations or channels configured, on reservations with `hold_expires_at`, or on review requests (which skip `is_demo`).

## Approach

Same as phase 1, approach A (chosen by the owner in phase 1): renew each view from inside. It stays frontend only, and the new widgets reuse and generalise the phase 1 components. Recharts stays for the bar charts; the tide stays hand-drawn SVG.

The demonstration data is a SQL seed script per type, kept in the repository and run against production only with the owner's authorisation each time.

Rejected for the demonstrations:
- a frontend "demo mode" with sample numbers, because it breaks phase 1's anti-goal of invented numbers in production;
- the owner typing the data by hand before each demonstration, which is too much work every time.

## Goals: the "Hoje" of each type

For all three types, the new "Hoje" replaces HeroCard, StatTiles, Shortcuts and NextDaysStrip. From top to bottom it has:
1. four tiles with tendency (`TilesTendencia`);
2. the tide;
3. the agenda with detail beside "Requer atenção";
4. the 14-day map;
5. the existing unit map with its detail overlay, unchanged.

The phone layout follows phase 1's activity phone layout.

### Common definitions

- **Non-cancelled** means status `pending`, `confirmed`, `checked_in` or `checked_out`, the same set phase 1 uses. `cancelled` and `no_show` never count.
- **Active unit** uses the rule the old views already use: status not `inactive` or `maintenance`, and `is_active !== false`.
- **One range request** covers from 13 days before today to 14 days after today. It feeds the tiles' sparklines and deltas, the tide and the 14-day map. If it may have been cut at `LIMITE_LINHAS`, the widgets show phase 1's "cortada" note.
- **Tiles:** a 7-day sparkline and a delta badge against the same weekday last week. No badge when last week's value is 0 (phase 1 rule).
- **"Por receber"** is the activity tile's exact definition: the `porReceber` amount over the existing unpaid list, with the count of unpaid bookings in the badge.
- **Failure:** each widget loads and fails on its own (skeleton, empty state, inline error), as in phase 1. One failing request never blanks the page.

### Hotel

- **Occupied night:** a room is occupied on night N when an active room has a non-cancelled reservation with `check_in <= N < check_out`. Rooms are counted once per night.
- **Tiles:**
  - chegadas hoje (non-cancelled, `check_in` = today);
  - partidas hoje (non-cancelled, `check_out` = today);
  - ocupação esta noite (occupied rooms over active rooms, in %; its delta is in percentage points);
  - por receber.

  This occupancy counts booked rooms, not only `checked_in` ones as the old HeroCard did. The old card goes away, so the two never sit side by side.
- **Tide "Maré da ocupação":**
  - rooms occupied per night, from 7 nights before tonight to 14 nights after;
  - the gold "now" line sits on tonight;
  - figures: peak (value and date), tonight, and free rooms tonight;
  - the y axis tops at the number of active rooms, so a full house reads as a full tide;
  - empty state when the hotel has no active rooms.
- **Agenda:** the existing `eventosHotel` rows (departures 11:00, arrivals 14:00) in the `AgendaSaidas` look. The detail panel shows:
  - the guest's name and country;
  - room, check-in and check-out dates, nights and guests;
  - status pill and the amount still to receive for that reservation;
  - "Abrir reserva".
- **14-day map:** one row per active room and one column per day. A cell is occupied or free for that night, and a top row gives the night's occupancy in %. On the phone: 7-day bars of occupancy %.

### Rent-a-car

- **Car out on day D:** a car is out when an active vehicle has a non-cancelled reservation with `check_in <= D <= check_out`. Pickup and return days both count.
- **Tiles:**
  - levantamentos hoje (`check_in` = today);
  - devoluções hoje (`check_out` = today);
  - carros na rua hoje (by the rule above, over active vehicles);
  - por receber.
- **Tide "Maré da frota":**
  - cars out per day, 7 days back and 14 ahead;
  - "now" on today;
  - figures: peak (value and date), today, free vehicles today;
  - the y axis tops at the number of active vehicles.
- **Agenda:** the existing `eventosRentacar` rows (at the reservation's `start_time`). The detail panel shows:
  - customer and country;
  - vehicle brand, model and plate;
  - pickup and return dates, days;
  - chauffeur included, when `driver_included`;
  - status pill, amount to receive and "Abrir reserva".
- **14-day map:** one row per active vehicle, occupied or free per day, plus a top row with the fleet % out. On the phone: 7-day bars.

### Restaurant

- **Seated:** a person is seated at hour H when their non-cancelled table reservation today overlaps H. A reservation sits from `start_time` for `duration_minutes`, else 90 minutes. Table reservations are those `eventosRestaurante` keeps, so dish and menu units are excluded.
- **Tiles:**
  - reservas hoje;
  - pessoas hoje (sum of guests);
  - pré-pedidos hoje (non-cancelled orders linked to today's reservations);
  - por receber.

  If past days' orders cannot be had without a new request per day, the pre-orders tile shows today's count without sparkline or delta (builder's call after checking the orders endpoint).
- **Tide "Maré da sala":**
  - people seated hour by hour today;
  - the axis covers 11:00–23:00, widened to include any earlier or later reservation;
  - the gold "now" line;
  - figures: peak (value and hour), seated now, and reservations today;
  - chips under the chart list the day's reservation times grouped by service (lunch before 17:00, dinner from 17:00).
- **Agenda:** the existing `eventosRestaurante` rows. The detail panel shows:
  - customer and country, table (number and zone), time and guests;
  - pre-order yes/no, occasion and special requests when the reservation has them (the old detail card already reads `ocasiao` and `pedidos_especiais`);
  - status pill, amount to receive and "Abrir reserva".
- **7-day map:** two rows, lunch and dinner, one column per day for the next 7 days (14 on desktop). A cell shows people booked over seat capacity in %. Seat capacity is the sum of the active tables' `capacity_max`, else `capacity`. With no capacity known, the cell shows the people count in a neutral cell, as phase 1 does for tours. On the phone: 7-day bars of people per day.

### "Abrir reserva"

It goes to the existing reservations page and opens that reservation when the page supports opening one by id; otherwise it opens the list. The builder checks which.

## Goals: the demonstration accounts

1. **The owner creates the accounts.** They create three accounts at `app.saldesk.cv/register`, one per type, with addresses they control (for example `contacto+hotel@saldesk.cv`). The builder never handles passwords.
   - Suggested names, which avoid real Cape Verde businesses: "Hotel Demo SalDesk", "Rent-a-car Demo SalDesk", "Restaurante Demo SalDesk".
   - The owner tells the builder the slugs.
2. **Turning an account into a demonstration** (with authorisation) sets the same flags as `sal-adventures-demo`:
   - `is_demo = true`;
   - `plan = 'business'`, `plan_status = 'active'`;
   - far-future `plan_paid_until` and `trial_ends_at`, so no trial strip shows;
   - `onboarding_complete = true`, `tour_completed_at` set, so no onboarding tour pops up;
   - the Sal island and `Atlantic/Cape_Verde`.
3. **One seed script per type,** `backend/scripts/demo/seed-<tipo>.sql`, taking the operator slug.
   - **Guard:** the script refuses to run (raises an error) unless that operator has `is_demo = true`.
   - **Idempotent:** it deletes that operator's reservations, orders, reviews, customers and units and recreates them, with every date relative to `current_date`. Refreshing before a demonstration means running it again.
   - **Customers** are fictional: names from several countries; emails at `@example.com`, a reserved domain that never delivers; no phone numbers.
   - **Nothing that triggers automatic jobs:** no automations, no channels, no `hold_expires_at`, no vouchers.
   - **Data volume and variety,** enough for every widget to show something:
     - hotel: about 12 rooms of 3 room types, one in maintenance and one in cleaning;
     - rent-a-car: about 8 vehicles with brand, model, plate and year, one in maintenance;
     - restaurant: about 10 tables in 2 zones with capacities, a few dishes for the digital menu, and pre-orders on some of today's reservations;
     - reservations from 14 days before to 21 days after today, busier on weekends, plus a few `checked_out` reservations per month over the last 12 months so "Resumo" has revenue in every period;
     - a mix of sources (direct, public, Booking-style OTA), payment states and statuses, so "por receber", "Requer atenção" (pending today, unpaid) and the agenda all have entries;
     - 6 to 10 reviews rated 4 or 5 on `checked_out` reservations.
4. **Running it** against production is a database write. The builder asks the owner every time and runs it through the database tool. The owner can later say "actualiza as demos" to rerun it.

## Throughout

Phase 1's rules all apply:
- every chart is an SVG with `role="img"` and an `aria-label`;
- the maps are real `<table>`s with a caption;
- agenda rows are buttons with `aria-pressed`;
- touch targets are at least 44 px, and figures use tabular numerals;
- all new text is in PT, EN, DE and NL, keeping `i18nParity` and the whole-panel guard test green;
- formats go through `utils/formatoLingua.js`;
- it works from 375 px to wide desktops;
- `components/ui/*` never changes, and no new dependencies are added.

## Non-goals

- The generic dashboard.
- Any backend code change or new endpoint, and any schema change. The seed scripts are data, not code.
- Dark mode.
- The deferred phase 1 issues (listed in the project memory).
- Live writes during a demonstration. Demonstration accounts stay read-only.
- The public "try the demo" login (`DEMO_OPERATOR_EMAIL`), which keeps pointing at the activity demonstration.
- The founder panel, public pages, other operator screens and the sidebar.

## Anti-goals

- **Invented numbers on real accounts.** The frontend never fabricates a figure; only the demonstration accounts hold fictional data, and that data is real rows in their own account.
- **Demonstration data leaking** into real metrics, Discover or emails.
- **A seed run touching a non-demonstration operator.** The guard prevents it.
- **Breaking the activity "Hoje"** while generalising its components. Its tests stay green and its output stays the same.
- **Losing what hotel, rent-a-car and restaurant operators rely on today:** the attention list, the agenda and the unit maps with their detail overlays.

## Constraints

- **Stack:** React 18, Vite, Tailwind with the existing tokens, vitest. Comments in Portuguese without accents; keep line endings; no emojis.
- **Dates:** "today" is the operator's local day (`TODAY` in `pages/dashboard/shared.jsx`).
- **Tests:** existing hotel, rent-a-car and restaurant dashboard tests are updated where they assert removed UI. New logic and widgets get render and logic tests, including EN renders.
- **Verification per type:**
  - in the browser against the local mock API at 375, 768 and 1280 px before deploy;
  - after seeding, the owner logs in to the demonstration account to check it live, because the builder does not sign in with passwords.
- **Deploy:** frontend only, the usual way with an app backup first. The seed run is separate and authorised separately.

## Owner decisions (2026-11-29)

- Phase 2 is for demonstrations.
- Order: hotel, rent-a-car, restaurant; generic left out.
- Demonstration accounts with seeded data (option 1); the owner creates the accounts.
- The design summary above (tides, tiles, agenda, maps, accounts) approved in chat ("está bem, avança").

## Builder calls (owner can overrule)

- The hotel and rent-a-car tides are per night or day, not per hour, because their occupancy only changes at check-in and check-out.
- Hotel occupancy counts booked rooms (non-cancelled), not only `checked_in`.
- Rent-a-car counts both the pickup and the return day as "out".
- Lunch is before 17:00, dinner from 17:00.
- The restaurant tide axis defaults to 11:00–23:00.
- The pre-orders tile may lose its sparkline if past orders need extra requests.
- Seed refresh means a full recreate, not a date shift.

## Left to the builder

- The component split, including how far `MareDoDia`, `AgendaSaidas` and `OcupacaoDias` are generalised versus new sibling components, file names and i18n keys.
- Exact seed contents (names, prices, dates) within the volumes above, and the exact unit `unit_type` and metadata keys, checked against the existing forms.
- Whether each type gets its own plan document (expected: one plan per type, hotel first, the shared generalisation in the hotel plan).
