# Runbook: publishing a Terms version (legal:publish)

Owner: the platform operator, with the owner's go for every version. The rules are the owner's answers T1 to T8 and
D-161. Until a version is published the whole flow is **dormant**: no signup checkbox, no banner, no emails, no
acceptance rows.

A version is a row in `terms_versions` (one document set: Terms and Privacy Policy share the version). It holds the
English and Arabic summaries and bodies (Markdown). A published version is never edited: a correction is a new version.

## Before you run it

1. **The text.** Since D-199 (2026-12-22) the owner publishes agent-drafted text without counsel review: the drafts in
   `docs/legal/drafts/` (English and Arabic), combined into the two bodies of a bundle under `docs/legal/publish/`
   (the first: `docs/legal/publish/2026-12-22/README.md`, with its exact commands). What a lawyer should review later is
   in `docs/legal/drafts/REVIEW-2026-12-22.md`. The CLI refuses a body or summary that still contains a `[[FILL:`
   placeholder.
2. **Have the files ready** on the machine you run from: `terms.en.md`, `terms.ar.md` (UTF-8; a BOM is stripped; each
   at most 1 MB), plus a one-sentence summary in each language. The summary is what the email and the page show as
   "what's changed".
3. **Choose the version.** `YYYY-MM-DD`, the day you publish (Africa/Nairobi), or `YYYY-MM-DD.N` (N 1 to 9) for a
   second one that day. It must be later than the latest published version and never dated after today.
4. **Choose the effective date.**
   - **Material** (`--material`): it must be at least **30 days** after publishing. Customers are told by email, and
     can cancel before it. A bare date is 00:00 Africa/Nairobi.
   - **Minor** (no `--material`): `--effective-at now`, or a later date. While a material version is still pending, a
     minor one is refused: publish it as material, or wait. Managers are emailed either way: the emails run for at
     least 14 days from publishing, past the effective date if it is sooner (D-161). With `now`, acceptance by
     continued use is recorded from each user's next request, before most managers have read the email.
   - **The first version ever published** reaches every existing customer, none of whom ticked anything at signup.
     Publish it as material (30 days' notice), unless the owner rules otherwise.
5. Know what follows (below), especially that **the emails go out on the next cron run**.

## Steps

In production, run it in the api container, as for `set-plan-price` (`docs/runbooks/plan-prices.md`; the script is
`dist/scripts/legal-publish.js`; the files must be inside the container, so stream or copy them in first, for example
with `railway ssh`, as `docs/legal/publish/2026-12-26/README.md` shows, or run the command from a workstation that has the production `PLATFORM_DATABASE_URL`). Locally or
on staging: `pnpm --filter @raseed/api legal:publish ...`.

1. **Dry run** (no `--execute`). It reads both bodies, runs every check, prints what it would publish and writes
   nothing:

   ```
   node dist/scripts/legal-publish.js --version 2027-02-01 --effective-at 2027-03-15 --material \
     --summary-en "We now ..." --summary-ar "..." \
     --body-en-file terms.en.md --body-ar-file terms.ar.md --by <your name>
   ```

   Check the version, material or minor, the effective instant, the summaries and the first line of each body. A
   refusal names its reason (version order, the 30 days, an empty text, a pending material version).
2. **Publish:** the same command with `--execute`. It writes one `terms_versions` row (the database stamps
   `publishedAt` itself) and one `TERMS_VERSION_PUBLISHED` row in the platform audit log. It prints the stored
   `publishedAt` and `effectiveAt`.
3. **Check it is live.** `https://raseedstock.com/api/legal/terms/current` returns the version; `/terms/<version>`
   shows the page in both languages. A new signup form shows the checkbox within a minute (the meta read is cached 60
   s).
4. **Tell the owner** the version, the effective date and when the emails go.

If the version is wrong, you cannot edit or delete it (the app role has no such grant). Publish a corrected version
(it must be material if a material one is pending). Deleting a row is a database operation as the schema owner and
needs the owner's explicit go; do it only for a version nobody has been told about.

## What happens next

- **Signup** shows the "I agree to the Terms" checkbox, naming the latest published version, and records a `SIGNUP`
  acceptance (version, user, company, time, IP).
- **Emails.** The `terms-notice` job runs on the ops cron (`docker/ops/backup.sh`, every run, about every 6 hours), so
  the first emails go out **on the next run after publishing**, not at once. It emails every active MANAGEMENT user of
  every ACTIVE, TRIALING or GRACE company, in the user's language (ar or en), from `publishedAt` until `effectiveAt`,
  or until 14 days after `publishedAt` if that is later. So a version published with `--effective-at now` is emailed
  too, for 14 days; its email still says "take effect on {date}", with that day already come:
  - what changes (the summary), a link to `/terms/<version>`, and, for a material change, "If you don't agree, you can
    cancel before {date}" with the refund rule, and that continued use means acceptance;
  - a company that signed up on this version gets no notice (its owner ticked it);
  - a manager added before the window ends is emailed on the next run;
  - each send is logged in `terms_email_sends` (company, user, version, locale, provider message id, send result).
    A FAILED send, or a PENDING one an hour old with no message id, is retried at most 3 times, at least an hour
    apart. **A retried PENDING email may duplicate an email** (the first may have gone with its answer lost): one
    duplicate at worst; do not chase it.
  - **Without an email provider** (`EMAIL_PROVIDER` unset) nothing is claimed or sent; it sends once email works, as
    long as the window has not ended.
- **The banner.** Managers see a dismissible banner from `publishedAt` until `effectiveAt` + 14 days: before the date,
  "Our terms are changing on {date}. See what's changed. If you don't agree, you can cancel before {date}." (the cancel
  line is left out while a cancel is scheduled); from the date, "Our terms changed on {date}. See what's changed."
  Impressions and dismissals are logged per user and version in `terms_banner_states`.
- **Acceptance.** From `effectiveAt`, each user's first request writes one `CONTINUED_USE` acceptance row (not while a
  cancel is scheduled or the company is CANCELLED). There is no dialog and nothing blocks.
- **Prices are separate.** A price change is not a terms version: use `billing:set-price`
  (`docs/runbooks/plan-prices.md`), which sends its own 30-day notice.
- **Refunds for objectors.** An annual customer who cancels before `effectiveAt` of a material version is refunded the
  unused whole months: `billing:refund --reason TERMS_CHANGE` (`docs/runbooks/refunds.md`).

## Delivery status: the Resend webhook (one-time setup)

Delivery status ("delivered", "bounced", ...) comes from Resend. Without the secret the app still logs each send's
result, but not its delivery.

1. In the Resend dashboard, Webhooks, add an endpoint:
   `https://raseedstock.com/api/webhooks/resend` (the web service proxies `/api/*` to the API, which has no global
   prefix, so the API route is `POST /webhooks/resend`; the Paddle webhook is wired the same way,
   `docs/DEPLOY-RAILWAY.md` section 7).
2. Subscribe to the email events: `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`,
   `email.complained`, `email.failed` and `email.suppressed`. Other events are ignored (answered 200). Every email
   Raseed sends shares the Resend account, so most events match no terms email and are dropped.
3. Copy the endpoint's **signing secret** (`whsec_...`) and set it on the `api` service as `RESEND_WEBHOOK_SECRET`:
   `railway variable set RESEND_WEBHOOK_SECRET --stdin --service api` (paste, then Ctrl-D). It is a secret: do not
   print it. Redeploy `api`. While it is unset the route answers 404.
4. **Check with one real event.** The code looks the email up by `data.email_id` in the event and expects it to equal
   the `id` Resend returned when the email was sent (the docs' clear intent, not their word for word). After the
   first terms email goes out (or, on staging, publish a version to a test company: even with `--effective-at now`
   its managers are emailed on the next cron run):
   - find the company's id: the platform console, or, as the platform role (it may read only `id`, `companyId` and
     `providerMessageId` of this table, and finds the row only if the ids match):

     ```sql
     SELECT "companyId" FROM terms_email_sends WHERE "providerMessageId" = '<email_id from Resend>';
     ```

   - read that company's latest sends **as the schema owner** (`raseed_owner`). `terms_email_sends` has FORCE row-level
     security and the owner is not exempt (NOBYPASSRLS), so a bare `SELECT` returns **zero rows**, which is not a
     wrong key. Name the company first, in the same transaction, as `tenant:delete` does:

     ```sql
     BEGIN;
     SELECT set_config('app.current_company_id', '<companyId>', true);
     SELECT "providerMessageId", "sendStatus", "deliveryStatus", "deliveryAt" FROM terms_email_sends ORDER BY "createdAt" DESC LIMIT 5;
     COMMIT;
     ```

   - in Resend, open the event for that email and compare its `email_id` with `providerMessageId`;
   - within a minute or two `deliveryStatus` becomes `delivered`.
   If the owner's query returns the send, `deliveryStatus` stays empty and `email_id` differs from the stored id, stop
   and tell the owner: the lookup key is wrong (D-161, ruling c6) and delivery status does not work until it is fixed.
   (No rows at all means the company id or the `set_config` line is wrong, not the key.)
5. A bad signature is 401 `WEBHOOK_SIGNATURE_INVALID` and writes nothing; the timestamp tolerance is 5 minutes. Rotate
   the secret like the others (`docs/runbooks/credential-rotation.md`): create a new secret in Resend, set the variable,
   redeploy.

## Related

- `docs/runbooks/refunds.md` (`billing:refund`), `docs/runbooks/plan-prices.md` (price notices),
  `docs/runbooks/release-qa.md` item 14, `docs/privacy/data-inventory.md` (the IP kept with each acceptance).
