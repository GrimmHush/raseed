# DPIA screening

Written in M16 (2026-12-15, Task 8; checklist 15 line 9). A screening, not a full Data Protection Impact Assessment:
it sets out the facts a decision on "is a full DPIA needed?" rests on. **The conclusion at the end is left for the
owner to sign, with counsel's advice.** Whether the Kenya Data Protection Act or its regulations require a DPIA for
this processing is **[counsel]**; this document states no legal threshold.

## 1. The processing

- **What Raseed is:** a multi-tenant stock and equipment system for construction companies. Each company (tenant)
  records its items, movements between stores and sites, transfers, equipment custody and imports; Raseed bills the
  company by subscription.
- **How it is built:** one Postgres database shared by every tenant. Every tenant table has row-level security enabled
  and forced, with one `tenant_isolation` policy, and the app connects as a role that cannot bypass it
  (`docs/THREAT-MODEL.md` §1; D-004).
- **Where:** Railway in Amsterdam; encrypted backups in Cloudflare R2 (EU jurisdiction); error reports in Sentry (EU);
  email through Resend (`eu-west-1`). Full list: `docs/privacy/subprocessors.md`.
- **Roles:** Raseed is controller for account, billing and security data, and processor for what tenants enter
  (`docs/privacy/data-inventory.md` "Roles"; **[counsel]** confirms).

## 2. Data categories

From `docs/privacy/data-inventory.md`:
- **Identity and contact:** names, email addresses, phone numbers of tenant users and the signup owner.
- **Credentials:** argon2id password hashes; encrypted TOTP secrets and recovery-code hashes (D-110, D-088).
- **Security records:** sign-in IPs and device labels and ids, the tenant and platform audit trails (D-109, D-087).
- **Operational free text:** the names of site supervisors, suppliers and people holding equipment, typed by tenant
  users (`movements.supervisor`, `movements.supplier`, `asset_assignments.personName`), and whole import files
  (`import_jobs.rows`, D-039).
- **Billing:** invoices and payments, provider references. Card and M-Pesa details go to Paystack, not to Raseed's
  database (`apps/api/src/billing/providers/paystack.provider.ts`).
- **No special categories** are asked for or designed in (no health, biometric, religious, ethnic or political data,
  no children's data). Free-text fields could hold anything a user types; nothing in the product invites it.
- **No profiling, no automated decisions** about people, and no analytics or tracking
  (`docs/privacy/storage-and-cookies.md`).

## 3. Scale

- Number of tenants, number of users, and the expected growth over the next year: **[owner]**.
- Countries of the people whose data is processed: Kenya first; Egypt and Turkey are possible later markets
  (checklist 15 line 31, deferred).

## 4. Risks and existing controls

| Risk | Existing controls | Source |
|---|---|---|
| One company reads or changes another's data | Forced row-level security on every tenant table; the company comes from the token only; composite foreign keys inside a tenant; a boot guard refuses a role that could bypass RLS | `docs/THREAT-MODEL.md` §1; D-004, D-014 |
| A user's account is taken over | argon2id hashes; breached-password check; per-account sign-in lock with an email to the user; optional TOTP for tenant users, mandatory for platform operators; a single active device binding | `docs/THREAT-MODEL.md` §6, §7; D-088, D-089, D-109, D-110 |
| An operator misuses the platform console | Mandatory TOTP; every platform action written to an append-only `platform_audit_logs` with the IP, kept forever | D-087, D-088; Ruling M16-r |
| Personal data leaks into logs or error reports | The request log is a whitelist of fields; Sentry collects no IP, cookie, body or query, and messages are scrubbed; Sentry is in the EU | D-079; `apps/api/src/common/logging/pino-options.ts`; `apps/api/src/common/errors/sentry-scrub.ts` |
| Backups are read by someone else | `age`-encrypted before upload with a key whose private half is held by the owner; a bucket-scoped key | D-082 |
| Data is kept longer than needed | Retention windows for cancelled, lapsed and never-paid companies, applied by `tenant:delete`; user erasure by anonymisation | M16 O1, O4; `docs/runbooks/tenant-deletion.md`; `docs/runbooks/privacy-requests.md` |
| A breach is not noticed or not reported | Alerts from Sentry and Better Stack; the data-breach runbook | `docs/runbooks/monitoring.md`; `docs/runbooks/data-breach.md` |
| A lost phone exposes offline data | The offline copy holds no token and is cleared at sign-out, except unsynced commands (D-046) | `docs/privacy/storage-and-cookies.md` |

Residual risks already accepted elsewhere (each with its source):
- Audit rows keep the old values they recorded after a user is anonymised (pending counsel,
  `docs/runbooks/privacy-requests.md`).
- The private network hops inside Railway are plain (`docs/THREAT-MODEL.md` §7, residual risk).
- Railway's disk encryption at rest is not yet documented (`docs/privacy/subprocessors.md`, **[owner]**).
- The request log keeps the raw user-agent (Ruling M16-i).

## 5. Conclusion (owner to sign)

> Full DPIA needed: **yes / no** (strike one).
>
> Reasons: ______________________________________________
>
> Counsel consulted: name ____________________ date __________
>
> Signed (owner): ____________________ date __________

Review this screening when the processing changes materially: a new data category, a new country, a new
subprocessor outside the EU, profiling or analytics, or a large change in scale.
