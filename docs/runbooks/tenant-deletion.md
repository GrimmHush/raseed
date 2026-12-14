# Runbook: delete a tenant (tenant:delete)

Owner: the platform operator, **with the owner's go for every `--execute`**. Deletion is irreversible: the company and
every row that belongs to it go in one transaction, and the only copies left are the encrypted backups, which age out.

> **NO PRODUCTION `--execute` until counsel answers** whether Raseed must keep its own billing records (invoices and
> payments) after a company is deleted (M16-c, audit-15 owner question 4). Until then, run `list`, the dry run and
> `billing-export` only. If counsel says the records must stay in the database, a later change takes `invoices` and
> `payments` out of the cascade first.

## When a company may be deleted (owner ruling O1)

Deletion is never automatic. `tenant:delete` refuses a company that does not meet one of these rules at the moment it
runs:

| Rule (as the CLI prints it) | Eligible from |
|---|---|
| `cancelled` | 12 months after `cancelledAt` |
| `formerly-paying-read-only` | 90 days + 12 months after the read-only start: the end of the last paid period plus the 5 grace days |
| `never-paid-trial` | 6 months after the trial ended (`trialEndsAt`) |

"Read-only start" is worked out, not stored (M16-f): the status logic the API uses (`resolveSubscription`) must say
READ_ONLY now; "never paid" means the subscription has no paid period end. A company that paid, lapsed and paid again
is measured from its latest lapse only. Months are calendar months in UTC (31 March + 6 months = 30 September). It
also refuses:
- a company in `JOBS_SKIP_COMPANY_IDS` (the synthetic monitoring tenant): `list` marks it `skip: monitoring tenant`;
- a company that has not used its one export, unless you pass `--export-offered` (you offered it, step 2);
- any `--execute` without `--billing-saved` (you ran `billing-export` and kept the file, step 3).

No signup-email tombstone is kept (M16-d): once deleted, the same mailbox can start a new trial.

## How to run it

In production every command runs inside the api container, where the variables are set and the database is on the
private network (`docs/DEPLOY-RAILWAY.md` section 6 has the one-time `railway ssh` setup). The container's disk is
lost at the next deploy, so the CLI writes no file: everything comes back on your terminal.

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js --help
```

Locally or on staging: `pnpm --filter @raseed/api tenant:delete --help`.

`list` reads through the platform role. Every other command connects as the schema owner (`MIGRATION_DATABASE_URL`,
the role migrations run as) with the company's id set for the transaction, so it sees only that company. A refusal
exits 1 and changes nothing. An error that is not a refusal prints its class and stack, never a message that could
quote a connection string; nothing was changed unless a `REGISTER` line was printed.

## 1. Verify the request, or find who is due

- **A request to delete.** Only the company's signup owner (the MANAGEMENT user who signed up, writing from the signup
  email address) may ask. Check the address against the company in the platform console, and keep the request
  (date, sender, wording) with the register.
- **Retention.** Once a month, list the companies whose window has passed:

  ```bash
  railway ssh --service api -- node dist/scripts/tenant-delete.js list
  ```

  One line per eligible company: `id`, `name`, `rule`, `since`, `export` (`used` or `not used`) and `note`. A company
  whose window has not passed is not listed. Ask the owner before deleting any of them.

## 2. Offer the export

If `export` says `not used`, offer the company its one data export first (the platform console serves it, D-053) and
give it reasonable time to answer. Record the date of the offer. Pass `--export-offered` only after you have offered
it. A company that already used its export needs no flag.

## 3. Save the billing records

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js billing-export <companyId> > billing-<companyId>.json
```

Standard output is JSON only: `format`, `exportedAt`, `company` (id, name, country, currency, createdAt), `invoices`
and `payments` (every column). Check the file parses and has the rows you expect (for example
`node -e "const j=require('./billing-<companyId>.json'); console.log(j.invoices.length, j.payments.length)"`). Keep it
where Raseed keeps its own accounting records, not in the repository and not in `out/` on a shared machine.

## 4. Dry run

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js <companyId>
```

It prints the verdict (`ELIGIBLE: <rule> since <date>`, `NOT ELIGIBLE: <reason>`, or `REFUSED: skip: monitoring
tenant`), whether the export was used, and the number of rows in every tenant table, in a read-only transaction.
Nothing is changed. Read the counts: they are what step 5 deletes.

## 5. Execute (owner's go; not in production until counsel answers)

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js <companyId> --execute --billing-saved [--export-offered]
```

In one transaction it locks the company, checks the rules again, deletes the company (every tenant table follows by
`ON DELETE CASCADE`), checks no row of it is left in any tenant table, and writes a `COMPANY_DELETED` row to the platform
audit log (`details`: the rule, the dates, the flags, the row counts and the database role; no name). Then it prints the counts and one
line:

```
REGISTER	<deletedAt>	<companyId>	<rule>	since=<date>	audit=<audit row id>
```

## 6. Record it in the deletion register

The register is a document the owner keeps outside the database (with the password manager's other records), one line
per deletion: the `REGISTER` line, who asked and when (step 1), when the export was offered (step 2), and where the
billing file is (step 3). It must outlive the database: a restore from a backup taken before the deletion brings the
company back, together with the platform audit log, and the register is how it is deleted again
(`docs/runbooks/restore.md`, "The rules, always").

**Re-applying after a restore.** For every register line whose `deletedAt` is after the backup's time, run step 4
(the dry run) and step 5 again for that id, with `--billing-saved` (the file from step 3 still stands) and
`--export-offered` if the line needed it. If the CLI refuses a line, stop and ask the owner; do not delete by hand.

## What remains after a deletion

Left on purpose:
- `platform_audit_logs` rows that name the company id (append-only, no foreign key, D-087): admin ids, IPs and
  `details` without tenant personal data;
- `payment_events` (provider, event id, reference, outcome; no company column);
- `plans` and `plan_prices` (the global price list).

Ages out by itself:
- **Backups:** `daily/` objects after at most 35 days, `monthly/` after at most 400 days (the bucket's lifecycle,
  D-082). Until then the encrypted dumps hold the company, which is why the register exists.
- **Railway logs and Sentry events:** by plan (ids and user-agents, no stock data).
- **Resend and Paystack:** by their own policies. Ask them to delete the company's addresses or customer records only
  if the request asks for it.
- **Tenants' phones:** the offline copy is cleared at the next sign-out or reinstall.
