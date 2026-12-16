# Runbook: refunds (billing:refund-unused)

Owner: the platform operator, with the owner's go for every refund. The rules are the owner's answer M17b O1 and the
controller rulings R2 to R4 (`.superpowers/sdd/2026-12-16-m17b-owner-rulings/global-constraints.md`).

The app pays nothing back. A refund is made **by hand in the Paystack dashboard** (R2). The app records it and ends the
paid time it covers through the CLI `billing:refund-unused`:

```
pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason TERMS_OBJECTION|FORGOT_TO_CANCEL            dry run
pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason TERMS_OBJECTION|FORGOT_TO_CANCEL --execute
# in the production image:
node dist/scripts/billing-refund-unused.js --company <uuid> --reason ... [--execute]
```

## The rule

- A cancel always runs to the end of the paid period. Unused time is not refunded, except:
  - **a dispute**: the customer forgot to cancel before a renewal, chose the wrong plan, or the app did not work as
    promised;
  - **a rejected terms change** (`TERMS_OBJECTION`): on an **annual** plan the unused whole months are refunded. A
    **monthly** plan gets no refund; it just ends at the end of the paid month when the customer cancels. The CLI
    refuses `TERMS_OBJECTION` for a MONTHLY plan.
- **Counting (R3).** Months count from each paid period's start, in calendar months. A month counts as used once it
  has started. Example: an annual plan used for 1.5 months has 2 months used and 10 refunded.
  - A prepaid period that has not started refunds in full.
  - Each period refunds `floor(invoice amount × unused months / months in the period)` KES, from the invoice its
    payment paid.
  - The setup fee is never refunded once setup is done.
- **Access.** Access ends at the end of the last started month of the period in progress. The CLI sets the
  subscription's `periodEndsAt` and `cancelsAt` there and drops the prepaid periods it refunds. A manager can still undo
  the cancel in the app, but undoing does not bring back refunded time: the company becomes read-only at that date
  unless it pays again.

## Steps

1. **Check the reason.**
   - Find the company id (the platform console's company page).
   - Confirm who is asking: a MANAGEMENT user of that company, by email from their sign-in address.
   - Decide which case applies:
     - *Rejected a terms change.* A manager declined the new terms (the `TERMS_ACCEPTED` audit rows show no
       acceptance of the version). Use `TERMS_OBJECTION` for an annual plan. For a monthly plan, there is no refund:
       tell them to cancel in Billing.
     - *Forgot to cancel before a renewal.* The renewal was paid recently, and the company has not used the new period
       (check the audit log for movements since). Use `FORGOT_TO_CANCEL`.
       - A prepaid period that has not started is refunded in full.
       - In a period that has started, the month in progress counts as used. A monthly plan whose new month has
         started therefore gets nothing back from the CLI. If the owner wants to refund that month anyway, handle it as
         in step 6.
     - *Wrong plan or not as promised.* Go to step 6.
2. **Do a dry run.** Run the command without `--execute`. It prints, for each period with unused months:
   - the invoice and its amount;
   - the period's dates;
   - the unused months;
   - the KES to refund.

   It also prints the total and the date access will end. It writes nothing. It refuses, with a message and nothing
   written, when:
   - there is no paid period in progress (a trial, grace, read-only or cancelled company);
   - `TERMS_OBJECTION` is used on a monthly plan;
   - nothing is unused (for example, a refund already recorded);
   - the payment records do not match the subscription ("handle this refund by hand"). Ask the developer before going
     on.
3. **Refund in Paystack.**
   - In the Paystack dashboard, open each transaction the dry run names (match the invoice number or the reference on
     the Billing page).
   - Refund exactly the KES the dry run printed for it. A period's refund may be partial.
   - Keep the Paystack refund reference.
4. **Run `--execute`.** Use the same command with `--execute`. In one transaction it:
   - ends the paid time at the printed date (`periodEndsAt` and `cancelsAt`);
   - voids any open invoice (`INVOICE_VOIDED`, reason `REFUNDED`);
   - writes `SUBSCRIPTION_REFUND_RECORDED` to the company's audit log, with the reason, months and KES per period.

   Run it after the Paystack refund succeeds, on the same day. If another month starts in between, `--execute` records
   one month less than was refunded (and ends access a month later). Note the difference, with the Paystack reference,
   in the owner's refunds record. A second `--execute` is refused (nothing unused).
5. **Tell the customer.** Email the manager:
   - the amount refunded and the Paystack reference;
   - that the bank may take several working days;
   - the date their access ends (read-only after it, data kept, one export available, D-149);
   - that they can pay again at any time to come back.
6. **Wrong plan and not-as-promised cases.** These are handled case by case (R4). The amount is the owner's call.
   - **Wrong plan.** Prefer a plan change to a refund: a downgrade in Billing takes effect at once. If the owner agrees
     to refund the difference, refund it by hand in Paystack. Record it in the owner's refunds record (outside the
     app; the app has no company notes) with the company id and the Paystack reference. Do not run the CLI; the subscription stays as it is.
   - **Not as promised.**
     - Record the fault (incident or support ticket).
     - The owner decides the amount.
     - If the customer is leaving and the owner grants the unused whole months, `FORGOT_TO_CANCEL` gives the same
       arithmetic and end of access. Say so in the refunds record, since the audit reason will not match.
     - For any other amount, refund by hand and add it to the refunds record; the subscription is unchanged, and the customer
       cancels in Billing.
