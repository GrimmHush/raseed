# Runbook: plan prices (billing:set-price)

Prices live in the `plan_prices` table (D-117), one row per plan and effective date. A deploy never changes them: the
seed only creates a missing plan or a missing starting row. Use the CLI below. It connects with
`PLATFORM_DATABASE_URL` (the `raseed_platform` role: it can read and insert price rows, never update or delete).

In production, run it inside the api container, where the variables are set and the database is on the private
network (`docs/DEPLOY-RAILWAY.md` section 6 has the one-time `railway ssh` setup; a workstation cannot reach
`postgres.railway.internal`). The image carries it as `dist/scripts/set-plan-price.js`:

    railway ssh --service api -- node dist/scripts/set-plan-price.js list
    railway ssh --service api -- node dist/scripts/set-plan-price.js set --plan BASIC --from 2027-02-01 \
      --monthly-kes 11000 --annual-kes 110000 --by <your name>

Pass `--by` in production: the container's operating-system user is `node`, which names nobody. Locally or on staging,
use the `pnpm --filter @raseed/api billing:set-price ...` form below with the same arguments.

## 1. List the price list

    pnpm --filter @raseed/api billing:set-price list

One line per row: plan, `from` (the instant the row starts, UTC), the four KES prices, the four USD display prices and
`createdBy` (`migration`, `seed` or `cli:<operator>`). Nothing else is printed.

## 2. Add a price (set)

    pnpm --filter @raseed/api billing:set-price set --plan BASIC --from 2027-02-01 \
      --monthly-kes 11000 --annual-kes 110000

- `--plan` is BASIC, PROFESSIONAL or ENTERPRISE. `--from` is a calendar day; the row starts at 00:00 Africa/Nairobi
  (UTC+3) of that day.
- Prices are whole numbers: `--monthly-kes`, `--annual-kes`, `--seat-kes` (monthly price of an extra seat),
  `--project-kes` (monthly price of an extra project), and the USD display prices `--monthly-usd`, `--annual-usd`,
  `--seat-usd`, `--project-usd`. A field you leave out copies the row in effect at `--from`.
- `--by <name>` records who ran it (`createdBy` becomes `cli:<name>`); it defaults to the operating-system user.
- Each run writes one `PLAN_PRICE_SCHEDULED` row to the platform audit log (details: plan, start instant, every price).
  The price row and the audit row are two writes. If the command failed after `price row added` was printed, or `list`
  shows a row you cannot find in the platform audit log, the row exists without its audit entry: do not add it again
  (the CLI refuses a second row on that date). Record who added it and why in the incident notes, and check the row
  with `list` before its date; cancel it with section 3 if it was not meant.
- An error that is not a refusal (the database unreachable, a bug) prints its error class and stack, never its
  message, which could quote a connection string. Nothing was written if no `price row added` line was printed.

### The 30-day rule

An increase (any of the four KES prices above the row in effect at `--from`) must be dated at least 30 calendar days
ahead of today in Nairobi; a decrease may start today and applies at once. The CLI refuses a date before today, a row
that changes no price, an annual KES price that is not 10 x the monthly price (override with `--allow-non-10x`), and a
second row for the same plan and date.

The CLI checks only the date. The notice itself is enforced when prices are read: an existing company pays a rise from
`max(from, the day its price-change email was sent + 30 days)`, and never before that email has been sent, so a failed
email run slides the date and never shortens the notice (D-117, A4). A company created on or after the row's date signs
up at the new price; one that signed up between your command and that date saw the old price, so it gets the email and
its own 30 days too (FR-I1). The platform role cannot see notices, so the CLI cannot judge them.

### One pending row per plan

The CLI refuses ANY new row for a plan while a future-dated row for that plan exists (even a decrease). Wait until it
takes effect, or cancel it as below and add the right row.

## 3. Cancel or correct a scheduled row (owner SQL)

The CLI cannot update or delete (append-only by grant). Cancelling a row that has not taken effect is owner SQL, on
the owner connection (`MIGRATION_DATABASE_URL`), after reading the row back with `list`:

    SELECT id, "planId", "effectiveFrom", "createdBy" FROM plan_prices
     WHERE "planId" = 'BASIC' AND "effectiveFrom" > now();

    DELETE FROM plan_prices WHERE id = '<the id from the select>' AND "effectiveFrom" > now();

Deleting a row sets `planPriceId` to NULL on its notice rows (ON DELETE SET NULL), so a price-change email already
sent for it stays in the log but no longer starts a notice window. Tell the affected customers by hand if the email
already went out. Do not delete a row that has taken effect: invoices and prorations were priced from it. To change a
price that is already in effect, add a new row (a decrease, or an increase with 30 days' notice).
