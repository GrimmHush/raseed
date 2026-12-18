# Runbook: subscription override (billing:override)

Owner: the platform operator, with the owner's go for every override. The rules are HANDOVER item 15, checklist 24
("plan override, extend trial"), the plan rulings M19-e and M19-f, and amendment A3 (D-180).

`billing:override` changes one company's subscription by hand: it extends a trial, sets the plan, or sets the end of
the paid period. It is not a payment. It records no invoice, no payment and no renewal.

```
pnpm --filter @raseed/api billing:override --company <uuid> \
    (--trial-ends <ISO instant> | --trial-days N | [--plan BASIC|PROFESSIONAL|ENTERPRISE] [--period-ends <ISO instant> [--allow-shorten]]) \
    --reason "<why, 10 to 300 characters, no personal details>"                                   dry run
pnpm --filter @raseed/api billing:override ... --execute [--by <your name>]                       apply it
# in the production image:
node dist/scripts/billing-override.js ...
```

An instant is UTC with a `Z`, e.g. `2027-01-31T21:00:00Z`, which is midnight at the start of 1 February in Nairobi.
The dry run prints each changed instant with the company's local time beside it: check the local day before
`--execute`.

## When to use it

- **Extend a trial** for a company that has never paid: a pilot that needs more time, or a trial lost to an outage.
  `--trial-days N` (1 to 30) adds to the later of now and the current trial end; `--trial-ends` sets the end. At most
  90 days ahead. This also reopens a trial that has already lapsed (read-only).
- **Set the plan** (`--plan`) when the owner has agreed a plan by hand. The company's usage must fit the plan (projects
  and seats); otherwise the command refuses and prints what does not fit. Purchased extra projects are kept.
- **Set the period end** (`--period-ends`) for a paying company: goodwill time after an outage, or a correction. At most
  400 days ahead. An earlier end than the current one is refused unless `--allow-shorten` is given. A scheduled cancel
  moves with it: the company still leaves at the end of its time. Never at or before the start of a prepaid period
  still ahead (`PERIOD_BEFORE_START`): refund that period with `billing:refund` instead.
- **Leaving read-only.** A trial or period change that brings a READ_ONLY company back resets its export flags, as a
  paid renewal does: its next lapse gets its own one export.

Not for:
- **A cancelled company** (or one whose scheduled cancel has taken effect): it is refused. Reactivation is a payment,
  recorded on the platform console's company page (`POST /platform/companies/:id/payments`).
- **A paid extension.** If the customer pays for the extra time, record the payment instead. An override is free time.

## What it does and does not do

- **No payment, no refund of granted time.** No invoice, payment or SUBSCRIPTION_RENEWED row is written. `billing:refund`
  counts a period only to what was paid, so granted time is never offered back.
- **The trial-to-paid metric is unchanged.** A trial extension is not a conversion.
- **The next renewal starts at the new period end** and is priced as any renewal.
- **Open invoices** are voided (reason `OVERRIDDEN`) when the plan or the period end changes, as a cancel voids them,
  so a quote on the old terms cannot be paid. A trial extension voids nothing.
- **Both logs.** The company's own audit gets a `SUBSCRIPTION_OVERRIDDEN` row with the columns before and after and the
  ops (its managers can read it: it has no reason and no operator name). The platform audit gets a
  `SUBSCRIPTION_OVERRIDDEN` row with your `--by` (default: your OS user), the reason, the ops and the voided-invoice
  count.
- **The reason is permanent.** The platform audit is append-only. Write what was agreed and why ("pilot extended two
  weeks, owner call of 3 March"), never a person's name, email or phone.

## Steps

1. Get the owner's go, with the company id, the change and the reason. Before any re-run, read the company's audit
   for a `SUBSCRIPTION_OVERRIDDEN` row (platform console, or the tenant audit): `--trial-days` adds again on every run,
   so a run whose output you lost may already have applied.
2. Run the dry run. Read the plan: the status now and after, each changed column with its local time, and whether open
   invoices will be voided. A refusal prints `refusing: <CODE>: ...` and changes nothing.
3. Run the same command with `--execute --by <your name>`. It prints what it recorded.
4. **If it ends with `committed; platform audit row not written`** (exit 1): the change and the company's own audit row
   are in the database. Do NOT run the command again. The error ends with `The platform row's details: {...}`, the JSON
   to insert. Send the owner the output; the owner records the platform row with a production query (the owner runs
   it, as the owner role). **Before pasting the JSON, double every `'` in it (`'` becomes `''`)**: the reason is
   free text, and a reason like "owner's call" otherwise ends the SQL string early and the statement fails.

   ```sql
   INSERT INTO platform_audit_logs (id, platform_admin_id, action, company_id, details)
   VALUES (gen_random_uuid(), NULL, 'SUBSCRIPTION_OVERRIDDEN', '<company uuid>',
           '<the printed details JSON>'::jsonb || '{"recordedLate": true}');
   ```
5. Tell the customer (below).

## Refusals

| Code | Meaning |
|---|---|
| `NO_SUBSCRIPTION` | The company has no subscription row (a data fault). |
| `CANCELLED` | Cancelled, or a scheduled cancel has taken effect. Reactivation is a payment. |
| `TRIAL_ON_PAID` | A trial op on a company that has paid. Use `--period-ends`. |
| `PERIOD_ON_TRIAL` | A period op on a company that never paid. Use `--trial-ends` or `--trial-days`. |
| `DATE_NOT_FUTURE` | The new end is not after now. |
| `DATE_TOO_FAR` | A trial more than 90 days ahead, or a period more than 400. |
| `PERIOD_SHORTENS` | The new period end is before the current one; add `--allow-shorten` if meant. |
| `PERIOD_BEFORE_START` | The new end is at or before the start of the last paid period on record (a prepaid period). |
| `PLAN_UNCHANGED` | The company is already on that plan. |
| `PLAN_DOES_NOT_FIT` | Usage exceeds the plan; the details list the projects and seats. Archive first, or choose another plan. |
| `REASON_INVALID` | The reason is not 10 to 300 characters. |

## Telling the customer

Send a short note from the support address: what changed (the new trial end, plan or period end, in their local
date), that it is at no charge, and that billing continues as before from that date. If open invoices were voided, say
that a new one will be issued at the next renewal or when they check out again.
