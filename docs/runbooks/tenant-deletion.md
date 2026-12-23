# Runbook: delete a tenant (tenant:delete)

Owner: the platform operator, **with the owner's go for every `--execute`**. Deletion is irreversible: the company and
every row that belongs to it go in one transaction, and the only copies left are the encrypted backups, which age out.

> **Ruling M16-r (D-147, 2026-12-15): production `--execute` is allowed**, provided the billing export from step 3 is
> kept for 7 years, in two places, one of them offline. The hold set by M16-c is lifted on that condition only. Why: the
> billing rows are the only records the owner's legal position (adopted from legal research that is not a lawyer's
> opinion, `docs/legal/legal-answers-2026-12-15.md`) requires to stay, and the export keeps them apart from app data.
> Cost if wrong: a deleted company's billing must be rebuilt from Paddle's records (card payments) and the bank statement (manual ones). A customer's request for earlier
> deletion never removes billing records. Do not pass `--billing-saved` until the file is stored in both places.

## When a company may be deleted (owner ruling O1)

Deletion is never automatic. `tenant:delete` refuses a company that does not meet one of these rules at the moment it
runs:

| Rule (as the CLI prints it) | Eligible from |
|---|---|
| `cancelled` | 12 months after the later of `cancelledAt` and the end of the period it paid for (since M17 an ACTIVE company's cancel runs to the end of its paid period, `cancelsAt`, so that end is the later date; a trial, grace or read-only cancel takes effect at once, D-148) |
| `formerly-paying-read-only` | 90 days + 12 months after the read-only start: the end of the last paid period plus the 5 grace days |
| `never-paid-trial` | 6 months after the trial ended (`trialEndsAt`) |

"Read-only start" is worked out, not stored (M16-f): the status logic the API uses (`resolveSubscription`) must say
READ_ONLY now; "never paid" means the subscription has no paid period end. A company that paid, lapsed and paid again
is measured from its latest lapse only. Months are calendar months in UTC (31 March + 6 months = 30 September). It
also refuses:
- a company in `JOBS_SKIP_COMPANY_IDS` (the synthetic monitoring tenant): `list` marks it `skip: monitoring tenant`;
- a company that has not used its one export, unless you pass `--export-offered` (you offered it, step 2);
- a company that **requested** its export and has not been served it (`export: requested, not served`), even with
  `--export-offered`: serve the export first (step 2);
- any `--execute` without `--billing-saved` (you ran `billing-export` and kept the file, step 3).

No signup-email tombstone is kept (M16-d): once deleted, the same mailbox can start a new trial.

Paying again reactivates a company at any time before it is deleted (D-150, audit 11a): any MANAGEMENT user checks out
from READ_ONLY or CANCELLED on the Billing page, at the prices in effect when the new period starts (D-050, D-117).
The company is ACTIVE again with all its data, and the clock above starts again from its next lapse. Tell a company
that asks how to come back exactly that; there is nothing for the operator to do.

## How to run it

In production every command runs inside the api container, where the variables are set and the database is on the
private network (`docs/DEPLOY-RAILWAY.md` section 6 has the one-time `railway ssh` setup). The container's disk is
lost at the next deploy, so the CLI writes no file: everything comes back on your terminal.

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js --help
```

Locally or on staging: `pnpm --filter @raseed/api tenant:delete --help`.

`list` reads through the platform role. Every other command connects as the schema owner (`MIGRATION_DATABASE_URL`,
the role migrations run as) with the company's id set for the transaction, so it sees only that company.
`billing-export` also connects with the API's runtime URLs (`DATABASE_URL`, `AUTH_DATABASE_URL`,
`PLATFORM_DATABASE_URL`, with the API's boot check), because it writes its platform audit row as the platform role
(M19, D-181): run it in the api container, where all of them are set. A refusal
exits 1 and changes nothing. An error that is not a refusal prints its class and stack, never a message that could
quote a connection string; nothing was changed unless a `REGISTER` (or `REAPPLIED`) line was printed.

## 1. Verify the request, or find who is due

- **A request to delete.** Only the company's signup owner (the MANAGEMENT user who signed up, writing from the signup
  email address) may ask. Check the address against the company in the platform console, and keep the request
  (date, sender, wording) with the register.
- **Retention.** Once a month, list the companies whose window has passed:

  ```bash
  railway ssh --service api -- node dist/scripts/tenant-delete.js list
  ```

  One line per eligible company: `id`, `name`, `rule`, `since`, `export` (`used`, `requested, not served` or
  `not used`) and `note`. A company
  whose window has not passed is not listed. Ask the owner before deleting any of them.

## 2. Offer the export

If `export` says `requested, not served`, the company asked for its export and has not had it: serve it (the platform
console, D-053) before anything else; `--execute` refuses until it is served. If it says `not used`, offer the company
its one data export first (the platform console serves it, D-053) and
give it reasonable time to answer. Record the date of the offer. Pass `--export-offered` only after you have offered
it. A company that already used its export needs no flag.

The export is available to a READ_ONLY company as well as a CANCELLED one (M17-f, D-146 item 3): a lapsed trial or a
formerly paying company need not cancel first, and the platform console can serve and reset it in either status. One
export per lapse: a payment from READ_ONLY or CANCELLED gives the next lapse a fresh one. A READ_ONLY company that
took its export and then cancels has used it; a lost download is what the platform reset is for. Neither requesting
nor serving the export moves the retention clock (`retentionVerdict` reads dates only).

Send the file, or tell the company it is ready, to the signup owner's current verified address. If the owner's address
has changed, use `tenant:correct-email` (M17-g) first, after the identity check in that runbook; the export then goes
to the address once it is verified again.

## 3. Save the billing records

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js billing-export <companyId> > billing-<companyId>.json
```

Standard output is JSON only: `format`, `exportedAt`, `company` (id, name, country, currency, createdAt), `invoices`
and `payments` (every column). Before the JSON is printed, a `BILLING_EXPORT_SERVED` row (the company id and the
counts, no name) is written to the platform trail (M19, D-181). If that write fails, nothing is printed: the file is
left empty, stderr says `nothing was exported: the audit row could not be written`, and the command exits 1. Rerun it
once the platform database is reachable. **Before you pass `--billing-saved`, check the saved file parses**, since it is not
confirmed that `railway ssh` passes standard output through untouched:

```bash
jq . billing-<companyId>.json > /dev/null && echo parses
jq '.invoices | length, (.payments | length)' billing-<companyId>.json   # the rows you expect
```

If it does not parse (a banner or a warning got into it), do not pass `--billing-saved`; run the export again, or
open an interactive `railway ssh` session and copy the output by hand, and check again. Keep it
where Raseed keeps its own accounting records, not in the repository and not in `out/` on a shared machine. Keep it
7 years (Ruling M16-r, D-147), in two places, one of them offline.

## 4. Dry run

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js <companyId>
```

It prints the verdict (`ELIGIBLE: <rule> since <date>`, `NOT ELIGIBLE: <reason>`, or `REFUSED: skip: monitoring
tenant`), the export's state, and the number of rows in every tenant table, in a read-only transaction.
Nothing is changed. Read the counts: they are what step 5 deletes.

## 5. Execute (owner's go; billing export kept 7 years in two places, Ruling M16-r)

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js <companyId> --execute --billing-saved [--export-offered]
```

In one transaction it locks the company, checks the rules again, deletes the company (every tenant table follows by
`ON DELETE CASCADE`), checks no row of it is left in any tenant table, and writes a `COMPANY_DELETED` row to the platform
audit log (`details`: the rule, the dates, the flags, the row counts and the database role; no name). Then it prints the
counts, one register line and the command that re-applies it after a restore:

```
REGISTER	<deletedAt>	<companyId>	<rule>	since=<date>	export=used|offered	flags=--billing-saved[,--export-offered]	audit=<audit row id>
After a restore, re-apply it with: node dist/scripts/tenant-delete.js <companyId> --execute --reapply-register <deletedAt>
```

## 6. Record it in the deletion register

The register is a document the owner keeps outside the database (the owner has no password manager, `docs/AGENT-HANDOVER.md` section 1: keep it with the other recovery records, printed or in a file outside the database and outside the repository, **[owner]** to say where), one line
per deletion: the `REGISTER` line and the re-apply command, who asked and when (step 1), when the export was offered (step 2), and where the
billing file is (step 3). **A deletion that answers a request** (step 1, a data-protection erasure of the whole
company) is also a row in the request log of `docs/runbooks/privacy-requests.md` ("Request log": kind `erasure`, the
company id, "Command run" = `tenant:delete, see the deletion register <deletedAt>`, and the date the requester was
answered), so the request's deadline and answer are tracked where every other request is. A restore re-applies the
deletion from the register, never from the request log. It must outlive the database: a restore from a backup taken before the deletion brings the
company back, together with the platform audit log, and the register is how it is deleted again
(`docs/runbooks/restore.md`, "The rules, always").

**Re-applying after a restore.** Right after the API is redeployed on the restored database, with the `web` service
still down so no user can sign in (`docs/runbooks/restore.md`, "The rules, always"), for every register line whose
`deletedAt` is after the backup's time, run its re-apply command. Skip a line marked "restored on <date>, do not
re-apply": that company was brought back on purpose (restore.md C4).

```bash
railway ssh --service api -- node dist/scripts/tenant-delete.js <companyId> --execute --reapply-register <deletedAt>
```

A re-apply is never refused for the retention window, the export or the billing file: they held when the company was
first deleted, and the restored row may be older than any of them. It still refuses a company in
`JOBS_SKIP_COMPANY_IDS` and a date in the future, and it is still one owner-role delete with the company's id set. It
prints `REAPPLIED <now> <companyId> original=<deletedAt> audit=<id>` and writes a `COMPANY_DELETED` row with
`reapplied: true` and the original date; note the `REAPPLIED` line beside the original in the register. If the
company is not in the restored database (the backup predates it, or the line was already re-applied) it prints
`nothing to re-apply` and changes nothing. If it refuses for any other reason, stop and ask the owner; do not delete
by hand.

## What remains after a deletion

Left on purpose:
- `platform_audit_logs` rows that name the company id (append-only, no foreign key, D-087): admin ids, IPs and
  `details` without tenant personal data;
- (before deletion) a card subscription at Paddle: `tenant:delete` refuses until it has ended; cancel it in Paddle's dashboard first;
- `payment_events` (provider, event id, reference, outcome; no company column);
- `plans` and `plan_prices` (the global price list).

Ages out by itself:
- **Backups:** `daily/` objects after at most 35 days, `monthly/` after at most 400 days (the bucket's lifecycle,
  D-082). Until then the encrypted dumps hold the company, which is why the register exists.
- **Railway logs and Sentry events:** by plan (ids and user-agents, no stock data).
- **Resend and Paddle:** by their own policies. Ask them to delete the company's addresses or customer records only
  if the request asks for it.
- **Tenants' phones:** the offline copy is cleared at the next sign-out or reinstall.
