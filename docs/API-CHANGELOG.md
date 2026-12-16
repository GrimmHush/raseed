# API changelog

Written in M17 (2026-12-16, Task 18; audit 11g, checklist 12 "Changelog of breaking changes"). The API has no `/v1`
and no OpenAPI document (D-127, ruling C8). Its contract is the route inventory, the shared request and response
schemas in `packages/shared/src/schemas/`, and the shared error schema (`packages/shared/src/errors.ts`). This file
records what changed in that contract, release by release, so an older client's behaviour can be worked out.

**How clients are kept compatible (D-103).** The API answers every request with
`X-Raseed-Min-Client: <MIN_CLIENT_LEVEL>`; the web compares it with its own `CLIENT_LEVEL`
(`packages/shared/src/client-level.ts`, read in `apps/web/src/api/client.ts`), and a client whose level is lower asks
the user to update. No request is ever refused for its level. A **breaking** change (one an installed PWA would
misread) bumps `CLIENT_LEVEL`, and `MIN_CLIENT_LEVEL` is raised on the API only after the web release is live. An
**additive** change (a new route, a new optional field, a new key in an answer, a new error code) does not bump it:
the web reads error bodies leniently (D-127, FR-M5) and types most answers without parsing them, so an added key is
ignored.

**Two answers are parsed strictly by the web**, so a new key in them is a breaking change for an installed client
(bump `CLIENT_LEVEL`, or loosen the schema in one release and add the key in a later one):
- `GET /public/plans`: each plan through `billingPlanSchema` (`apps/web/src/api/publicPlans.ts`);
- `GET /legal/status` and the terms-acceptance answer: `legalStatusSchema` (`apps/web/src/api/legal.ts`).

The sync answer is parsed with `syncResponseSchema`, which is not strict.

**Error codes are append-only** (`docs/AGENT-HANDOVER.md` §4). Each code's statuses are in `ERROR_HTTP_STATUS` and in
the generated `docs/ERROR-CODES.md`.

Routes are written without the `/api` prefix the web origin adds.

---

## Client level 2 (current; set in M14)

### M17 (branch `m17-carryover`, not released)

Additive only; `CLIENT_LEVEL` stays 2.

**New routes**
- `POST /billing/cancel/undo` (MANAGEMENT, empty strict body, 200 with the billing summary): undoes a scheduled
  cancel while `now < cancelsAt`; otherwise `BILLING_ACTION_UNAVAILABLE { reason: 'CANCEL_NOT_SCHEDULED' }`. Once
  `cancelsAt` has passed, the company is CANCELLED and the read-only gate answers 403 `SUBSCRIPTION_READ_ONLY` first
  (D-148).
- `GET /legal/status` (any tenant role): `legalStatusSchema` `{ current, accepted, noticeFrom, effectiveFrom,
  mustAccept, material }` (`packages/shared/src/legal.ts`). While no version is published (`LEGAL_VERSIONS` is null, as
  shipped), nothing is due (D-151).
- `POST /company/terms-acceptance` (MANAGEMENT, allowed while read-only, 200 with the new status): body
  `termsAcceptanceSchema` (the versions, `authority: true`, `capacity` 2 to 80 characters). 409 `TERMS_NOT_PUBLISHED`
  while nothing is published; 422 `TERMS_NOT_ACCEPTED` for a stale version (D-151).

**Changed behaviour of existing routes**
- `POST /billing/cancel` on an ACTIVE company with paid time left schedules the end at `periodEndsAt` and keeps it
  ACTIVE (`cancelsAt` set); TRIALING, GRACE and READ_ONLY still cancel at once. A second cancel while scheduled is
  `ALREADY_CANCELLED` (D-148, amending D-051).
- Upgrade, extra-seat and extra-project quotes and purchases are refused `BILLING_ACTION_UNAVAILABLE` with the new
  reasons `CANCEL_SCHEDULED` (a cancel is scheduled) and `RENEWAL_PENDING` (a paid early renewal has not started),
  checked in that order (D-148, D-150). New `details.reason` values, not new codes.
- `POST /billing/export-request` is also allowed for a READ_ONLY company (before: CANCELLED only); one export per lapse
  (D-149).
- `POST /users` without `locale` creates the user in the creating manager's stored language (before: the column
  default `ar`) (D-153).
- `PATCH /users/:id`: an email change now answers `reauthRequired: true` and ends that user's sessions
  (`SESSION_REPLACED` on their old token) (D-153).
- `PATCH /users/:id` (an email, phone or name change, or `active: true`), `POST /users/:id/reactivate` and
  `POST /users/:id/reset-password` on a de-identified user: 409 `USER_DE_IDENTIFIED` (D-153).
- A tenant transaction on the webhook, `POST /billing/invoices/:id/pay`, `POST /platform/companies/:id/payments`,
  `POST /platform/companies/:id/setup-fee` and `PATCH /users/:id` is re-run once on a deadlock instead of answering
  500 (D-157).
- `PUT /items/:itemId/project-settings`: `version` values now come from a global sequence, so they jump in steps
  (D-156). Still an opaque precondition (D-128).
- An import file whose hidden template-version cell is not the current version is refused 422
  `IMPORT_TEMPLATE_MISMATCH { version, expected }`, before the column checks (D-158).

**New keys in answers**
- Billing summary: `subscription.cancelsAt` (ISO or null).
- Platform company row: `cancelsAt` (ISO or null).
- `GET /users` rows: `deIdentified` (boolean; optional in `userSchema`, which the create and change answers share).
- Import job (`ImportJobDto`): `planned { create, update, skip }`; absent from the list item.

**New error codes**: `TERMS_NOT_PUBLISHED` (409), `USER_DE_IDENTIFIED` (409).

**Job route:** `POST /jobs/:job` accepts the new job name `terms-notice` (`JOB_NAMES`; called by the cron after
`billing-sweep`; sends nothing while `LEGAL_VERSIONS` is null).

**Audit actions** (read in the audit log, not a route contract): `SUBSCRIPTION_CANCEL_UNDONE`.

**M17b (branch `m17b-owner-rulings`, owner answers of 2026-12-16).** Not additive for `GET /legal/status`: it gains a
required field under the web's strict parse (below), which by the rule above is breaking for an installed client.
`CLIENT_LEVEL` stays 2 only because M17 and M17b ship in the same release, with the web and the API deployed together:
no released web build parses `/legal/status` yet (it arrives with M17). If M17 is released alone first, bump
`CLIENT_LEVEL` or loosen `legalStatusSchema` before releasing M17b.
- **`effectiveFrom` in `GET /legal/status` changed meaning (D-160).** For a material change it is now the first paid
  period boundary at or after `max(termsEffectiveFrom, the end of what the company paid for before the notice)`, for
  both intervals (before: monthly companies took `termsEffectiveFrom` itself, annual ones the first boundary at or
  after it). A minor change still gives `termsEffectiveFrom`. This change of meaning alone keeps the shape; the new
  `cancelsAt` key (last item) does not. A refund recorded by `billing:refund-unused` cuts the covered end.
- **No new route for refunds.** The refund is a CLI, `billing:refund-unused` (`apps/api/scripts/billing-refund-unused.ts`,
  `pnpm --filter @raseed/api billing:refund-unused`; flags `--company`, `--reason`, `--execute`, `--expect-kes`,
  `--paystack-ref`; D-159). It shows through existing routes: `periodEndsAt` and `cancelsAt` in the billing summary
  move to the cutoff, and open invoices are voided with reason `REFUNDED`.
- **Audit action:** `SUBSCRIPTION_REFUND_RECORDED` (null actor).
- **Copy only:** `billing.refundRule`, `billing.cancel.warning`, the decline dialog and the Terms-change email state
  the new refund rule (D-159).
- **`GET /legal/status` gains a required field, `cancelsAt`** (`legalStatusSchema`): an ISO string while a cancel is
  scheduled and not yet effective, otherwise null. The web parses this answer strictly, so this is safe only because
  M17 and M17b ship in the same release, with the web and the API deployed together (see the condition above).

### M16 (merged as PR #33, not released)

Additive only.
- `POST /platform/payments/:id/resolve` (platform admin, note 1 to 500 characters): marks an old UNAPPLIED payment
  resolved; a second resolve is 409 `PAYMENT_ALREADY_RESOLVED` (D-143).
- `PATCH /users/:id` takes optional `email` and `phone`: MANAGEMENT corrects another user's contact (D-136). Collisions
  and throwaway domains are the existing `EMAIL_TAKEN`, `PHONE_TAKEN` and `DISPOSABLE_EMAIL`.
- Platform payment rows gain `resolvedAt` and `resolvedNote` (both null until resolved).
- Signup accepts `acceptTerms` and the two legal versions. While `LEGAL_VERSIONS` is null they are ignored; once set,
  a missing or stale acceptance is 422 `TERMS_NOT_ACCEPTED` (D-134).
- New error codes: `PAYMENT_ALREADY_RESOLVED` (409), `TERMS_NOT_ACCEPTED` (422).

### M15 (merged as PR #32, not released)

Additive only.
- **Error body** (D-127): every error is `apiErrorSchema` `{ code, details?, requestId }`, strict, with `requestId`
  equal to the `x-request-id` header. Each code's statuses are written down in `ERROR_HTTP_STATUS`; none moved.
- **Opt-in paging** (D-129): `GET /platform/companies`, `GET /assets` and `GET /billing/invoices` take optional
  `limit` (1 to 100) and `cursor`; with either, the answer is `{ <list key>, nextCursor }`. Without them, the answer
  is unchanged byte for byte.
- **Edit versions** (D-128): PATCH `/catalog/items/:id`, PATCH `/catalog/categories/:id`, PATCH `/company`, PATCH
  `/projects/:id` and PUT `/items/:itemId/project-settings` take an optional `version`; a stale one is 409
  `STALE_WRITE { current }`. Their answers and reads carry `version`. A save without it works as before.
- **New routes:**
  - `GET /billing/invoices/:id.pdf` (D-131);
  - `GET /billing/invoices/:id/attempt` (the pay panel's poll, D-123);
  - `POST /imports/:id/undo` (D-121);
  - `GET /items/:itemId/card.xlsx` (D-131);
  - `PUT /platform/companies/:id/country` (D-123);
  - `POST /jobs/:job` (bearer `JOBS_TOKEN`, for the cron only; D-122).
- `POST /transfers` takes an optional `clientCommandId` (D-126). The billing summary gains `paymentMethods` (D-123),
  and the platform company row gains `country`.
- New error codes: `IMPORT_NOT_COMMITTED`, `IMPORT_ALREADY_REVERSED`, `IMPORT_UNDO_EXPIRED`, `IMPORT_UNDO_UNSAFE`,
  `PAYMENT_IN_PROGRESS`, `PAYMENT_METHOD_UNAVAILABLE`, `STALE_WRITE`.

### M14 (merged as PR #29, not released): the level 2 change

- **Breaking:** `GET /assets` and `GET /assets/:id` send `availableQty` and `value` as `null` to a STOREKEEPER or
  ACCOUNTANT (D-107). `CLIENT_LEVEL` 1 → 2.

## Client level 1 (M13, released)

The level in production today (`release` = M13). D-103 introduced the header; earlier releases had no level.
