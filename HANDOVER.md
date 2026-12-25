# HANDOVER: Warehouse & Projects Inventory System (SaaS)

> Build brief for Claude Code. Read this whole file before writing code.
> Product owner: Saif (developer, 50% owner). Business partner: 50% owner, non-technical, Arabic-speaking.
> Source of truth for business rules: this file. If something here conflicts with your assumptions, this file wins. If something is missing, check "Open questions" and ask before inventing behaviour.

---

## 1. What we are building

A multi-tenant, subscription-based web app (installable PWA) for construction companies and factories to manage stores and materials across multiple projects (sites).

- Each **company** (tenant) signs up, gets a private account, creates **projects** (each project has its own store), adds **users**, and records stock movements.
- Storekeepers work from phones on site, **including offline**. Management sees live stock quantity and value across all projects.
- Sold as a monthly or annual subscription with a 7-day free trial. Plans limit the number of projects; each project includes 3 user accounts.
- Full **Arabic and English** UI, switchable per user, with proper RTL.

The first customer is a Nairobi contractor currently running this on Google Sheets (projects SYMPHONY, PAVO, OSTREA, plus CEDAR, ALDER, BIRCH, ELMGROVE in transfer records). Their data will be migrated (see section 14).

---

## 2. Tech stack (fixed)

| Layer | Choice |
|---|---|
| API | NestJS (TypeScript) |
| ORM / DB | Prisma + PostgreSQL |
| Web | React + Vite + TypeScript + TailwindCSS |
| PWA / offline | vite-plugin-pwa (Workbox), IndexedDB via Dexie |
| Validation | zod schemas shared between web and API |
| i18n | react-i18next (web), nestjs-i18n or simple message catalog (API errors) |
| PDF export | Server-side HTML to PDF with Playwright + Chromium (required for correct Arabic shaping and RTL) |
| Excel export / import | exceljs |
| Auth | Email or phone + password (argon2), JWT access token + httpOnly refresh cookie |
| Local dev | Docker Compose (Postgres) |
| Deploy | Railway (API, web, Postgres) |
| Tests | Jest (API unit + e2e with a real test DB), Vitest (web), Playwright (critical E2E flows) |

Repo layout (pnpm workspaces):

```
apps/api        NestJS app
apps/web        React PWA
packages/shared zod schemas, enums, shared types, money/qty helpers
docs/           this file, ADRs, source documents from the client
```

Do not use pdfkit, jsPDF or similar for Arabic PDFs: they break Arabic letter joining and bidi. Render HTML (dir="rtl", Arabic web font such as IBM Plex Sans Arabic or Noto Naskh Arabic) and print with Chromium.

---

## 3. Glossary

| Term | Meaning |
|---|---|
| Company / tenant | A subscribing organisation. All data is scoped to it. |
| Project | A construction site or factory line. Has exactly one store (warehouse) in v1. |
| Item | Catalog entry (material) with a code, category, unit, min qty, optional expiry tracking. Company-wide. |
| Movement | An immutable ledger row that changes stock in one project. |
| Block / Floor / Apartment / Element | Optional location tags on issues (e.g. Block A, Floor 3, Apt 12, Element = slab / columns / plaster). |
| Plan line | Planned quantity of an item for a project, optionally per block and/or element (from the BOQ). |
| Asset | Company tools and equipment (vibrators, welding machines, scaffolding) tracked by quantity and custody. |
| Seat | One user account. Each project includes 3 seats. |

---

## 4. Roles and permissions

Four roles. A company assigns its seats to roles however it wants.

| Role | Scope | Can | Cannot |
|---|---|---|---|
| STOREKEEPER | Own project only | Record receipts, issues, returns, transfers (dispatch and receive), view own store balance and item cards | Edit/void a movement older than 24h without approval; see other projects; edit catalog; enter prices (unless project setting allows) |
| ACCOUNTANT | Assigned project(s) (see open question Q1) | View everything in scope, enter/fix unit prices, financial reports | Change quantities |
| STORES_MANAGER | All projects in company | Manage item catalog (the ONLY role that can create/edit item codes), approve edit requests, see all projects, manage plan lines, manage assets | Billing |
| MANAGEMENT | All projects in company | Master consolidated view, dashboard, all reports, manage users and roles, manage subscription and billing, company settings | (none) |

Rules:
- The item catalog is controlled by STORES_MANAGER only (client requirement: "one person controls the codes").
- Project setting `storekeeperCanEnterPrices` (default false): for projects with no accountant, lets the storekeeper enter prices on receipts. Toggled by MANAGEMENT or STORES_MANAGER per project.
- The master consolidated view across all projects is visible to MANAGEMENT (and STORES_MANAGER for operations). Never to STOREKEEPER.
- Enforce permissions in the API (guards + service-level checks). The UI hiding a button is not security.

---

## 5. Plans, seats and entitlements

Prices are in KES and must be stored in the DB (Plan table), not hardcoded.

| Plan | Monthly | Annual (10x monthly) | Max projects | Seats |
|---|---|---|---|---|
| BASIC | 10,000 | 100,000 | 1 | 3 per project |
| PROFESSIONAL | 18,000 | 180,000 | 3 (2 to 3 projects) | 3 per project (max 9) |
| ENTERPRISE | 30,000 | 300,000 | Unlimited (more than 3) | 3 per project |

- **Extra seat add-on:** 2,000 KES per seat per month, attached to a specific project, on top of the 3 included seats. Billed with the subscription.
- **Upgrade:** any time, pay the prorated difference. A new project beyond the plan limit is only possible by upgrading.
- **Downgrade:** only allowed if current usage fits the lower plan (projects and seats). Otherwise show what must be archived first.
- **One-off setup fee** (handled outside the app, recorded by platform admin): 20,000 KES without data migration, 30,000 KES with migration (migration includes importing old data and planned quantities).

### Hard enforcement (non-negotiable)
1. When `activeProjects >= plan.maxProjects`, "Add project" is disabled in UI AND the API rejects with `PLAN_PROJECT_LIMIT` and an upgrade hint.
2. When a project's `activeUsers >= 3 + extraSeats(project)`, "Add user" is disabled AND the API rejects with `SEAT_LIMIT`.
3. Every user (except company-wide roles, see Q1) belongs to exactly one project (`homeProjectId`) and can only access that project's data. A seat cannot be "reused" in another project.
4. Check limits inside a DB transaction with a row lock on the company (`SELECT ... FOR UPDATE`) to prevent races creating extra projects/users.
5. Deactivated users free their seat. Archived projects free their project slot but keep data read-only.

### Single active device per account
- Each user has `sessionVersion`. Login increments it and binds the new session to the device. Tokens carry `sessionVersion`; any request with an old version returns `SESSION_REPLACED` and the client logs out with a clear message ("This account was opened on another device").
- Purpose: stop several people sharing one login to dodge seat limits.
- Interaction with offline: queued offline commands belong to the user + device that created them. After `SESSION_REPLACED`, the old device must re-login before its outbox can sync; the outbox is kept, not discarded.

---

## 6. Subscription lifecycle

States: `TRIALING -> ACTIVE -> GRACE -> READ_ONLY`, plus `CANCELLED`.

| State | Duration | Behaviour |
|---|---|---|
| TRIALING | 7 days from signup | All features, no payment details required. Reminder 2 days before end. |
| ACTIVE | Until period end | Everything works. |
| GRACE | 5 days after a missed renewal | Everything works; daily banner and reminder. |
| READ_ONLY | After grace | Users can VIEW data only. **No new movements, no edits, no PDF/Excel export, no printing.** Paying restores ACTIVE immediately. |
| CANCELLED | On explicit cancellation | Data kept. Customer may request ONE full Excel export of their data, fulfilled by platform admin (not self-serve). |

- Enforce READ_ONLY in the API: a global guard rejects all mutating endpoints AND all export/print endpoints with `SUBSCRIPTION_READ_ONLY`. Also hide/disable in UI.
- Never delete tenant data because of non-payment.
- *(Superseded 2026-12-22, D-201: payments go through Paddle, in dollars. Paystack, built for this rule, was removed in D-205.)*
- Payment: M-Pesa (STK push) and card through a Kenyan aggregator. Wrap behind a `PaymentProvider` interface; implement one provider first (candidates: Paystack, IntaSend, Pesapal: see Q4). Handle webhooks idempotently.
- Record every invoice/payment in the DB. Support manual payment entry by platform admin (bank transfer).

---

## 7. Core domain rules

### 7.1 Item catalog
- Fields: `code` (unique per company, immutable after first movement), `nameEn`, `nameAr` (at least one required), `categoryId`, `unit`, `minQty` (per project override allowed), `tracksExpiry` (bool), `dimensions`, `pcsPerBox`, `m2PerBox`, `imageUrl`, `notes`, `customFields` (JSONB), `active`.
- Only STORES_MANAGER creates/edits items. Items with movements can be deactivated, never deleted.

### 7.2 Movement ledger (append-only)
Every stock change is a `Movement` row. Rows are never updated in place for quantities or costs that users entered; corrections are done by voiding (reversal row) and re-entering.

Movement types:
- `OPENING_BALANCE`
- `RECEIPT` (from supplier): qty, unitPrice (nullable => `pricePending=true`), supplier, docNo (delivery note), optional expiryDate
- `ISSUE` (to site usage): qty, block, floor, apartment, element, supervisor
- `RETURN_FROM_SITE`: material back from site to store, with `returnReason`
- `RETURN_TO_SUPPLIER`: material back from store to supplier, with `returnReason`
- `TRANSFER_OUT` / `TRANSFER_IN`: created by the transfer workflow (7.5)
- `ADJUSTMENT`: stock count correction (STORES_MANAGER only, reason required)
- `VOID`: reversal of a prior movement (links `voidsMovementId`)

Return reasons enum: `EXCESS`, `DAMAGED`, `NOT_MATCHING_SPEC`, `OTHER` (+ free text required when OTHER).

Validation:
- Issue / return-to-supplier / transfer-out cannot exceed available balance at that project. Server is authoritative.
- Dates: movement has `occurredAt` (business date chosen by user, default today) and `createdAt` (server). Back-dating more than N days (setting, default 7) requires STORES_MANAGER.

### 7.3 Valuation: moving weighted average cost (per project, per item)
- Maintain `ItemBalance(projectId, itemId, qty, avgCost, value)`.
- Receipt / inbound at cost c, qty q: `newAvg = (qty*avg + q*c) / (qty + q)`.
- Issue / outbound qty q: valued at current `avgCost`; avg unchanged.
- Store the computed `unitCost` and `totalValue` on each movement.
- `TRANSFER_OUT` leaves at source avg; the matching `TRANSFER_IN` enters destination at that same unit cost.
- `RETURN_FROM_SITE` re-enters at the cost it was issued at (or current avg if not traceable; document choice).
- **Price pending receipts:** quantity counts immediately; cost is unknown. When the accountant later sets the price, **replay** that item/project ledger from the receipt's `occurredAt` forward to recompute avg costs and movement values. Implement replay as a pure function over ordered movements (order by `occurredAt`, then `createdAt`, then id) so it is deterministic and unit-testable. Back-dated movements also trigger replay.
- Show "price pending" receipts in alerts and mark affected valuations as provisional in reports.

Required unit test (from the client document):
```
Receipt 100 bags @ 800  -> value 80,000
Receipt  50 bags @ 860  -> value 43,000
Average  150 bags @ 820 -> value 123,000
Issue     60 bags @ 820 -> value 49,200
Remaining 90 bags @ 820 -> value 73,800
```

Use integer minor units or Prisma `Decimal` for money and quantities. Never JS floats for persisted values.

### 7.4 24-hour lock and edit approvals
- The creator (STOREKEEPER) may void/edit their own movement within 24 hours of `createdAt`.
- After 24h, they submit an `EditRequest` (proposed change + reason). STORES_MANAGER approves or rejects. Approval executes as VOID + new movement atomically, linked to the request.
- STORES_MANAGER and MANAGEMENT can void directly with a reason (still audited).
- Nothing is hard-deleted. Voided movements remain visible (struck through) with reason.

### 7.5 Transfers between projects (two-step)
1. Source storekeeper creates `Transfer` with lines -> status `DISPATCHED`. Creates `TRANSFER_OUT` movements; goods show as **in transit**.
2. Destination storekeeper sees incoming transfers, confirms received qty per line -> status `RECEIVED` (or `PARTIALLY_RECEIVED` when any line received < sent). Creates `TRANSFER_IN` movements.
3. Discrepancy (received < sent) raises a red alert to management with the difference and value.
4. Source can cancel only while `DISPATCHED` and nothing received (creates reversing movements).
- In-transit stock is reported separately (belongs to neither store until received).
- A destination storekeeper sees only transfers addressed to their project.

### 7.6 Planned vs actual (v1, high priority)
- `PlanLine(projectId, itemId, block?, element?, plannedQty)`, created by STORES_MANAGER or via import (BOQ).
- Actual = net issued (issues minus returns-from-site) matching the same project/item and, when set on the plan line, the same block/element.
- Report per item and per block/element: planned, issued, remaining, % used, overrun highlighted red.
- Alert when cumulative actual reaches 100% of planned (e.g. tiles for Block A fully issued) and again on any issue beyond plan. Option (project setting) to require STORES_MANAGER approval for issues beyond plan.

### 7.7 Assets (tools and equipment)
- `Asset`: name, category, unitPrice, totalQty, notes, optional serial numbers.
- `AssetAssignment`: assetId, qty, to project and/or person, issuedAt, expectedReturn, returnedAt, condition on return (`GOOD`, `NEEDS_MAINTENANCE`, `DAMAGED`, `LOST`).
- Derived: available qty (in main store), qty assigned out, total value, full history log per asset.

### 7.8 Alerts (all shown in red, top of screen + alerts page)
> *Note 2026-12-18 (M21, owner's yes): alerts are now tiered by severity and only the urgent tier is red; see D-189 in `docs/DECISIONS.md`. The text of this section is kept as written.*

- Item at or below min qty (per project).
- Expiry: receipts with `expiryDate` within N days (setting, default 30) where the item still has stock, and expired stock.
- Planned qty fully issued / exceeded.
- Transfer dispatched but not received after N days; transfer received short.
- Receipt with price pending.
- Edit requests awaiting approval (for STORES_MANAGER).
- Subscription grace / read-only banners.

---

## 8. Screens (v1)

1. Auth: signup (creates company + trial + first MANAGEMENT user), login, forgot password, language toggle on every screen.
2. Onboarding wizard: company profile, first project, invite users, link to import guide.
3. Dashboard (MANAGEMENT / STORES_MANAGER): total stock value, value per project, most and least requested items (chart), open alerts count, in-transit value.
4. Movement entry (mobile-first): one screen with type selector (Receipt / Issue / Return / Transfer). Searchable item picker (code or name, Arabic or English), date picker, numeric inputs, block/floor/element pickers from project lists. Prevents over-issue. Works offline.
5. Item card (stock ledger): pick item, optional project and date range, shows every in/out with dates and running balance, export PDF.
6. Stock on hand: per project and consolidated (master view, management only).
7. Transfers: outgoing, incoming (to confirm), history.
8. Assets: list, assign, return, history.
9. Plan vs actual: plan lines management + report.
10. Reports (all exportable PDF + Excel, blocked in READ_ONLY): stock on hand, fast/slow movers, stock valuation, consumption by project/block/element, plan vs actual, transfers, returns, audit log.
11. Approvals: edit requests queue.
12. Catalog (STORES_MANAGER): items, categories, units, project lists (blocks, floors, elements).
13. Settings: company, projects (incl. `storekeeperCanEnterPrices`), users and roles (with seat counter "2 of 3 used"), custom fields, subscription and billing, plan upgrade, extra seats.
14. Import centre (section 10).
15. Platform admin (separate guarded area for us): tenants list, plan and subscription override, manual payments, setup fee records, one-time export for cancelled tenants.

---

## 9. Flexibility (contractors and factories)

- Built-in optional fields (block, floor, apartment, element, supervisor) can be hidden per company.
- Company-defined custom fields on Item and Movement (`FieldDefinition`: key, labelEn, labelAr, type text/number/date/select, required, options). Stored in `customFields` JSONB. Custom fields never affect balances or valuation.

---

## 10. Import centre and in-app import guide

The client must be able to migrate from any previous system via Excel, guided inside the app (bilingual, step by step with screenshots).

Templates (downloadable .xlsx with headers in AR + EN, an example row, and a "how to fill" sheet):
1. Items (catalog)
2. Opening balances (per project: item code, qty, unit cost)
3. Historical movements (optional)
4. Assets
5. Plan lines (BOQ planned quantities)

Flow: download template -> fill -> upload -> server validates every row -> preview with row-level errors (invalid date, unknown item code, missing qty, negative balance (a warning the user acknowledges at confirm; D-042), duplicate code) -> user fixes and re-uploads -> confirm -> committed in one transaction (all or nothing) -> import report saved.

Date parsing must accept `d/m/yy`, `d/m/yyyy`, `d\m\yy`, `d.m.yy`, Excel serial dates, and flag anything ambiguous or unparseable instead of guessing (the client's real data contains values like `21/8//26`, `18/8/8/26`, `RETURN`).

---

## 11. Offline-first PWA

- Installable on Android/iOS/desktop. App shell + reference data (items, projects, lists, own balances) cached in IndexedDB; refreshed on reconnect and periodically.
- Writes while offline go to an **outbox** of commands (`{ id: uuid, type, payload, createdAt, userId, deviceId }`).
- Sync: POST commands in order to `/sync/commands`; the API processes each idempotently by command id; returns per-command result.
- Server is authoritative. If a command fails validation (e.g. not enough stock because another movement synced first), mark it as a **sync issue** shown to the user with the reason and options (edit and retry, discard). Never silently drop.
- Client checks against cached balance before queuing to catch obvious errors early.
- Visible indicator: online/offline + "N movements waiting to sync".
- Only movement entry and transfer receive confirmation need to work offline in v1. Reports and admin screens can require connectivity.

---

## 12. Internationalisation and RTL

- Languages: Arabic (`ar`, RTL) and English (`en`, LTR). Per-user preference, switch from the header, persisted on the user.
- Set `<html dir lang>` dynamically. Use Tailwind logical utilities (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`) everywhere; no hardcoded left/right.
- All user-facing strings in translation files from day one. No inline strings.
- Numbers: Western digits (0-9) in both languages, thousands separators. Currency label "KES" / "شلن".
- Item names: show `nameAr` in Arabic UI (fallback `nameEn`) and vice versa.
- PDFs and Excel exports follow the user's language (Arabic PDFs right-to-left).
- API error codes are stable strings (e.g. `SEAT_LIMIT`); the web app translates them.

---

## 13. Security, audit, non-functional

- **Tenant isolation:** `companyId` on every tenant table. Enforce via a Prisma client extension that injects `companyId` filters from the request context, PLUS Postgres Row Level Security as defence in depth. Write e2e tests proving company A can never read or write company B data through any endpoint.
- **Audit log:** every create/void/approve/settings/user/billing change: actor, action, entity, before/after JSON, timestamp, ip, deviceId. Read-only in UI for MANAGEMENT.
- Auth: argon2 hashing, rate-limited login, httpOnly secure refresh cookie, CSRF protection on cookie-authenticated endpoints, helmet, CORS allowlist, input validation with zod on every endpoint.
- No business logic or formulas exposed client-side that a user could alter (client requirement: "formulas fully protected"). All calculations happen on the server.
- Backups: daily automated Postgres backups (Railway) + documented restore procedure.
- Performance targets: movement entry save < 500 ms p95 online; item card for 10k movements < 2 s.
- Logging with request id; no secrets or personal data in logs.

---

## 14. Pilot customer data migration (from the uploaded workbooks)

Source files (kept locally, git-ignored, in `out/pilot-original/`, never committed; D-163. The tests use a synthetic fixture of the same shape, `apps/api/test/fixtures/pilot-synthetic/generate.ts`):
- `_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx`: `Master_Items_Directory` (647 codes, columns: Item Code, Category, Description, Unit, Dimensions, Pcs/Box, M²/Box, Critical Quantity, Image/Notes), `Consolidated_Transactions_Log` (~2,092 rows: SYMPHONY 958, OSTREA 1,053, PAVO 81), `Financial_Dashboard`.
- `_Project_Site_O.xlsx`: OSTREA site workbook (`Transactions_Log` columns: Item Code, Description, Unit, Date, Project Name, Block/Villa, Floor, Apartment, Element, Doc No, Qty In, Unit Price, Total In Value, Qty Out, Item Balance, Current Stock Value, Supervisor).
- `INTERSITE_SHEETS_UPDATE_30_JULY_2026.xlsx`: 14 side-by-side "FROM X TO Y" transfer blocks with free-text item names (no codes) across 7 sites.
- Client requirements document (Arabic .docx) and partner feedback document.

Known data problems the migration script must report, not silently fix:
- ~1,620 of 2,092 dates stored as text in mixed formats; some invalid.
- Most receipts have no unit price (SYMPHONY 63 of 149 priced, OSTREA 58 of 180, PAVO 36 of 81). Import them as `pricePending`.
- 194 item codes with empty descriptions; placeholder names like `DISPLAY SHELF SIZE 00000`; only 2 items have a critical quantity.
- Inter-site transfers use free-text names: produce a mapping sheet (free text -> item code) for the client to confirm before importing transfers.
- Element values inconsistent in case (`slab`/`Slab`, `column`/`columns`): normalise via a confirmed mapping.

Deliver migration as a repeatable script (`apps/api/scripts/migrate-pilot.ts`) that outputs: an import-ready set of template files + a data quality report (xlsx) for the client to review.

---

## 15. Suggested data model (starting point, refine as needed)

```prisma
model Company {
  id            String   @id @default(uuid())
  name          String
  defaultLocale String   @default("ar")
  createdAt     DateTime @default(now())
  subscription  Subscription?
  projects      Project[]
  users         User[]
  items         Item[]
}

model Plan {
  id              String  @id            // BASIC | PROFESSIONAL | ENTERPRISE
  monthlyPriceKes Int
  annualPriceKes  Int
  maxProjects     Int?                   // null = unlimited
  seatsPerProject Int     @default(3)
  extraSeatPriceKes Int   @default(2000)
}

model Subscription {
  id            String   @id @default(uuid())
  companyId     String   @unique
  planId        String
  interval      BillingInterval          // MONTHLY | ANNUAL
  status        SubscriptionStatus       // TRIALING | ACTIVE | GRACE | READ_ONLY | CANCELLED
  trialEndsAt   DateTime?
  periodEndsAt  DateTime?
  graceEndsAt   DateTime?
  cancelledAt   DateTime?
  exportUsed    Boolean  @default(false)
}

model Project {
  id                        String  @id @default(uuid())
  companyId                 String
  name                      String
  status                    ProjectStatus  // ACTIVE | ARCHIVED
  extraSeats                Int     @default(0)
  storekeeperCanEnterPrices Boolean @default(false)
  requireApprovalOverPlan   Boolean @default(false)
}

model User {
  id             String  @id @default(uuid())
  companyId      String
  homeProjectId  String?           // null only for company-wide roles (see Q1)
  role           Role              // STOREKEEPER | ACCOUNTANT | STORES_MANAGER | MANAGEMENT
  name           String
  email          String?  @unique
  phone          String?  @unique
  passwordHash   String
  locale         String   @default("ar")
  active         Boolean  @default(true)
  sessionVersion Int      @default(0)
  activeDeviceId String?
}

model Item {
  id          String  @id @default(uuid())
  companyId   String
  code        String
  nameEn      String?
  nameAr      String?
  categoryId  String
  unit        String
  minQty      Decimal?
  tracksExpiry Boolean @default(false)
  customFields Json?
  active      Boolean @default(true)
  @@unique([companyId, code])
}

model Movement {
  id             String   @id @default(uuid())
  companyId      String
  projectId      String
  itemId         String
  type           MovementType
  qty            Decimal            // always positive; direction from type
  unitPrice      Decimal?           // entered price (receipts)
  pricePending   Boolean  @default(false)
  unitCost       Decimal?           // computed by valuation
  totalValue     Decimal?
  occurredAt     DateTime
  createdAt      DateTime @default(now())
  createdById    String
  docNo          String?
  supplier       String?
  block          String?
  floor          String?
  apartment      String?
  element        String?
  supervisor     String?
  expiryDate     DateTime?
  returnReason   ReturnReason?
  returnNote     String?
  transferLineId String?
  voidsMovementId String?  @unique
  voided         Boolean  @default(false)
  clientCommandId String? @unique    // offline idempotency
  customFields   Json?
  @@index([companyId, projectId, itemId, occurredAt])
}

model ItemBalance {
  projectId String
  itemId    String
  companyId String
  qty       Decimal
  avgCost   Decimal
  value     Decimal
  @@id([projectId, itemId])
}

model Transfer { /* fromProjectId, toProjectId, status, dispatchedAt/By, receivedAt/By, lines */ }
model TransferLine { /* transferId, itemId, sentQty, receivedQty, unitCost */ }
model PlanLine { /* projectId, itemId, block?, element?, plannedQty */ }
model Asset { /* name, category, unitPrice, totalQty */ }
model AssetAssignment { /* assetId, qty, projectId?, personName?, issuedAt, returnedAt?, condition? */ }
model EditRequest { /* movementId, requestedById, proposed Json, reason, status, decidedById, decidedAt */ }
model FieldDefinition { /* companyId, entity, key, labelEn, labelAr, type, options, required */ }
model AuditLog { /* companyId, actorId, action, entity, entityId, before Json, after Json, at, ip, deviceId */ }
model Invoice { /* companyId, kind (SUBSCRIPTION|EXTRA_SEAT|SETUP_FEE), amountKes, status, provider, providerRef */ }
model ImportJob { /* companyId, kind, status, fileUrl, errors Json, committedAt */ }
```

---

## 16. Build order (milestones)

Each milestone ends with passing tests, a short demo note, and a commit. Do i18n and tenancy from M0, not later.

| # | Milestone | Done when |
|---|---|---|
| M0 | Monorepo scaffold, Docker Postgres, Prisma, auth, company signup, tenancy enforcement + RLS, roles/guards, i18n skeleton AR/EN with RTL, CI | Signup -> login -> empty dashboard in both languages; tenant isolation e2e tests pass |
| M1 | Catalog, projects, users with seat and project limits, single-device sessions, receipts/issues, valuation engine with replay, item card | Cement example test passes; limits enforced under concurrent requests |
| M2 | Returns, adjustments, 24h lock + edit requests, voids, audit log, transfers (two-step, in transit, discrepancy) | Full transfer + approval flows covered by e2e tests |
| M3 | Plan lines + plan vs actual, assets, alerts engine, dashboard, reports, PDF (Chromium, Arabic RTL) and Excel exports | Reports render correctly in Arabic and English |
| M4 | Import centre: templates, validation preview, transactional commit, in-app bilingual guide | Pilot data imports via templates |
| M5 | Offline PWA: caching, outbox, sync endpoint, sync issues UI | Airplane-mode test: record 10 movements offline, reconnect, all sync or surface issues |
| M6 | Subscriptions: trial, plans, upgrade/downgrade, extra seats, payment provider, webhooks, grace, read-only enforcement (incl. exports), cancellation export, platform admin | State machine fully tested with simulated clocks |
| M7 | Pilot migration script + data quality report, hardening, performance pass, backup/restore doc, deployment on Railway | Client data live in a staging tenant |

---

## 17. Acceptance checklist (client spec mapping)

- [x] Works online and offline
- [x] Calculations protected (server-side only)
- [x] Dashboard charts: stock value, most and least requested items
- [x] Item catalog controlled by one role
- [x] Per-item movement ledger with running balance
- [x] Error-reducing entry screen (pickers, over-issue blocked)
- [x] Tools and assets with price, qty, available, history
- [x] Inter-project transfers with in-transit state
- [x] Item filter with in/out/dates and PDF print
- [x] Red alerts: min qty, expiry, planned qty fully issued, general
- [x] Reports: qty available, fast/slow movers, stock value, plan vs actual
- [x] Four roles with clear permissions
- [x] Project without accountant: storekeeper may enter prices
- [x] Returns with reason
- [x] Add/hide fields without affecting results
- [x] Weighted average valuation
- [x] 24h lock with manager approval
- [x] Excel import from previous systems + in-app guide
- [x] No copyable file (SaaS)
- [x] Master view for management only
- [x] Arabic and English, user-switchable, full RTL
- [x] Plans, seat limits (3 per project + paid extras), single-device sessions
- [x] Trial 7d, grace 5d, read-only without download, cancellation one-time export

Two M1 ticks carry a stated residue, so the list is not read as promising more than it
closed. **Error-reducing entry screen** ships the item picker, the available-quantity line
and a server-side over-issue refusal; section 8.4's block/floor/element pickers are free text
until M3 brings plan lines, and Return/Transfer join the type selector in M2.
**Plans, seat limits** enforces three seats per project and the paid-extras arithmetic on top
of them; buying extras needs billing, which is M6.

The three M2 ticks carry theirs in the same way. **Inter-project transfers with in-transit
state** ships two-step dispatch and receive, the in-transit quantity on the stock balance, the
transfer list with a red shortfall badge, and the discrepancy stored per line and per transfer
(short quantity and value at the sender's cost, D-018, D-022); the red discrepancy alert and the
"not received after N days" alert (section 7.8) wait for M3's alerts engine, and so does
in-transit reporting beyond the list and the balance. **Returns with reason** ships both return
types with the reason list and a required note for Other (D-019); nothing is missing at this
milestone, though the wording awaits the Arabic review. **24h lock with manager approval** ships
voids and corrections inside the window, edit requests outside it, and the stores manager's queue
(D-020, D-021); the pending-approval red alert is M3's, and the "approval for issues beyond plan"
in section 7.6 waits for M3's plan lines. The entry screen's Return and Transfer types, named
above as M2 work, are in.

The two M3a ticks carry theirs in the same way. **Tools and assets with price, qty, available,
history** ships the asset list and detail with total, assigned out, lost, available, unit price
and value, the full assignment history, and the stores manager's create, edit, assign and return
(to a project and/or a person, with the condition on return; D-028: whole numbers,
whole-assignment returns, LOST never comes back to available); an asset cannot yet be deactivated
(the `active` flag hides and blocks nothing). Asset reports did not land with M3b; M4a ships both
(the asset register and the assignment history) with PDF and Excel (D-038).
**Red alerts: min qty, expiry, planned qty fully issued, general** ships the red strip at the top
of every signed-in screen (since M34, by the owner's word, a red number beside Alerts instead, D-217) and the alerts page, derived on every read and never stored (D-027):
minimum quantity per project (with per-project overrides), expiry soon and expired, plan fully
issued and exceeded, transfer not received after N days and received short, price pending, and
edit requests awaiting the stores manager; the subscription grace and read-only banners of
section 7.8 are M6's, with the subscription state machine, and nothing sends an alert by email or
push (no spec line asks for it). **Reports: ... plan vs actual** stays open for M3b: the plan vs
actual screen exists (section 7.6, D-026: planned, issued, returned, actual, remaining, % used,
overrun in red, and the optional stores-manager approval for issues beyond plan), but the report
with its PDF and Excel exports is M3b's. M1's residue on the entry screen is closed: block, floor
and element are pickers once a project keeps lists of them (D-025).

The five M3b ticks carry theirs in the same way, and close M3. **Dashboard charts: stock value,
most and least requested items** ships the management dashboard (D-034): total stock value and
value by project (the stock on hand report's own source, so the two agree), open alerts, value in
transit, and the most and least requested items over the last 30 company days as bar charts;
it is MANAGEMENT's and the stores manager's (§8.3), the "Projects" tile counts every active project
plus an archived one still holding stock, and the movers rank by issued quantity even across
different units. **Item filter with in/out/dates and PDF print** ships the item card's project and
date filters with In and Out columns, printed to PDF in the reader's language from the card's own
rows (D-033). **Reports: qty available, fast/slow movers, stock value, plan vs actual** ships the
eight reports of section 8.10 (stock on hand, valuation, fast and slow movers, consumption by
project, block and element, plan vs actual, transfers, returns and the audit log, D-032), each on
screen and as PDF and Excel from one definition (D-030); the reports refuse more than 5,000 rows
rather than truncate, and nothing is scheduled or emailed (no spec line asks for it). **Master
view for management only** ships the consolidated stock on hand, valuation and dashboard for
MANAGEMENT and the stores manager (section 4's "for operations"), never for a storekeeper or an
accountant, who get 403 rather than a silently narrowed "all projects" (D-031). **Arabic and
English, user-switchable, full RTL** now reaches the exports: an Arabic user's PDF is
right-to-left in a bundled Arabic font and an Arabic workbook's sheets are right-to-left, both with
Western digits (section 12); the Arabic copy is accepted as is (D-029) and a native review is still
welcome. Two residues belong to later milestones: exports are not yet blocked in READ_ONLY (M6,
every export is a plain authenticated GET its guard will cover), and the PDF exports need Chromium
in the deployed image (M7; the API refuses a PDF with `EXPORT_FAILED` where Chromium is missing).

The M4a tick carries its residue in the same way. **Add/hide fields without affecting results**
ships company-defined custom fields (D-035: text, number, date or select, on items and on receipts and
issues, required or not, deactivated rather than deleted) and the hiding of block, floor, apartment,
element and supervisor on the issue entry (D-036); neither reaches the valuation, the alerts or any
report calculation. Imports carry the custom columns in M4b; an item's own custom values show on its
card and its edit form, and a receipt's or issue's on the entry screen (a movement's values are not shown
after saving; they re-appear only when a correction pre-fills them), never as report columns; values are text, number, date or select only.

The M4b tick carries its residue in the same way. **Excel import from previous systems + in-app
guide** ships the stores manager's import centre (D-039 to D-043): five templates (items, opening
balances, historical movements, assets, plan lines) downloaded with the company's custom columns, a
preview that lists every issue by row and column and refuses nothing silently, an issue report as
a workbook, a confirm that writes the whole file or nothing, imported negative history as a warning
acknowledged at confirm (D-042), and the bilingual six-step guide at `/imports/guide`. The pilot's
item directory and two of its logs import through it (`docs/M4B-CLOSEOUT.md`, "Pilot data").
Transfers are not importable, and the free-text item mapping of the inter-site sheets (section 14)
is M7's, with the migration script, as is the element-case mapping. Imports are create-only: no
template updates an existing record. A project kind (opening balances, movements, plan lines) takes
one project per file, chosen at upload. A file is capped at 5 MB and 5,000 data rows, refused above
either, never truncated.

The M5 tick carries its residue in the same way. **Works online and offline** ships section 11's
offline scope (D-044 to D-047): the app shell from a service worker, the reference data (items,
projects and lists, balances, incoming transfers, returnable issues) cached in IndexedDB, movement
entry and transfer receipt confirmation offline into an outbox, a cold start with no network that
opens offline mode from a non-secret snapshot, idempotent sync through `POST /sync/commands`, the
"N waiting to sync" indicator, and every refusal kept as a sync issue to edit and retry, retry or
discard (`e2e/m5-offline.spec.ts`: ten movements and a transfer receipt offline, one refused and
retried). Everything else needs a connection, as section 11 allows: dispatching a transfer,
corrections and edit requests, cancellation, reports, imports and every admin screen. The
back-date limit is judged on server time at sync, so an offline entry synced after it goes to a
stores manager (a client question in `docs/M5-CLOSEOUT.md`), and a browser that refuses persistent
storage may clear queued entries under storage pressure.

**Calculations protected (server-side only)** is ticked with M5 (Ruling T8m-c). Every stored
figure is computed and validated server-side. The offline client's early balance check is advisory
only: the server re-checks every synced command by the same rules as the online endpoint (D-044,
D-046).

The M6 tick carries its residue in the same way. **Trial 7d, grace 5d, read-only without
download, cancellation one-time export** ships the derived state machine on an injectable clock
(D-048, tested with simulated clocks), READ_ONLY refusal of every write and every PDF/Excel export
with a route inventory that fails on any unclassified route, per-command refusal in offline sync
(D-049), billing with Paystack and a fake provider (D-050 to D-052), and the platform admin's
one-time full export after cancellation (D-053; `e2e/m6-subscriptions.spec.ts`). The residue: the
trial ends straight in READ_ONLY with no grace (M6-h) and cancellation is immediate (M6-e), both
client questions; reminders are in-app banners only (M6-i); a browser's print of a screen can be
discouraged, not prevented (M6-j); and Paystack is unverified against a live sandbox
(`docs/M6-CLOSEOUT.md`).

The M7 tick carries its residue in the same way. **No copyable file (SaaS)** is closed by what the
client is not given. There is no business logic or formula in the client: valuation, balances,
limits and every refusal are computed in the API. The offline client's balance check is advisory, and
the server re-checks every synced command (D-044, D-046). The production web bundle ships without
source maps (`vite.config.ts`, pinned by a test). Data leaves only through role-checked exports, and
those are refused in READ_ONLY (D-049). The residue: a browser can always save what it shows, and an
offline-capable device keeps the reference data it needs in IndexedDB (D-045). That is the same
residue as M6-j, and nothing stronger exists for a web app.

M7 ships HANDOVER §16 row M7 (`docs/M7-CLOSEOUT.md`, D-056 to D-063). `pilot:migrate` turns the
client's workbooks into import-ready templates, a data quality report that lists every change and
every excluded row, and two mapping proposals (D-056); transfers are mapped, not imported (M7-e).
`pilot:load` loads them through the real import centre as an HTTP client (D-057). The production API
refuses a development-shaped environment (D-058), and the web origin sends HSTS, `nosniff`, frame and
referrer headers (CSP is a known gap). Both §13 performance targets are measured and met (movement save
p95 37 ms; item card over 10,000 movements about 250 ms), and backup and restore are documented and
drilled (D-061). The API and Caddy web images, with Railway config and a local smoke test (D-059),
close M3b's residue: the API image carries Chromium and Arabic fonts, and the smoke test prints an
Arabic item-card PDF from it. The done-when, "client data live in a staging tenant", is met by the
local production stack behind a Cloudflare quick tunnel, by the owner's decision (D-062, M7-a as
amended): the pilot is loaded there (647 items, 1,983 movements, the company ACTIVE until 2027-03-11).
The Railway deploy waits for shipping (`docs/DEPLOY-RAILWAY.md`); its edge hop count and console
backups are unverified.

---

## 18. Open questions (ask Saif before deciding)

- **Q1. Seats for company-wide roles:** does a MANAGEMENT or STORES_MANAGER user consume one of a project's 3 seats (and which project), or are company-wide accounts counted separately? Current assumption: every user, including management, consumes a seat in one project; MANAGEMENT/STORES_MANAGER roles get company-wide visibility regardless of home project.
- **Q2. Accountant scope:** one project or all projects?
- **Q3. Multiple stores per project:** v1 assumes one store per project. Confirm.
- **Q4. Payment provider:** Paystack, IntaSend or Pesapal? Need merchant account details.
- **Q5. Expiry tracking:** is per-receipt expiry date enough, or is full lot/batch tracking (FEFO) needed?
- **Q6. Return-from-site valuation:** at original issue cost or current average?
- **Q7. Product name and domain** for branding, emails and PWA manifest.
- **Q8. VAT / KRA eTIMS invoicing** requirements for subscription invoices.

---

## 19. Working agreements for Claude Code

- Start each milestone by restating the plan in a few bullets, then implement.
- Write the valuation engine and limit enforcement test-first.
- Keep business rules in the API services, never only in the UI.
- Small, focused commits with clear messages. Do not push to main without passing tests.
- When a rule here is ambiguous, add it to "Open questions" in `docs/DECISIONS.md` and ask instead of guessing.
- Keep `docs/DECISIONS.md` (lightweight ADRs) updated with any choice you make.
