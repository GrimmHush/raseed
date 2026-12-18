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
- **Where:** Railway services in Amsterdam, though Railway's DPA states primary processing is in the United States;
  encrypted backups in Cloudflare R2 (EU jurisdiction); error reports in Sentry (stored in Frankfurt); email through
  Resend, which sends from `eu-west-1` but states stored data is held in the United States. Full list, with sources:
  `docs/privacy/subprocessors.md`.
- **Roles:** Raseed is controller for billing, support, and sign-in credentials and security data (password hashes,
  sessions, devices, sign-in abuse logs), and processor for what tenants enter, including the user account as it exists
  in the tenant (D-147; `docs/privacy/data-inventory.md` "Roles"; **[counsel]** confirms).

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

- Number of tenants and users: none yet (the owner, 2026-12-15); Raseed is pre-launch. Expected growth over the next
  year: re-screen this section when the first paying tenants sign up.
- Countries of the people whose data is processed: Kenya first; Egypt and Turkey are possible later markets
  (checklist 15 line 31, deferred).

### ODPC registration (owner)

Owner's facts (2026-12-15): two people, no revenue yet, so below both reg 13(2) thresholds. Position adopted by the
owner (D-147, from legal research that is not a lawyer's opinion): registration is not required today, because
subscriptions through Paystack very probably are not "financial services" (paying for one's own subscription through a
licensed provider is using a financial service, not providing one; the answer changes if Raseed holds customer money,
offers credit or instalments, or lets customers pay suppliers through the app). Exempt entities are still bound by the
Act's principles, security, breach and transfer rules. Register voluntarily once a company exists (as the company, not
the owner personally); the owner's action. **[counsel]** may still confirm the point. Re-check when turnover nears KES 5,000,000 or headcount nears 10. The rule, from the Data Protection (Registration of Data
Controllers and Data Processors) Regulations 2021 (LN 265), reg 13: a data controller or processor is exempt from
mandatory registration only if its annual turnover is below KES 5,000,000 **and** it has fewer than 10 employees
(reg 13(2)); an exempt entity still complies with the Act (reg 13(3)); entities processing for the purposes in the Third
Schedule must register regardless (reg 13(4)), and those purposes include provision of financial services, direct
marketing, education, transport and hospitality. Portal: https://dataportal.odpc.go.ke/ ; fees KES 4,000 to 40,000. Source:
https://www.odpc.go.ke/wp-content/uploads/2024/03/THE-DATA-PROTECTION-REGISTRATION-OF-DATA-CONTROLLERS-AND-DATA-PROCESSORS-REGULATIONS-2021.pdf
(checked 2026-12-15). Registration number: none (not registered).

## 4. Risks and existing controls

| Risk | Existing controls | Source |
|---|---|---|
| One company reads or changes another's data | Forced row-level security on every tenant table; the company comes from the token only; composite foreign keys inside a tenant; a boot guard refuses a role that could bypass RLS | `docs/THREAT-MODEL.md` §1; D-004, D-014 |
| A user's account is taken over | argon2id hashes; breached-password check; per-account sign-in lock with an email to the user; optional TOTP for tenant users, mandatory for platform operators; a single active device binding | `docs/THREAT-MODEL.md` §6, §7; D-088, D-089, D-109, D-110 |
| An operator misuses the platform console | Mandatory TOTP; every platform action written to an append-only `platform_audit_logs` with the IP, kept forever | D-087, D-088; Ruling M16-r |
| Personal data leaks into logs or error reports | The request log is a whitelist of fields; Sentry collects no IP, cookie, body or query, and messages are scrubbed; Sentry is in the EU. Since M20 a copy of the API logs goes to Better Stack Logs (D-188): the same whitelisted lines (ids, user-agent; no contact detail, body or IP; the logger call sites were checked and the platform sign-in lines lost their IP), over HTTPS, kept for the plan's retention, in Better Stack's US region (`us_west`; the account offers no other, so the owner's wish for `europe` could not be met, 2026-12-18) | D-079, D-188; `apps/api/src/common/logging/pino-options.ts`; `apps/api/src/common/logging/log-shipper.ts`; `apps/api/src/common/errors/sentry-scrub.ts` |
| Backups are read by someone else | `age`-encrypted before upload with a key whose private half is held by the owner; a bucket-scoped key | D-082 |
| Data is kept longer than needed | Retention windows for cancelled, lapsed and never-paid companies, applied by `tenant:delete`; user erasure by de-identification | M16 O1, O4; `docs/runbooks/tenant-deletion.md`; `docs/runbooks/privacy-requests.md` |
| Personal data is transferred outside Kenya | Every provider processes outside Kenya (Railway primarily in the US, Resend in the US, Sentry in Germany, Paystack in Ireland, Better Stack in the US and elsewhere, ImprovMX in France). The providers rely on their own SCCs, the EU-US DPF or, for Paystack, Binding Corporate Rules (`docs/privacy/subprocessors.md`). Planned, not done (D-147; an M17 task): Railway counted as a United States transfer; a short transfer impact assessment per provider; each provider's DPA checked against the ODPC's Kenyan Standard Clauses, recording where it gives equivalent protection; the customer DPA lists subprocessors and countries and the customer authorises them. **[counsel]**: the Kenyan clauses have no processor-to-processor set, and what "proof to the Data Commissioner" (s48) requires. Backups are `age`-encrypted before upload | `docs/privacy/subprocessors.md`; D-082 |
| A breach is not noticed or not reported | Alerts from Sentry and Better Stack; the data-breach runbook | `docs/runbooks/monitoring.md`; `docs/runbooks/data-breach.md` |
| A lost phone exposes offline data | The offline copy holds no token and is cleared at sign-out, except unsynced commands (D-046) | `docs/privacy/storage-and-cookies.md` |

Residual risks already accepted elsewhere (each with its source):
- Audit rows keep the old values they recorded after a user is de-identified (pending counsel,
  `docs/runbooks/privacy-requests.md`).
- The private network hops inside Railway are plain (`docs/THREAT-MODEL.md` §7, residual risk).
- The private hops inside Railway's network are plain, while Railway's DPA states databases are encrypted at rest and
  WireGuard in transit (https://railway.com/legal/dpa; `docs/privacy/subprocessors.md`).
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
