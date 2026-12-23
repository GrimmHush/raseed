# Runbook: refunds (billing:refund)

Owner: the platform operator, with the owner's go for every refund. The rules are the owner's answers M17b O1 and
M17c P5, P9 and T8, and the controller ruling C8 (`.superpowers/sdd/2026-12-16-m17c-continued-use-and-refunds/`).

**A payment through Paddle (D-203) is not recorded with this command.** Refund it in Paddle's dashboard (Transactions, the
payment, Refund). It then appears by itself on the company's page in the console and on the customer's Billing page.
Paddle may take time to approve it. Access is not cut: if it should end, also cancel the subscription in Paddle, or use
`docs/runbooks/subscription-override.md` to end it before the paid time is up. The rest of this page is about Paystack and
bank payments.

The app pays nothing back. A refund is made **by hand**: in the Paystack dashboard for a Paystack payment, or by the
channel the payment came in on otherwise. The app records it with the CLI `billing:refund`: one refund of one payment,
a `payment_refunds` row, and what it does to access.

```
pnpm --filter @raseed/api billing:refund --company <uuid> [--payment <uuid>] --reason <reason> \
    [--amount-kes <n> --note <why>] [--override-note <why>] [--end-access now|month-end|period-end|none]         dry run
pnpm --filter @raseed/api billing:refund ... --end-access now|month-end|period-end|none --execute --expect-kes <n> \
    [--paystack-ref <ref>] [--by <your name>]                                                                   record it
# in the production image:
node dist/scripts/billing-refund.js ...
```

`<reason>` is one of:
- `TERMS_CHANGE`: an annual customer who cancelled before a material terms change took effect (T8);
- `FORGOT_TO_CANCEL`: forgot to cancel before a renewal;
- `WRONG_PLAN`: chose the wrong plan;
- `NOT_AS_PROMISED`: the app did not work as promised.

Always record the real reason.

## The rule

- **Granted time is not refunded** (D-180). Time added by `billing:override --period-ends` is not paid time: the command
  counts a period's unused months only to its paid end, so a grant never raises the amount offered.

- A cancel always runs to the end of the paid period. Unused time is not refunded, except for a dispute (forgot to
  cancel, wrong plan, not as promised) or an annual customer who does not accept a material terms change.
- **Every refund is tied to one payment** (P9). The command reads the payment's amount and every refund already
  recorded against it, and offers only what is left. The database refuses any refund that would take the total past
  the payment.
- **A payment with an earlier refund stops the command** (P5), whatever the reason. It goes on only with
  `--override-note <why>`, saved with the refund, and still within what is left. One dispute gets one refund.
- **The payment.** `--payment <id>` (the platform console's company page lists them), or by default the company's
  latest **applied** subscription payment. A payment that did not apply (the app wrote `PAYMENT_UNAPPLIED` for it: a
  second checkout of an invoice already paid, a short payment) bought no period. The dry run labels it
  `unapplied (<reason>)`; it is never the default, has no default amount, and is refunded only by naming it with
  `--payment`, `--amount-kes` and `--note`. Refunding it never touches the paid time.
- **The default amount**, from the period that payment paid for:
  - `TERMS_CHANGE`: the unused whole months. Months count from the period's start in calendar months, and a month is
    used once it has started: an annual plan used for 1.5 months gets 10 months back. A period not yet started is
    refunded in full. Refused when:
    - no material terms version is published;
    - the period in progress, or the period the payment paid for, is monthly (a monthly plan just ends at the end of
      the paid month);
    - the customer's cancel was made at or after the version's effective date. The cancel is the one scheduled in
      Billing. If none is scheduled, `--end-access month-end` or `now` records it now, which counts only while the
      effective date is still ahead.
  - `FORGOT_TO_CANCEL` and `WRONG_PLAN`: a renewal paid early for a period not yet started is refunded in full. The
    period in progress has no default while such a renewal follows it (refund the renewal's payment instead);
    otherwise its unused whole months.
  - `NOT_AS_PROMISED`, an add-on payment (upgrade, seat, project), or a period that has ended: no default.
- **Earlier refunds come off the default, whatever their reason.** With `--override-note`, the default is what the
  rule gives less everything already refunded against the payment, goodwill refunds included. To pay both a goodwill
  refund and the unused months, give the second amount yourself (`--amount-kes`, `--note`).
- **A custom amount**: `--amount-kes <n> --note <why>`. It replaces the default, is capped at what is left, and the
  note is saved with the refund. The owner decides it for `WRONG_PLAN` and `NOT_AS_PROMISED`.
- **Add-ons are not included.** The dry run lists the upgrade, extra-seat and extra-project payments made within the
  payment's period under "Not included". Refund each, if the owner agrees, with its own `--payment`.
- **Access is a separate choice** (`--end-access`, required with `--execute`):
  - `month-end`: access ends at the end of the last started month of the period in progress, the point the unused
    months are counted from (an annual plan used for 1.5 months: access ends when month 2 ends). The company is then
    cancelled (read-only, its data kept, one export available).
  - `now`: access ends now, the same way; the rest of the month in progress is lost to the customer.
  - `period-end`: a cancel is scheduled at the end of the paid time, as Cancel in Billing does, unless one is
    scheduled already.
  - `none`: nothing changes (a goodwill refund while the customer keeps using the system).
  - **A refund of unused months must end them.** For `TERMS_CHANGE`, and for the default unused-months amount of the
    period in progress (`FORGOT_TO_CANCEL` or `WRONG_PLAN` with nothing prepaid), only `month-end` or `now` is
    accepted; `period-end` and `none` are refused. To refund and let the customer keep access, record a custom
    goodwill amount under another reason. The guarantee covers the default amount only: a smaller custom amount, under
    any reason, is a goodwill refund and takes any mode. A prepaid period refunded in full is dropped (below); on that
    run `TERMS_CHANGE` takes `period-end` (which records the cancel) or `none` (when a cancel is scheduled already),
    and refuses `now` and `month-end` while a year is in progress.
  - In every mode, a prepaid period not yet started whose refunds now reach its price (the payment, or the invoice
    when the payment was larger) stops counting as paid: the paid time is pulled back to its start. If another prepaid period follows it, refund that later one first.
  - When access changes, any open invoice is voided (`INVOICE_VOIDED`, reason `REFUNDED`).
  - A manager can undo a scheduled cancel in the app, **except** one a `now` or `month-end` refund ended access with
    (owner answer O4, M18, D-166; this replaces D-162 N6's 5 grace days). The app refuses that undo with
    "This cancellation came with a refund that ends your access early…" (`REFUND_ENDED_ACCESS`). The customer can
    subscribe again: a renewal checkout stays open, and the new period starts at the cut, so the refunded months are
    paid for again. A cancel made after that renewal can be undone as usual. A `period-end` or `none` refund does not
    block the undo.
  - **Run `billing:refund` on a machine with a synced clock** (NTP on, M18, D-166). The refund row's time is the
    machine's clock, and the app compares it with the customer's cancel time: a clock running behind by more than the
    gap between the cancel and the refund would let the customer undo a cancel the refund ended.
- **A year prepaid after the year in progress: refund the prepaid year first.** `month-end` and `now` on the year in
  progress are refused while a later prepaid period is paid and not refunded in full (the message names its payment).
  The order:
  1. the prepaid year's payment (the default payment), in full, with `--end-access period-end`: it is dropped, the
     paid time ends where the year in progress ends, and a cancel is scheduled there (recorded now when the customer
     objected by email and has none in the app);
  2. the year in progress, `--payment <its id>`, with `--end-access month-end` (or `now`).
- **Two payments of one invoice that both look applied** (neither has a `PAYMENT_UNAPPLIED` row) are refused: only
  one bought the period. Look at both in the platform console and Paystack, then **escalate to the owner**. The CLI
  goes on only once the payment that did not buy the period has a `PAYMENT_UNAPPLIED` audit row (entity `Payment`,
  that payment's id, in its company, as `BillingService.applyPayment` writes one): a schema-owner insert into an
  append-only table (the audit log), done only with the owner's go. Then run the refund again.

## Steps

1. **Check the reason.** Find the company id and the payment in the platform console. Confirm who is asking: a
   MANAGEMENT user of that company, by email from their sign-in address. Decide which reason applies.
2. **Do a dry run** (no `--execute`). Check the company name. It prints the payment (method, provider and the
   reference to refund in Paystack), what is already refunded and what is left, the period and its unused months, the
   default and the amount, the terms check for `TERMS_CHANGE`, and, with `--end-access`, what happens to access. It
   writes nothing. A refusal names its reason.
3. **Refund the money.** In the Paystack dashboard, open the transaction by the printed reference and refund exactly
   the printed amount; keep the Paystack refund reference. For any other payment, refund by the same channel.
4. **Run `--execute`** with `--end-access`, `--expect-kes <the amount you refunded>`, `--paystack-ref <refund
   reference>` and `--by <your name>`. It refuses, changing nothing, unless the amount equals the one it computes now
   (a month may have started since the dry run: run the dry run again). It writes the refund row, the access change,
   and `SUBSCRIPTION_REFUND_RECORDED` in the company's audit log.
   - **The daily Paystack check.** A payment whose recorded refunds total its full amount and which Paystack lists as
     `reversed` is matched. That match does not tell a refund from a chargeback: a customer who disputes a payment you
     also refunded by hand (money out twice) looks matched. The check only sees payments made in the last 48 hours,
     so this covers a refund made within about two days of the payment. For any `reversed` transaction, look at the
     Paystack dashboard: a chargeback shows as a dispute there. A partial refund leaves the transaction a `success` at its original amount, and that is
     matched too. A `reversed` transaction without a full refund recorded (a partial refund Paystack reversed, or a
     refund not yet recorded) is still reported as `RECORDED_NOT_PAID`: record the refund, or look into it as in
     `docs/runbooks/monitoring.md`.
   - **Afterwards, check for a late payment.** A customer may complete a checkout they had open for a voided invoice.
     Look in the company's audit log for `PAYMENT_UNAPPLIED` after the refund, and refund any you find.
5. **Tell the customer.** The amount and the refund reference; that the bank may take several working days; and when
   their access ends, if it does. They can pay again at any time to come back.

## Cases to know (M17c rulings, D-162)

- **A customer asked to cancel before the terms' effective date, and you record it after.** `TERMS_CHANGE` is
  refused: the app has no record of the earlier request. Use another reason with `--amount-kes` and `--note` saying
  what you saw (their email and its date). Whether an operator may attest the cancel date with a flag is the owner's
  call (not built).
- **`--end-access now` ends access at the refund moment**: the rest of the month in progress is lost to the customer.
  Use `month-end` to keep it (fix round 1, ruling C1; `period-end` keeps the whole paid period, so it is refused for a
  refund of unused months).
- **`TERMS_CHANGE` has no lower bound:** a cancel made at any time before `effectiveAt` counts, even before the
  version was published.
- **A prepaid year.** The default payment is the latest one (the prepaid year, refunded in full). The year in progress
  is a second run with `--payment <id>` for that payment; it is a different payment, so it needs no override. The order
  is fixed: the prepaid year first (above).
- **An invoice paid by several payments.** The default is worked out from the invoice and then capped at the payment,
  so it can be off: use a custom amount and a note.
- **Add-on, upgrade and unapplied payments.** Name the payment with `--payment`; there is no default, so give
  `--amount-kes` and `--note`.
- **A second refund of one payment** (`--override-note`) nets the earlier refunds out of the default, so the same
  months are never offered twice.
- **The terms emails.** The objector's refund rule is stated in the terms-change email (`docs/runbooks/legal-publish.md`).
  A retried PENDING terms email may duplicate an email; that is not a refund matter.
