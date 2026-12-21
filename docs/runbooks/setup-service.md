# Runbook: the setup service for a new customer

Owner: the owner, by hand. Written in M26 (checklist 21 "Setup service (with or without migration) process documented
end to end", D-197). The setup service is what Raseed offers a new customer: their items and opening balances loaded,
their users and projects set up, and a walkthrough. The tooling is `apps/api/scripts/pilot/*` and the import centre; this
runbook is the order to use them in, from first message to sign-off.

**The rules, always:**
- Every command that touches production is **the owner's to run.** An agent never points a command at a non-local
  database (`docs/AGENT-HANDOVER.md` section 4); the rehearsal in section 3 is the only place an agent may run the
  scripts, on a local database.
- **The customer's files never enter git.** They stay in `out/pilot-original/` on the owner's workstation (git-ignored,
  D-163), with the customer-confirmed mapping files in `out/pilot-original/mappings/`. Never paste a workbook, a row of
  one or a customer name into an issue, a commit or a chat (`docs/runbooks/ops-review.md`, the public-repository rule).
- **The price (owner answer, 2026-12-22, D-198):** KES 20,000, or the US dollar equivalent. The dollar figure is KES
  20,000 at the day's rate on the invoice date, rounded up to the whole dollar (plan ruling 1).
- **What the price includes (plan ruling 1, the owner to confirm):** two walkthrough sessions of about three hours in
  all; one import from one workbook layout (sections 2 to 4); two rounds of corrections after the customer's first
  check; all within 30 days of payment. More than that is quoted separately. Until the owner confirms, say "about" to
  the customer and offer no fixed number of hours beyond these.

## What the tooling can do today

- `pilot:migrate` reads the **pilot customer's workbook layout** (`HANDOVER.md` section 14: a master items directory, a
  transactions log per project, a register of transfers between sites) and writes import-ready templates and a data
  quality report. It is not a general converter. A customer whose files are laid out differently has two routes:
  extend the converter for their layout (a milestone's work, not part of a setup), or bring the data in through the
  import centre's own templates (section 9).
- The import centre takes five kinds: items, opening balances, historical movements, assets and plan lines, at most 5,000
  rows and 5 MB per file, checked row by row and saved only on confirm
  (`apps/web/src/help/content/en/imports.md`; the in-app guide is `/imports/guide`).
- A manager creates each user (D-011). Since M27 (D-198) a user created with an email is emailed a link to set their
  own password (single use, 72 hours); the temporary password is still shown, behind a button, for a user the email
  does not reach. A user with only a phone gets the temporary password alone, as before.

## 1. Intake

Ask the customer for, and write down (outside git), in this order:

1. **The company:** legal name, the owner's name, email and phone, the currency, the time zone and the language.
2. **The projects** (sites and warehouses) and who is the home project of each person.
3. **The people:** name, email or phone, role (management, stores manager, storekeeper, accountant; read
   `apps/web/src/help/content/en/roles.md`) and home project. Count the seats against the plan (3 per project included).
4. **Their files:** the item list, the stock on hand per project on a stated date, and any movement history they want.
   Ask for the originals as they keep them, not a re-typed copy, and for the date the stock was last counted.
5. **Who confirms:** one named person at the customer who can say a figure is right (the sign-off, section 7).
6. **Which plan** they expect to start on, and whether the first period is a trial or already paid (section 5).

Put the files in `out/pilot-original/` and any confirmed mapping files in `out/pilot-original/mappings/`. Keep a copy
the customer can ask for back; the owner deletes it when the setup is signed off and the retention window allows.

## 2. Convert

From the repository root, on the owner's workstation:

```bash
pnpm --filter @raseed/api pilot:migrate [--source out/pilot-original] [--mappings out/pilot-original/mappings] [--out out/pilot] [--as-of <ISO instant>]
```

The defaults are those in brackets. It reads the workbooks and writes only under `out/pilot/`: `items.xlsx`, one
`movements-<project>.xlsx` per project, `data-quality-report.xlsx` (the issues workbook), `summary.json`, and two proposal
files the customer must confirm, `element-mapping.proposed.xlsx` and `transfer-mapping.proposed.xlsx`
(`apps/api/scripts/pilot/index.ts`).

1. Open `data-quality-report.xlsx`. The migration reports what it changed and what it refused; it does not fix anything
   silently. Read every refusal.
2. Send the customer the report and the two proposals. They answer by confirming the mappings and correcting dates; their
   answers go back into `out/pilot-original/mappings/` and `pilot:migrate` is run again.
3. Repeat until the only items left are ones the customer has said to leave out. Keep each round's report (outside git).

## 3. Rehearse on a local database

Never load the customer's data anywhere first but a database you can throw away. Start a local API and database as the
`README.md` describes, then:

```bash
export PILOT_OWNER_EMAIL=… PILOT_OWNER_PASSWORD=… PILOT_SM_EMAIL=…
pnpm --filter @raseed/api pilot:load --company "<company name>" [--url http://localhost:3000] [--out out/pilot]
pnpm --filter @raseed/api pilot:reconcile --company <companyId printed by pilot:load>
```

`pilot:load` signs the company up, creates its projects and a stores manager, and commits every template listed in
`summary.json` through the import centre; a template that fails validation stops it and saves its issue report as
`<out>/<file>.issues.xlsx`. `pilot:reconcile` is read-only: it compares, per item code, the quantity and value the app
holds with the totals from the original workbooks, and refuses a database that is not a local `raseed_dev` or
`raseed_test` (`apps/api/scripts/pilot/reconcile.ts`).

**The pass criterion is "0 differences":** it prints `RECONCILED: no differences` and exits 0. Any `difference <code>`
line is a fault to understand (a mapping, a date, a price) before going on. A rehearsal that stopped part-way leaves its
company behind; load again with a new owner email and company name (`pilot:load --help`), and throw the database away
when done.

## 4. Load into production

The owner runs this, on the workstation that holds the originals, never an agent. Use
`docs/DEPLOY-RAILWAY.md` section 8, which is the authority for the production load, with these points:

1. Take a fresh backup first (`docs/OPERATIONS.md` section 2) and record the companies count.
2. Run `pilot:load` with `--url https://raseedstock.com/api`. Leave `PILOT_PLATFORM_ENROL` unset, and load without the
   `PILOT_PLATFORM_*` variables: record the payments in the platform console afterwards (`docs/runbooks/platform-mfa.md`).
3. The owner of the new company gets the same verification email as any customer, and after they verify it, the welcome
   email (`welcomeEmail`, sent once, to the signup owner only). Tell them to expect both.
4. A failed load leaves its company and owner, and there is no delete route: fix the cause and rerun with a new owner
   email and company name (`docs/DEPLOY-RAILWAY.md` section 8). `tenant:delete` (`docs/runbooks/tenant-deletion.md`) is
   for removing the stray one later.
5. `pilot:reconcile` refuses production by design. The production check is the sign-off in section 7, against the
   figures the rehearsal reconciled.

## 5. Plan and billing

A new company starts in a trial. Decide with the customer, before the load, how it continues:

- **Stay on the trial** and let them subscribe themselves from Billing (`apps/web/src/help/content/en/billing.md`).
- **A plan set by hand, or more trial time,** with the owner's go: `billing:override`
  (`docs/runbooks/subscription-override.md`): a dry run first, then `--execute`, with a reason of 10 to 300 characters
  and no personal details. It records no payment. That runbook's owner is the platform operator, with the owner's go for
  every override: do not run one for a customer without it.
- **A payment taken outside the app** (bank transfer): record it in the platform console on the company's page
  (`POST /platform/companies/:id/payments`); never as an override.

Check the plan's project and seat limits against the intake before the load: the override refuses a plan the company's
usage does not fit.

## 6. Users and hand-over

1. Management (the new owner) signs in and checks the company settings: currency, time zone, back-dating limit.
2. The owner or the customer's management adds each person on the Users screen. Every user gets a temporary password,
   shown to the manager who creates them, and must change it at first sign-in. Pass each password to its person by a different channel from the
   one that carries their username; never write one into a file that is kept. `pilot:load` writes the stores manager's
   temporary password to `<out>/stores-manager-credentials.txt` (mode 0600): hand it over, then delete the file.
3. Send each person the help centre articles for their role (public, no sign-in): `https://raseedstock.com/help`.
   - Everyone: `/help/getting-started`, `/help/offline`, `/help/faq`.
   - Management: also `/help/roles`, `/help/billing`.
   - Stores manager: also `/help/movements`, `/help/transfers`, `/help/imports`, `/help/valuation`.
   - Storekeeper: also `/help/movements`, `/help/transfers`.
   - Accountant: also `/help/valuation`.
4. The walkthrough, with the customer's own data on the screen: the dashboard's "Get started" list (it ticks itself),
   one receipt, one issue, one transfer, an item card, one report, and what the phone does offline. The owner's time
   allowance for it is the open decision above.

## 7. Sign-off

A checklist the customer's confirming person (section 1.5) ticks with the owner, on the production company. Write the
date and who confirmed against each line, outside git:

- [ ] **Stock on hand per project** equals the count they gave at intake, for the projects and items they choose to
      check (at least the five items with the most movement), and equals the rehearsal's reconciled figures.
- [ ] **One item card** read together: the opening balance, the movements after it, the running quantity and the value.
- [ ] **One report** the customer chose is opened and its figures match what they expect (`docs/reports.md`).
- [ ] Every person can sign in, has changed the temporary password, and has the right role and home project.
- [ ] The plan, the period and the next payment date are what was agreed.
- [ ] A phone with no signal records one movement and it syncs afterwards.

An item that fails is corrected before sign-off. A wrong import can be undone by a stores manager within 7 days of its
confirmation, with a reason (`imports.md`, "Undoing an import"); after that, correct with a new file or by hand.

## 8. The first month

- **A named contact:** one person, with a phone or WhatsApp number the customer has. Put it in the intake notes.
- **A weekly check-in** for four weeks, short: any stuck sync or rejection (`docs/runbooks/stuck-sync.md`), any question
  the help articles did not answer (it is a candidate for `faq.md`), anything that confused a user. The platform
  console's Metrics page is aggregate over every company (`docs/analytics-events.md`: counts, never a company), so with
  one new company in a week it equals that company's figures: read its sync issue rate and movements there.
- At the end of the month, ask for the customer's own view of what to change, and log the setup and its sign-off date in
  `docs/operations-log.md`.

## 9. Without migration

A customer with nothing to load, or whose files do not fit the converter, skips sections 2 to 4:

1. Do sections 1, 5, 6 and 7 as written (the sign-off checks the first entries instead of an opening stock).
2. The customer signs up themselves (the signup form asks, optionally, how they heard of Raseed). They follow the
   dashboard's **Get started** list, which is the same five steps as `/help/getting-started`: company settings, first
   project, team, items, first receipt.
3. For their item list and opening stock, they use the import centre: download the template for each kind, fill it,
   upload, read the preview, fix errors with the downloaded issue report, confirm. Order: items, then opening balances,
   then historical movements and plan lines (`imports.md`). The owner can do the first file with them on the walkthrough.
4. Each file is at most 5,000 rows and 5 MB: split a larger one by project or by item range.
