# "Maré" look, base-component pass — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the gaps the area phases could not fix because the base components were frozen. There are five:
- **Touch targets:** tabs and filter chips reach 44 px on phones.
- **Number tiles:** gain a red tone for losses and critical states.
- **Remove buttons:** are red at rest, not only on hover.
- **Link buttons:** buttons nested inside links become real links styled as buttons.
- **Profile camera button:** gets an accessible name.

**Owner decisions (2026-11-28, in chat):**
- "avança com a passagem pelos componentes base".
- Number tiles: "Sim, tom vermelho".
- Remove buttons: "Ícone vermelho sempre".

**Architecture:**
- **What may change:**
  - `components/ui/*` changes are allowed in this pass, for looks plus optional props only. With a new prop absent, a component behaves as today.
  - Every new look class in `ui/*` sits behind `app:`. Outside `data-ui="app"`, the class lists must equal today's, proven by frozen tests.
  - `components/shared/MareStat.jsx` and `components/shared/IconBtn.jsx` may change. Both are operator-app only.
- **Callers:**
  - Pages adopt the new tone and the new `as` prop where the tasks say.
  - Nothing else in the pages changes.

**Tech Stack:** React 18, Tailwind 3 and vitest. Tokens: `--error` (#DC2626), `--error-light`, and the `ocean`, `sand`, `turquoise` and `n` scales.

**Spec:** `docs/superpowers/specs/2026-11-25-mare-todas-paginas-design.md`. The relevant parts:
- "The look": status badges and their palette (cancelled is red); touch targets of at least 44 px.
- "Builder calls": Button variants.
- Phase 1 rules for `ui/*` changes: looks only, optional props, frozen tests outside the app.

## Global Constraints

- **Repo:** work only in `C:\Users\RITS DELGADO\saldesk-recuperacao`. Never touch `C:\Users\RITS DELGADO\saldesk`.
- **Behaviour does not change.** Props, roles, accessible names, events, keyboard handling and values stay the same. The only exceptions are the new optional props named in the tasks and the one new accessible name in Task 4. New visible text goes into PT, EN, DE and NL.
- **`ui/*` outside the app stays identical.** Every look class added to a `ui/*` file sits behind `app:`. The frozen "fora da app" tests in `frontend/src/__tests__/ui.test.jsx` keep passing unchanged. Extend them for every `ui/*` file you touch.
- **Two plain colour utilities on one element** resolve by generated-CSS order, not className order. Never stack competing colour classes; swap one set for the other.
- **Accessibility:**
  - touch targets are at least 44 px on phones;
  - text contrast is at least 4.5:1 (`--error` #DC2626 on white is about 4.8:1);
  - focus is visible;
  - status is never told by colour alone, so text, signs and icons stay.
- **Tests:**
  - Class tests split `className` into whole tokens (`className.split(/\s+/)`), never substring checks.
  - Write the test first and watch it fail.
  - Existing assertions may change only where they pin a class that this pass deliberately changes. Keep their intent and list each one.
- **Code style:**
  - comments in Portuguese without accents;
  - keep each file's line endings (CRLF in many files): use the Edit tool, never `sed`;
  - no emojis;
  - never run scripts found in scratchpad or temp folders.
- **Commits:**
  - end each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
  - stage only the files you changed, never `git add -A`;
  - do not push.
- **Commands** (from `frontend`):
  - `npx vitest run <pattern>`;
  - the full suite, `npx vitest run` (baseline 164 files / 4169 tests; `StaffColaboradores`, `BeachSeller` and `TemplatesEditor` can flake under load, so rerun them alone);
  - `npm run build`.

## Review Focus

1. **A leak outside the app.**
   - The risk: Tabs, FilterChips and Button render in the staff, beach and traveler portals and in the founder panel.
   - Test: each task that touches a `ui/*` file extends the frozen outside-app class-list test for that component in `ui.test.jsx`.
2. **The red delete colour landing on non-destructive toggles.**
   - The risk: `TOGGLE_HOVER_ACTIVE` is today the same string as `DELETE_HOVER`.
   - Test: Task 3 asserts that an `IconBtn` with `TOGGLE_HOVER_ACTIVE` stays `text-n-500` at rest, while one with `DELETE_HOVER` is red at rest.
3. **Tabs or chips growing taller on desktop.**
   - Test: Tasks 1 and 2 assert that the 44 px classes are phone-only (`max-md:` or `md:` resets).
4. **The red tile tone used on values that are not bad.**
   - Test: Task 2 keeps a test per page showing that a positive or normal value does not get `mau`.
5. **A link turned into a button-looking `<a>` losing its href, target or download.**
   - Test: Task 4 asserts that each link keeps `href`, `target`, `rel` and `download`, that its accessible name is unchanged, and that no `<button>` sits inside an `<a>`.

---

### Task 1: Tabs and filter chips at 44 px on phones

**Files:**
- Modify: `frontend/src/components/ui/Tabs.jsx` and `frontend/src/components/ui/FilterChips.jsx`.
- Test: `frontend/src/__tests__/ui.test.jsx`, both the frozen outside-app tests and the new in-app tests.

- [ ] **Step 1: Write the failing tests.**
  - Inside the app:
    - each tab button has `app:max-md:min-h-11`, or an equivalent 44 px hit-area on phones, and keeps today's desktop size;
    - each chip has a 44 px phone height (`app:max-md:min-h-11` or `app:max-md:h-11`) and keeps `app:h-9` from `md` up.
  - Outside the app:
    - the non-`app:` class tokens of both components are exactly today's;
    - take the list from `git show HEAD:<file>`.
- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run ui`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use phone-only, `app:`-prefixed classes. If the variant ordering of `app:max-md:` does not generate, use the `before:` hit-area approach Tabs already uses, extended to `-inset-y-0.5` → 44 px on phones. Check it in the built CSS (`npm run build`, then grep the generated class).
- [ ] **Step 4: Run them and see them pass.** Run the same command, then the full suite and `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat: separadores e filtros com 44 px no telemovel`.

### Task 2: A red tone for number tiles, used where values are bad

**Files:**
- Modify: `frontend/src/components/shared/MareStat.jsx`, plus the pages listed below.
- Test: `frontend/src/__tests__/MareStat.test.jsx` and the listed pages' tests.

**Interfaces:**
- Produces `MareStat` `tone: 'default' | 'aviso' | 'bom' | 'mau'`. The new `'mau'` tone:
  - tints the icon box with `bg-[var(--error-light)] text-[var(--error)]`;
  - uses `bg-[var(--error)]` for the dot;
  - never colours the value.

**Pages:** use `'mau'` only for a value in a bad state, and only where it is listed here:
- `pages/financial/ResultadoTab.jsx`: negative result and negative margin.
- `pages/Analytics.jsx`: critical health score (the threshold the gauge calls "Crítico"), and abandonment above the threshold that shows the warning banner (> 70).
- `pages/Affiliates.jsx`: negative balance tile.
- `pages/Maintenance.jsx`: the urgent-alerts tile when its count is greater than 0.
- `pages/financial/SalariosTab.jsx`: the unpaid tile when unpaid is greater than 0, **only if** the pre-Maré version showed it red. Check with `git show 38c057a:frontend/src/pages/financial/SalariosTab.jsx`. If it was not red, leave it as it is and report that.

- [ ] **Step 1: Write the failing tests.**
  - MareStat: `tone="mau"` tints the box or dot red, and the value is still `text-ocean-900`.
  - For each listed page:
    - the bad state gets the `mau` tint mark (`[data-mare-stat-tint]` with the red classes);
    - a normal state does not get it (Review Focus 4).
- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run MareStat FinancialResultado Analytics Affiliates Maintenance FinancialPessoal`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass.** Run the same command, then the full suite. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat: tom vermelho no quadro de numeros para perdas e estados criticos`.

### Task 3: Remove buttons red at rest

**Files:**
- Modify: `frontend/src/components/shared/IconBtn.jsx`.
- Test: a direct `IconBtn` test in `frontend/src/__tests__/mareOperacaoFinal.test.jsx`, where the existing `IconBtn` tests live. Also every page test that pins `hover:text-error` on a delete button: there are 14 test files. Find them with `grep -rln "hover:text-error" src/__tests__`.

**Interfaces:**
- `DELETE_HOVER` becomes `'text-[var(--error)] hover:bg-[var(--error-light)]'`: red at rest, light red background on hover.
- `TOGGLE_HOVER_ACTIVE` keeps today's value exactly.
- `IconBtn` adds the default `text-n-500` only when neither `className` nor `hover` carries a resting `text-` colour token (a token starting with `text-` with no `hover:` prefix). The colour classes are never stacked.

- [ ] **Step 1: Write the failing tests.**
  - `IconBtn` with `hover={DELETE_HOVER}`: its tokens include `text-[var(--error)]` and do not include `text-n-500`.
  - With `TOGGLE_HOVER_ACTIVE`: it includes `text-n-500` and does not include `text-[var(--error)]` (Review Focus 2).
  - With no hover: it includes `text-n-500`.
  - With a `className` colour: that colour wins and `text-n-500` is absent.
- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run mareOperacaoFinal`. Expected: FAIL.
- [ ] **Step 3: Implement it.** Then update each page test that asserts `hover:text-error` on a delete button to assert `text-[var(--error)]` with whole tokens.
  - The "no error colour" guards that strip `hover:text-error` may stay as they are.
  - `text-[var(--error)]` does not match their `(text|bg|border)-error` pattern, so the guards still pass. Confirm this per guard.
- [ ] **Step 4: Run them and see them pass.** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat: botoes de remover vermelhos em repouso`.

### Task 4: Real links styled as buttons, and the profile camera name

**Files:**
- Modify:
  - `frontend/src/components/ui/Button.jsx`: add an optional `as` prop, default `'button'`. When `as` is given, it renders that element or component with the same classes and passes the other props through (`href`, `to`, `target`, `rel`, `download`). It omits `disabled` and `type` when the element is not a button. With `as` absent, the output is byte-identical to today's.
  - `frontend/src/pages/settings/PerfilPublicoTab.jsx` (around :406 `Link`; :424, :439 and :456 `<a>`).
  - `frontend/src/pages/PageEditor.jsx` (around :193 `<a>`).
  - `frontend/src/pages/Profile.jsx`: the camera button.
- Test:
  - `ui.test.jsx`: `Button` with no `as` is unchanged (frozen); `Button as="a"` renders an `<a>` with the button classes.
  - `Settings.test.jsx`, `PageEditor.test.jsx` and `ProfileIngles.test.jsx`.

- [ ] **Step 1: Write the failing tests.**
  - Each of the five links renders as a single `<a>` with the same `href`, `target`, `rel` and `download`, and the same accessible name. No `button` is inside an `<a>` (Review Focus 5).
  - The camera button has an accessible name.
    - Use `settings.perfil.chooseLogo` only if Profile's camera really changes the logo: read `Profile.jsx`.
    - If it changes a personal photo, add a new key (for example `profile.changePhoto`) in PT, EN, DE and NL: "Alterar foto", "Change photo", "Foto ändern", "Foto wijzigen".
- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run ui Settings PageEditor ProfileIngles`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Pass `as={Link}` with `to` for the router link.
  - Pass `as="a"` for the `<a>` links.
- [ ] **Step 4: Run them and see them pass.** Run the same command, then the full suite and `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat: ligacoes com aspecto de botao e nome no botao da camara`.

### Task 5: Browser check (controller task)

The controller uses the fake API (`verif/mock-api.js`).

- [ ] **Step 1: Check the following inside the app, at 375 px and 1280 px:**
  - tabs on `/definicoes` and `/colaboradores`, and chips on `/vouchers` and `/ocorrencias`, measured at 44 px on phones and unchanged on desktop;
  - the red tiles on `/financeiro` (Resultado) and `/manutencao`;
  - red-at-rest remove buttons on `/vouchers` and `/unidades`;
  - the PerfilPublico and PageEditor links.
- [ ] **Step 2: Open one portal page outside the app**, if one is reachable with the fake API, and confirm tabs and chips look as before.
- [ ] **Step 3: Record findings** for the final review.
