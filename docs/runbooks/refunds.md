# Runbook: refunds (billing:refund-unused)

Owner: the platform operator, with the owner's go for every refund. The rules are the owner's answer M17b O1 and the
controller rulings R2 to R4 and fix round 1 (`.superpowers/sdd/2026-12-16-m17b-owner-rulings/`).

The app pays nothing back. A refund is made **by hand**: in the Paystack dashboard for a Paystack payment, or by the
channel the payment came in on otherwise (R2). The app records it and ends the paid time it covers through the CLI
`billing:refund-unused`:

```
pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason <reason>                                        dry run
pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason <reason> --execute --expect-kes <n> [--paystack-ref <ref>]
# in the production image:
node dist/scripts/billing-refund-unused.js --company <uuid> --reason <reason> [--execute --expect-kes <n> [--paystack-ref <ref>]]
```

`<reason>` is one of:
- `TERMS_OBJECTION`: rejected a change to the terms;
- `FORGOT_TO_CANCEL`: forgot to cancel before a renewal;
- `WRONG_PLAN`: chose the wrong plan;
- `NOT_AS_PROMISED`: the app did not work as promised.

Always record the real reason.

## The rule

- A cancel always runs to the end of the paid period. Unused time is not refunded, except:
  - **a dispute**: the customer forgot to cancel before a renewal, chose the wrong plan, or the app did not work as
    promised;
  - **a rejected terms change** (`TERMS_OBJECTION`): on an **annual** plan the unused whole months are refunded. A
    **monthly** plan gets no refund; it just ends at the end of the paid month when the customer cancels.
    - The CLI refuses `TERMS_OBJECTION` when the period in progress is monthly.
    - Under O3 a company stays on the old terms until its next paid period. An annual company objecting to a published
      material change is still refunded its unused whole months, even while its current year is on the old terms (O1,
      taken literally; fix round 1, I2).
- **Which periods are refunded (final review, I1).** The dry run prints the rule it applied on its second line.
  - **Prepaid periods only** (`Rule: prepaid periods only`): `FORGOT_TO_CANCEL` and `WRONG_PLAN`, when the company has
    paid for a period that has not started yet (a renewal paid early). The dispute is about that renewal, so only the
    periods not yet started are refunded, in full. The period in progress is not touched: it keeps its paid time to
    its end, and access ends at that end.
  - **Unused whole months** (`Rule: unused whole months`): every other case. That is `TERMS_OBJECTION` and
    `NOT_AS_PROMISED` always, and `FORGOT_TO_CANCEL` or `WRONG_PLAN` when nothing is prepaid. The months of the period
    in progress not yet started are refunded, and any prepaid periods in full. Access ends at the end of the last
    started month.
  - Example: an annual year from 1 Jan, renewed early on 15 Oct for the next year, refund asked on 20 Oct as "forgot to
    cancel": the next year is refunded in full; this year runs to 1 Jan as paid. As `TERMS_OBJECTION` the same
    company would also get November and December back, and access would end on 1 Nov.
- **Counting (R3).** Months count from each paid period's start, in calendar months. A month counts as used once it
  has started. Example: an annual plan used for 1.5 months has 2 months used and 10 refunded.
  - A prepaid period that has not started refunds in full.
  - Each period refunds `floor(invoice amount × unused months / months in the period)` KES, from the invoice its
    payment paid.
  - Add-on payments (upgrade, extra seats, extra projects) are not included. The dry run lists those paid in the
    period in progress, and the owner decides whether to refund them by hand.
  - The setup fee is never refunded once setup is done.
  - For `WRONG_PLAN` and `NOT_AS_PROMISED` the computed amount is only a suggestion. The owner decides (step 6).
- **Access.** Access ends at the end of the last started month of the period in progress, or, under "prepaid periods
  only", at the end of the period in progress. The CLI sets the subscription's `periodEndsAt` and `cancelsAt` there and
  drops the prepaid periods it refunds.
  - While the cancel stays scheduled, the company turns CANCELLED (read-only) at that date.
  - A manager can still undo the cancel in the app. Undoing does not bring back refunded time: the paid time still ends
    at that date. The company then gets the usual 5 days of grace, then becomes read-only unless it pays again.

## Steps

1. **Check the reason.**
   - Find the company id (the platform console's company page).
   - Confirm who is asking: a MANAGEMENT user of that company, by email from their sign-in address.
   - Decide which case applies:
     - *Rejected a terms change.* A published material version exists, and a manager declined it (the `TERMS_ACCEPTED`
       audit rows show no acceptance of the version). Use `TERMS_OBJECTION` for an annual plan. For a monthly plan,
       there is no refund: tell them to cancel in Billing.
       - The dry run prints the company's own effective date for the version (O3), or "Terms: not published".
       - That date is for information. If it falls after the year being refunded, the company is still refunded (O1).
     - *Forgot to cancel before a renewal.* A renewal was paid that the customer meant to stop. Use `FORGOT_TO_CANCEL`.
       - If the renewal paid for a period that has not started, only that period is refunded, in full ("prepaid
         periods only"). The period in progress keeps its paid time.
       - If the renewed period has already started, its unused whole months are refunded; the month in progress counts
         as used. A monthly plan whose new month has started therefore gets nothing back from the CLI. If the owner
         wants to refund that month anyway, handle it as in step 6.
     - *Wrong plan or not as promised.* Go to step 6.
2. **Do a dry run.** Run the command without `--execute`, and check that the company name it prints is the right
   company. For each period with unused months, it prints:
   - the invoice and its amount;
   - the period's dates;
   - the unused months;
   - the KES to refund;
   - how it was paid: the method, the provider and its reference.

   It also prints:
   - the rule applied ("prepaid periods only" or "unused whole months", above);
   - the total and the date access will end;
   - the add-on payments not included;
   - the terms date.

   It writes nothing. It refuses, with a message and nothing written, when:
   - there is no paid period in progress (a trial, grace, read-only or cancelled company);
   - `TERMS_OBJECTION` is used while the period in progress is monthly;
   - nothing is unused (for example, a refund already recorded);
   - the payment records do not match the subscription ("handle this refund by hand"). Ask the developer before going
     on.
3. **Refund the money.**
   - **Paystack payment** (provider `paystack`):
     - In the Paystack dashboard, open each transaction by the reference the dry run printed.
     - Refund exactly the KES the dry run printed for it. A period's refund may be partial.
     - Keep the Paystack refund reference.
   - **Any other payment** (recorded by a platform admin: M-Pesa, bank transfer, other): refund it by the same
     channel, to the account it came from. Keep that transaction's reference.
4. **Run `--execute`.**
   - Use the same command with `--execute --expect-kes <the total you refunded>`, and `--paystack-ref <refund
     reference>` (or the other channel's reference).
   - It refuses, changing nothing, unless the amount equals the total it computes now. If a month started since the
     dry run, it refuses. Run the dry run again and settle the difference by hand: the customer was refunded a month
     too many. Agree with the owner whether to recover it or record it, then run `--execute` with the new amount.
   - In one transaction it:
     - ends the paid time at the printed date (`periodEndsAt` and `cancelsAt`);
     - voids any open invoice (`INVOICE_VOIDED`, reason `REFUNDED`);
     - writes `SUBSCRIPTION_REFUND_RECORDED` to the company's audit log, with the reason, the reference, and the months
       and KES per period.
   - A second `--execute` is usually refused (nothing unused). After a "prepaid periods only" refund it is not: with
     the prepaid period gone, a second run falls to "unused whole months" and offers the unused months of the period
     in progress. One dispute gets one refund: do not run it again for the same dispute.
   - **A refund within about 48 h of the payment** may make the next `paystack-reconcile` run report
     `RECORDED_NOT_PAID` for that payment's reference (one Sentry event and a failed heartbeat): the payment is
     recorded as applied, and Paystack no longer lists it as a success. This is expected. Check in the Paystack
     dashboard that the transaction shows the refund (reversed) and that the reference matches the
     `SUBSCRIPTION_REFUND_RECORDED` row's `paystackRef`; then nothing else is needed. The alert stops once the payment
     leaves the 48 h window. If the transaction is not refunded, treat it as in `docs/runbooks/monitoring.md`.
   - **Afterwards, check for a late payment.** A customer may complete a Paystack checkout they had open for one of
     the voided invoices. Its payment is then recorded but not applied. Look in the company's audit log (Settings →
     Audit, or the platform console) for `PAYMENT_UNAPPLIED` after the refund, and refund any you find by hand.
5. **Tell the customer.** Email the manager:
   - the amount refunded and the refund reference;
   - that the bank may take several working days;
   - the date their access ends. After it the company is read-only, its data is kept, and one export is available
     (D-149). If they undo the cancel, there are 5 days of grace first.
   - that they can pay again at any time to come back.
6. **Wrong plan and not-as-promised cases.** These are handled case by case (R4). The owner decides the amount. The
   CLI's figure for `WRONG_PLAN` or `NOT_AS_PROMISED` is a suggestion.
   - **Wrong plan.** Prefer a plan change to a refund: a downgrade in Billing takes effect at once.
     - If the customer is leaving and the owner grants the CLI's figure, run the CLI with `WRONG_PLAN`. With a period
       paid early and not started, that figure is the prepaid period only; otherwise the unused whole months.
     - If the owner agrees a different amount (for example the price difference), refund it by hand. Do not run the
       CLI; the subscription stays as it is. Record it in the owner's refunds record (outside the app; the app has no
       company notes), with the company id and the reference.
   - **Not as promised.**
     - Record the fault (incident or support ticket).
     - The owner decides the amount.
     - If the customer is leaving and the owner grants the unused whole months, run the CLI with `NOT_AS_PROMISED`.
     - For any other amount, refund by hand and add it to the refunds record. The subscription is unchanged, and the
       customer cancels in Billing.
