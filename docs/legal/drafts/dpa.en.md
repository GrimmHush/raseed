# DRAFT for counsel — not legal advice — not published

# Raseed Data Processing Agreement for customers: facts sheet, skeleton and annexes (English)

**What this is.** A skeleton for the owner's lawyer, written in M16 (2026-12-15, Task 8; owner ruling M16 O2). The
customer (the company that subscribes) is the controller of the data it enters; Raseed processes it on the
customer's behalf (`docs/privacy/data-inventory.md`, "Roles"; **[counsel]** confirms). The body sections hold facts
and name the clause counsel writes; the annexes are filled from the repository. No legal wording, liability terms or
statutory deadlines are invented here. No Arabic version until the English text is approved (M16 O2).

---

## Body (clauses for counsel)

1. **Parties.** The owner as an individual, trading under the product name Raseed Stock (no registered business; owner,
   2026-12-15). [counsel]: whether an individual or a registered company should sign. The customer: the subscribing company.
2. **Subject matter and duration.** Processing for as long as the customer has an account, then until the data is
   deleted under the retention rules (Annex 1, "Duration"). **[counsel]**: the clause.
3. **Processing only on instructions.** The customer's instructions are its use of the product's features. **[counsel]**.
4. **Confidentiality of people with access.** Who has production access is kept in a register reviewed every quarter
   (`docs/runbooks/access-review.md`). **[counsel]**: the clause.
5. **Security.** Annex 3.
6. **Subprocessors.** Annex 2. How the customer is told of a new subprocessor, and any right to object:
   **[counsel]** and **[owner]**. The list is kept in `docs/privacy/subprocessors.md` and changes in the same commit as
   any new provider.
7. **Helping the customer with requests from its staff.** Requests reach the customer's managers first. On a
   manager's written request Raseed exports one person's data or anonymises one user (M16 O4;
   `docs/runbooks/privacy-requests.md`). Managers correct names, roles, projects, languages, emails and phones
   themselves (Ruling M16-h). How fast Raseed helps: **[counsel]** and **[owner]**.
8. **Personal-data breaches.** Raseed tells each affected customer without undue delay, with the facts the customer
   needs for its own notifications (`docs/runbooks/data-breach.md`, section 4, with the tenant template). The deadline
   Raseed commits to: **[counsel]**. The only figure in the repository is checklist 15's "ODPC notification within 72
   hours of becoming aware of a qualifying breach" (per the Data Protection Act 2019 s43, inferred from snippets; a
   processor tells the controller without delay, ideally within 48 hours, s43(3)) (`docs/raseed-checklists/15-privacy-legal-and-compliance.md`),
   which is about the ODPC, not about the processor's notice to the customer.
9. **Help with impact assessments and consultations.** `docs/privacy/dpia-screening.md` describes Raseed's
   processing. **[counsel]**.
10. **Return and deletion at the end.**
    - On cancellation the customer may ask once for a full Excel export of its data, which Raseed serves (D-051,
      D-053).
    - Raseed deletes the company with the `tenant:delete` CLI under the retention rules in Annex 1, after offering the
      export; every tenant table goes in one delete (`docs/runbooks/tenant-deletion.md`;
      `apps/api/src/tenancy/tenant-models.ts`).
    - Copies remain in encrypted backups until they age out (up to 400 days), and a restore re-applies the deletion.
    - What survives on purpose: the platform operators' audit trail keeps the company id and operator actions, with
      no customer staff's personal data (Ruling M16-r; D-087).
    - Whether a customer may ask for earlier deletion, and how: **[counsel]** and **[owner]**. (Today only the signup
      owner may ask, and the CLI still requires a retention rule to be met: `docs/runbooks/tenant-deletion.md`
      section 1.)
11. **Audits and information.** **[counsel]**. Available evidence: this repository's threat model
    (`docs/THREAT-MODEL.md`), the runbooks, and the CI tests named in them.
12. **Liability, governing law, order of precedence.** **[counsel]**. Draft positions: Kenyan law (checklist 15 line
    12) and English as the governing language (Ruling M16-q), both for counsel to confirm.

---

## Annex 1: Description of the processing

- **Data subjects:** the customer's staff who have accounts (managers, storekeepers, accountants, site users); people
  the customer names in free text (site supervisors, suppliers, people holding equipment); people named in uploaded
  import files.
- **Categories of data:**
  - staff accounts: name, email, phone, role, home project, language, active flag; password hash (argon2id);
    sign-in time, IP, device label and device id; encrypted two-step sign-in secret and recovery-code hashes;
  - the audit trail: who did what, with IP and device; old and new values on user changes;
  - operational records: movements (with free-text supplier, supervisor, document number, reason, return note),
    transfers, edit requests, equipment and its custody (`personName`), imports (the whole parsed file), custom
    fields and notes;
  - offline commands' device ids.
  - Field by field: `docs/privacy/data-inventory.md`, "Tables" (the rows marked P).
- **Special categories:** none asked for or designed in (`docs/privacy/dpia-screening.md`, section 2).
- **Nature and purpose:** storing and processing the customer's stock and equipment records and its users' accounts,
  to provide the service; securing sign-in; backups; fault diagnosis.
- **Duration** (M16 O1; `apps/api/scripts/tenant-delete.ts`, `retentionVerdict`): while the customer is subscribed;
  then a cancelled company is deleted 12 months after the later of cancellation and the end of its paid period; a
  formerly paying company that stays read-only, 12 months after 90 days read-only; a trial that never paid, 6 months
  after the trial ends. Deletion is manual, by Raseed's operator, after offering the export. Encrypted backups hold
  deleted data for up to 400 more days.
- **Where:** Annex 2.

## Annex 2: Subprocessors

From `docs/privacy/subprocessors.md` (the source of truth; copy at approval time):

| Subprocessor | Purpose | Location as documented |
|---|---|---|
| Railway | Hosting: database, application, logs | Amsterdam (services); its DPA states primary processing is in the United States |
| Cloudflare R2 | Encrypted backups | EU jurisdiction |
| Sentry | Error reports (scrubbed) | EU region, stored in Frankfurt, Germany |
| Resend | Service emails | Sent from `eu-west-1`; stored data is held in the United States |
| Paystack | Payments (customer billing; Raseed is controller there) | Ireland |
| Better Stack | Uptime monitoring (no customer personal data) | United States and other locations |
| ImprovMX, Gmail | Inbound email to `info@` and `security@` | ImprovMX: France (transient); Gmail: not stated by Google, **[owner]** |
| WhatsApp | Support conversations | Meta infrastructure, including the United States |

**[counsel]**: which of these are subprocessors of customer data in the legal sense (Paystack and Better Stack
receive no customer-entered data).

## Annex 3: Technical and organisational measures

Each with its source; `docs/THREAT-MODEL.md` has the detail and the tests that prove them.

**Separation between customers**
- One database; every customer table has row-level security enabled and forced, with one isolation policy; the
  application's database role cannot bypass it, and the app refuses to start if it could (`docs/THREAT-MODEL.md` §1;
  D-004).
- Every foreign key inside a customer's data includes the company id (D-014).
- The company comes only from the signed token, and the user's role and status are re-read on every request
  (`docs/THREAT-MODEL.md` §1).

**Access and authentication**
- Passwords hashed with argon2id; new passwords checked against known breaches without sending them (D-089, D-113).
- Per-account sign-in lock, with an email to the user and an audit row (D-109).
- Optional two-step sign-in (TOTP) for every user, secrets encrypted with AES-256-GCM (D-110).
- Raseed's operators: mandatory two-step sign-in, and every operator action written to an append-only audit trail
  with the IP (D-087, D-088).
- Production access limited to a register of named holders, reviewed quarterly (`docs/runbooks/access-review.md`).

**Encryption**
- In transit: HTTPS, with TLS ending at Railway's edge, and HSTS on both origins (`docs/DEPLOY-RAILWAY.md`;
  `apps/web/security-headers.ts`). The hops inside Railway's private network are not encrypted
  (`docs/THREAT-MODEL.md` §7).
- At rest: backups encrypted with `age` before they leave Railway (D-082); two-step sign-in secrets encrypted
  (D-110). Railway's DPA states databases are encrypted at rest and data in transit is encrypted with WireGuard (Exhibit C, https://railway.com/legal/dpa).

**Logging and error reports**
- The request log records a fixed list of fields, never bodies, cookies or query strings
  (`apps/api/src/common/logging/pino-options.ts`). It keeps the browser's user-agent (Ruling M16-i).
- Error reports collect no IP, cookie or body; of the request headers the API keeps only the request id (the
  `user-agent` header is dropped by M16 Task 7, Ruling M16-i, **(M16)**); messages are scrubbed of email addresses,
  credentials and tokens; events are stored in the EU (D-079; `apps/api/src/instrument.ts`;
  `apps/api/src/common/errors/sentry-scrub.ts`).

**Backups and recovery**
- Encrypted backups every 6 hours to a separate provider; recovery point 6 hours and recovery time 4 hours as
  targets (D-082, D-084); restores are drilled (`docs/runbooks/restore.md`).

**Application security**
- A content security policy allowing only the app's own scripts (`apps/web/security-headers.ts`); upload size and
  row limits on imports (D-039); a threat model kept with the code (`docs/THREAT-MODEL.md`).
- Secrets scanned in CI on every pull request (D-092).

**Incidents**
- An incident runbook and a data-breach runbook (`docs/runbooks/incident.md`, `docs/runbooks/data-breach.md`);
  alerts by email from Sentry and Better Stack (`docs/runbooks/monitoring.md`).

**Data minimisation and deletion**
- The minimisation notes in `docs/privacy/data-inventory.md`; retention rules applied by `tenant:delete`
  (M16 O1); erasure of one person by anonymisation (M16 O4).
