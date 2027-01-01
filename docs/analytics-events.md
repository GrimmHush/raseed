# Product analytics: questions, definitions and events

Written in M18 (Task 8, D-172; checklist 22). The owner chose **database-derived metrics only** (owner answer O1):

- no third-party analytics tool;
- no client events and no new subprocessor;
- no CSP change and nothing stored on a device.

Every number below is a count the server works out from rows Raseed already keeps.

**The pipeline:**

1. **The `metrics-rollup` job** (D-170) runs once a day, on the 00 UTC run of the `backup` cron (`docker/ops/backup.sh` `run_jobs`). It works one company at a time, inside that company's tenant transaction. It writes two count-only tenant tables:
   - `company_activity_weeks`: one row per company and week;
   - `company_milestones`: one row per company.
2. **The platform role** `raseed_platform` reads those two tables across companies, through the `platform_directory` SELECT policies (ruling M18-c). It also reads `companies`, PAID SUBSCRIPTION `invoices` and `plan_prices`. Those are the cross-tenant calls 31 to 34 and 21 in `apps/api/src/platform/platform-directory.service.ts`.
3. **`GET /platform/metrics?weeks=N`** turns those rows into the numbers below. N is 1 to 26, default 12. The arithmetic is one pure function, `computeMetrics` in `apps/api/src/platform/platform-metrics.ts`. The console never recomputes anything from movements or audit rows.
4. **The console's Metrics page** (`/platform/metrics`) shows:
   - a KPI row for the last full week;
   - a 12-week table, newest first;
   - the cancel reasons over those weeks.

**What the response holds:**

- Counts, codes and ratios only, never a company id or name, a user or a note. They are aggregates; with one reporting company they equal its figures: a week with one reporting company (or a cohort of one) shows that company's numbers, MRR included.
- Viewing the page writes no platform audit row. It is aggregate, unlike `COMPANY_VIEWED`.

## The questions it answers

| Question | Metric (per week) |
|---|---|
| Are companies signing up? | `signups` |
| Do new companies start using it? | `activated`, `activationRate`, `activationPending`, `medianHoursToFirstMovement` |
| Do trials turn into customers? | `paid`, `trialToPaidRate` |
| Is it used, and by the people it is for? | `activeCompanies`, `activeStorekeepers`, `movements`, `movementsPerActiveProject` |
| Is the offline queue carrying real work? | `movementsViaQueue`, `viaQueueShare` |
| Does the server refuse what the phones send? | `syncApplied`, `syncRejected`, `syncIssueRate` |
| Is revenue growing, and why? | `mrrKes`, `newMrrKes`, `expansionMrrKes`, `contractionMrrKes`, `churnedMrrKes`, `refundedKes` |
| Why do companies leave? | `cancellations`, `cancelReasons` |

## Weeks

- **A company's own weeks.** A week starts on Monday in the company's own zone (`companies.timezone`, D-024). A rollup row is keyed by that Monday's date.
- **The report's weeks.** The report lists the last N Mondays, ending with the week in progress in `Africa/Nairobi` (`METRICS_ANCHOR_ZONE`, the default zone). It groups each company's rows by their Monday's date. A company in a zone far from Nairobi can sit a few hours on the other side of a week boundary.
- **Each run recomputes two weeks.** Every run recomputes the week in progress and the week before it, with an upsert, so a run is idempotent and a missed day is caught up. A week's counts are final after the last run in the week that follows it.
- **The week in progress is partial.** The KPI row therefore shows the last full week.

**Not backfilled.**
- Weeks before a company's first rollup run are not backfilled beyond the previous week.
- A week that ended before the company signed up has no row.
- A week no company has a row for shows **null, not 0**, on every rollup number. On the page that is a dash, read as "Not counted".

**The snapshot columns** are `status`, `planId`, `interval` and `extraSeats`.
- While a week is in progress, each run writes the subscription's status, resolved at the job's clock (`resolveSubscription`, because the stored status is written lazily), with its plan, interval and extra seats on active projects.
- An ended week keeps its last in-week snapshot. A later run recomputes its counts but leaves the snapshot alone.
- **On the first production run, every company's previous-week row carries that run's status, plan and seats.** The row did not exist before, so the snapshot is the run's own, not one taken during that week.

## Definitions

### Cohort numbers

These are about the companies that signed up in the week, placed by the Monday of their own zone. They are read from `companies`, `company_milestones` and `invoices`, and are always present (0 with no signup).

| Metric | Definition |
|---|---|
| `signups` | Companies whose `companies.createdAt` falls in the week. |
| `activated` | Of those, companies with `company_milestones.activatedAt` set. |
| `activationRate` | `activated / signups`; null with no signup. |
| `activationPending` | Of those, companies not activated whose 72-hour window has not closed at the time of the request. A recent cohort's rate can still rise: read the rate with this number. It lags by up to one run (about 24 h): `activatedAt` is written by the nightly rollup, so a company that reached 10 since the last run still counts as pending, or, once its window has closed, as not activated, until the next run. |
| `paid` | Of those, companies with at least one **PAID SUBSCRIPTION invoice**, at any time so far. A row in `payments` alone is not enough: an unapplied payment is a `payments` row too. An UPGRADE, EXTRA_SEAT, EXTRA_PROJECT or SETUP_FEE invoice is not a subscription. A refund (`billing:refund`) leaves a PAID invoice PAID, so `paid` keeps counting a company whose subscription invoice was later refunded. |
| `trialToPaidRate` | `paid / signups`; null with no signup. It keeps rising as the cohort ages. |
| `medianHoursToFirstMovement` | The median of `firstMovementAt - createdAt`, in hours to one place, over the cohort companies with a first movement; null if none. |
| `signupsBySource` | Of `signups`, a count per source the owner chose at signup (`companies.signupSource`, optional, M26): `SEARCH`, `SOCIAL`, `REFERRAL`, `SALES`, `OTHER`, and `UNKNOWN` for none given. Always all six keys, zero-filled; they sum to `signups`. |

### Activation

Owner answers O2 and Q3, ruling M18-b; the one definition is `activationMovementWhere` in `apps/api/src/metrics/activation.ts`, with its thresholds in `ACTIVATION` (`packages/shared/src/activation.ts`).

**What counts.** A company is activated when its STOREKEEPERs **together** have recorded **10** counted movements within **72 hours** of signup. The 72 hours are absolute hours from `companies.createdAt`, by the movement's server `createdAt`. A counted movement:
- is not a VOID row;
- was not written by an import;
- is not a correction's replacement;
- was not written for an approved edit request.

A voided original still counts, and TRANSFER_OUT and TRANSFER_IN both count.

**`activatedAt`** is the 10th such movement's `createdAt`, not the job's time.

**Its consequences:**
- **`activatedAt` latches.** It is written the first time the count reaches 10 and never cleared. A later role change or void cannot un-activate a company.
- **The other milestones are recomputed on each run.** These are `firstProjectAt`, `firstUserCreatedAt` (the first `USER_CREATED` audit row) and `firstMovementAt` (the first counted movement). A milestone can therefore move if its row is removed.
- **Activation uses the creator's current role** (`users.role` at the time of the run). There is no role history.
  - A storekeeper's 10th in-window movement activates the company on the next run.
  - A storekeeper promoted after their 10th in-window movement, but before the next run, is never counted: their movements stop counting the moment they are promoted. If that storekeeper alone carried the company to 10, the company is never activated; it still activates if its other storekeepers reach 10 in the window by themselves. This is accepted under M18-b.
  - Someone promoted to STOREKEEPER after posting does count.
- **Server time.** An offline entry made on day 2 and synced on day 4 is outside the window.
- **The dashboard setup checklist is not the metric** (D-173). Its storekeeper step uses the same definition with no
  window (`activationMovementWhere(companyCreatedAt, { windowed: false })`), so it shows progress, not activation. A
  company whose storekeepers reach 10 movements after its first 72 hours finishes the checklist and is still not
  activated here. The checklist also has no latch: a promotion lowers its count, and the card can come back.

### Activity numbers

These come from `company_activity_weeks` and are summed over the week's rows. Each is null when no company has a row.

| Metric | Definition |
|---|---|
| `reportingCompanies` | Companies with a row for the week: the denominator of every number below. |
| `activeCompanies` | Rows with at least one counted movement in the week. |
| `activeStorekeepers` | Per company, the distinct users with a counted movement in the week whose current role is STOREKEEPER, summed. |
| `movements` | Counted movements (the four exclusions above) by server `createdAt` in the week. |
| `activeProjects` | Per company, the distinct projects with a counted movement, summed. |
| `movementsPerActiveProject` | `movements / activeProjects`, to one place; null with no active project. |
| `movementsViaQueue` | Counted movements that came through `/sync/commands`, defined below. |
| `viaQueueShare` | `movementsViaQueue / movements`; null with no movement. |
| `refundedKes` | KES refunded in the week (`payment_refunds.at`, `billing:refund`). |
| `syncApplied` | Commands `/sync/commands` applied in the week (M26), summed. Written by the route itself, not recomputed by the rollup. |
| `syncRejected` | Refusals in the week, summed (a retried command counts again). |
| `syncIssueRate` | `syncRejected / (syncApplied + syncRejected)`; null when neither happened. |

**The sync counters** (M26). `/sync/commands` adds each batch's counts to the company's row for the week in the company's own zone, after the batch and outside any command's transaction; a failed write is logged (`sync counters failed`) and the batch's answer is unchanged.
- An `APPLIED` command counts as applied; a `REJECTED` one counts as rejected, with one exception.
- **Left out:** `SUBSCRIPTION_READ_ONLY` (the client resends it unchanged after payment, so it says nothing about the command) and `DUPLICATE` (the first send was counted; the second changed nothing).
- **A stopped or aborted batch** (an unexpected error, or a session failure answered 401) counts the commands that already have a result. The commands from the stop on get none and stay queued, so a later batch counts them.
- A row the route creates has a null `status` and plan until the next rollup run fills its snapshot, the same day's lag as every current-week figure. `reportingCompanies` still counts it.
- The synthetic tenants in `JOBS_SKIP_COMPANY_IDS` are never counted.
- Counts only: no command, item, user or message is stored.

**`movementsViaQueue`.** The only reliable marker is the audit row's `requestId` of the form `<request>:<command>` (`sync.service.ts`):
- for a movement, its `MOVEMENT_CREATED` row has such a `requestId`;
- for a TRANSFER_IN, its transfer's `TRANSFER_RECEIVED` row has one and was written after it. A later TRANSFER_IN is the rest of a short transfer (`TRANSFER_REST_RECEIVED`, D-239), which is received online only.

It means "through the offline queue", including commands queued while the device was online. An online POST that carries a `clientCommandId` is not via-queue. `sync_commands` is not a measure of offline use either: online POSTs land there too.

### Revenue

**MRR, at list price.** The rollup snapshots each company-week's status, plan, interval and extra seats. The report prices them at **list price**: the plan's newest `plan_prices` row in effect at the week's last instant (now, for the week in progress). A row effective at the next Monday 00:00 Nairobi, as `billing:set-price` writes it, belongs to the next week.

**What counts.** Only ACTIVE and GRACE rows count. GRACE counts because the company has paid and is now overdue. TRIALING, READ_ONLY and CANCELLED rows count 0. A company-week's MRR is:

- `plan price + extraSeats × seat price` for a monthly plan;
- `(annual price + extraSeats × seat price × 12) / 12` for an annual one, rounded to whole KES per company.

That is `subscriptionAmount` in `apps/api/src/billing/pricing.ts`, as a renewal charges it.

**What it leaves out:**
- **Extra projects are not included.** The rollup has no `extraProjects` column, and the current value would be wrong for past weeks.
- **It is list price, not each company's contracted price.** The company-specific price, which applies a rise only after that company's PRICE_CHANGE notice plus 30 days (D-117, `PlanPricesService.companyPricesAt`), needs the company's `billing_notices`, which the platform role cannot read. So a list-price rise shows as expansion in the week it takes effect, for every company on that plan, even before their notice period ends.

**MRR movement, company by company, against the same company's row the week before:**

| Metric | Definition |
|---|---|
| `newMrrKes` | MRR of companies with none the week before. That is a first payment or a return. It also covers a company that signed up since the start of the week before and so has no earlier row. |
| `expansionMrrKes` | The rise of companies with MRR in both weeks. That covers a plan change, more seats, an annual switch, or a list-price rise. |
| `contractionMrrKes` | The fall of companies with MRR in both weeks. |
| `churnedMrrKes` | Last week's MRR of companies with a row this week and no MRR. That is cancelled, read-only, or back on a trial. |

**Gaps in the movement:**
- An older company with no row the week before (before the rollup's first run) moves nothing, because its week before is unknown.
- A company with no row this week is not counted as churn. Its row may simply not be written yet.
- A scheduled cancel (`cancelsAt`, D-148) is still ACTIVE, and still MRR, until its date.

### Cancellations

| Metric | Definition |
|---|---|
| `cancellations` | Every `SUBSCRIPTION_CANCELLED` audit row in the week, summed. A cancel followed by an undo still counts, and the undo (`SUBSCRIPTION_CANCEL_UNDONE`) is not subtracted. |
| `cancelReasons` | **Company-weeks** with at least one cancel, by the reason code of the week's **latest** cancel (`TOO_EXPENSIVE`, `MISSING_FEATURE`, `TOO_HARD`, `PROJECT_FINISHED`, `SWITCHED_TOOL`, `OTHER`; `CANCEL_REASONS`), and `NONE` when that latest cancel gave no reason. |

**Each row holds one code.** `cancelReason` is one per company-week, the latest row's code. So a company that cancels twice in a week with two reasons counts once, under the second, while `cancellations` counts 2. The page's reasons table sums company-weeks over the 12 weeks.

**The cancel note is never in the metrics** (ruling M18-a, owner answer Q1). The note stays in the `SUBSCRIPTION_CANCELLED` audit row's `after` only. The rollup reads the reason code and nothing else, and the platform role cannot read `audit_logs`. The CHECK on `company_activity_weeks.cancelReason` allows the six codes only.

## Exclusions

- **The synthetic tenant.** The companies in `JOBS_SKIP_COMPANY_IDS` are left out of every number: cohort, activity, MRR and reasons.
  - The rollup job passes them over, so they get no rows (D-083).
  - `computeMetrics` drops them as well, from the companies and the rollup rows; milestones and paid invoices are read only for the companies kept.
  - That covers a row written before the id was added to the list.
- **Deleted companies.** Rollup rows cascade with the company (audit-22 owner question 5), so a deleted tenant's history leaves every past week. The monthly review records the platform totals each month for that reason (`docs/SLO.md`).
- **The four movement exclusions** above (VOID, import, replacement, edit request) apply to every movement count.

## The audit-action mapping (the core events)

The checklist's core events already exist as tenant audit actions in `audit_logs`. Nothing new is emitted.

| Checklist event | Audit action | Used by the rollup |
|---|---|---|
| signup_completed | `COMPANY_CREATED` | no; `companies.createdAt` |
| project_created | `PROJECT_CREATED` | no; `firstProjectAt` reads `projects.createdAt` |
| user_invited | `USER_CREATED` (a manager creates the user; there is no invite flow) | `firstUserCreatedAt` |
| movement_created (type, online/offline) | `MOVEMENT_CREATED` (`after.type`; offline = `requestId` contains `:`) | `movementsViaQueue` |
| transfer_dispatched | `TRANSFER_DISPATCHED` | `transfersDispatched` |
| transfer_received | `TRANSFER_RECEIVED` | `transfersReceived`, `movementsViaQueue` (TRANSFER_IN) |
| price_set | `MOVEMENT_PRICE_SET` | no |
| report_exported | `REPORT_EXPORTED`, `ITEM_CARD_EXPORTED` | `reportsExported` |
| import_completed | `IMPORT_COMMITTED` | `importsCommitted` |
| plan_upgraded | `SUBSCRIPTION_PLAN_CHANGED` (+ `EXTRA_SEATS_PURCHASED`, `EXTRA_PROJECTS_PURCHASED`) | no; seen as the snapshot's plan and seats |
| subscription_cancelled | `SUBSCRIPTION_CANCELLED` (+ `SUBSCRIPTION_CANCEL_UNDONE`) | `cancellations`, `cancelReason` |

The rollup also keeps `transfersDispatched`, `transfersReceived`, `importsCommitted` and `reportsExported` per week. The page does not show them yet; they are in the table for the next question.

## Naming

- **Event names** follow `OBJECT_ACTION` in upper snake case, object first, past tense: `MOVEMENT_CREATED`, `TRANSFER_RECEIVED`, `SUBSCRIPTION_CANCELLED`.
  - The codes are the `action: '…'` values the API writes. Each needs an en and an ar label in the web's `settings.json` `audit.actions` and in `apps/api/src/reports/report-labels.ts` (`AuditActionCode`); see `docs/AGENT-HANDOVER.md` §4.
  - A new event is a new audit action with those labels, never a separate event stream.
- **Platform console actions** follow the same form (`COMPANY_VIEWED`, `PAYMENT_RECORDED`) in `PLATFORM_AUDIT_ACTIONS`.
- **Metric names** are camelCase nouns (`activeStorekeepers`, `viaQueueShare`). Shares are in [0, 1], `…Kes` is whole KES, and `…At` is an instant.

## No client events

The web app sends no analytics event, loads no analytics script and stores nothing for analytics on a device (`docs/privacy/storage-and-cookies.md`). The CSP's `connect-src` is the app and Sentry's EU ingest only.

Funnels inside a screen, time on screen, the unsent queue across devices, and app-version breakdowns are not measured (audit-22 "Defer"). A product analytics tool would reopen the consent, CSP and subprocessor questions (owner answer O1).
