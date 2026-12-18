# Runbook: privacy requests (access, correction, erasure)

Owner: the platform operator. Added in M16 Task 4 (audit-15 L24, L25; owner ruling O4). The CLIs are
`privacy:user-export` and `privacy:anonymise-user` (`apps/api/scripts/`).

> **Raseed's own controller data (D-147).** For data Raseed holds as controller (billing, support, sign-in credentials
> and security data), Raseed's own deadlines are **7 days** for access, **14 days** for rectification and **14 days** for
> erasure (reg 12(3)). These are the owner's working position from legal research that is not a lawyer's opinion
> (`docs/legal/legal-answers-2026-12-15.md`, answer 10). For a customer's data the deadline is the customer's, and
> Raseed's duty is the forwarding rule in "Who decides".
>
> **Deadlines (Kenya).** The Data Protection (General) Regulations 2021 (LN 263) say: an access request is answered
> within **7 days** of the request (reg 9(4)) and **free of charge** (reg 9(6)); a rectification within **14 days**
> (reg 10(4)); a refusal is notified within **7 days** (reg 10(5)). Source:
> https://www.odpc.go.ke/wp-content/uploads/2024/03/THE-DATA-PROTECTION-GENERAL-REGULATIONS-2021-1.pdf (checked
> 2026-12-15). Work to these, and charge nothing for an access request. Whether they can be extended, and which law
> applies to which tenant (Kenya's Data Protection Act, Egypt's, Turkey's KVKK, the GDPR for EU residents), are still
> **[counsel]**; for a non-Kenyan requester without a counsel answer, aim for **30 days of a verified request**. Record
> the dates in the request log.

## Who decides (O4: tenant first)

A tenant's users are the tenant's staff: Raseed processes their data **for the company**. So:

1. **A request from a company user goes to the company's managers first.** Reply to the person that their company
   (the employer) handles it, and copy the company's MANAGEMENT users. **Forward the request to the company's managers
   within 2 working days of receiving it, and do not answer the person on the substance unless the company tells you
   to** (D-147). Record the forwarding date in the log. Most corrections the managers can make
   themselves in Users (name, role, project, language, active; email and phone once M16 Task 5 ships).
2. **Raseed assists when the managers ask**, in writing, from a MANAGEMENT user's address on record: an export of one
   user's data, or the de-identification of one user. Raseed does not act on a user's own request against the company's
   wishes without counsel's advice.
3. **A request about Raseed's own processing** (a signup owner about their account and billing, a platform admin, a
   visitor, someone emailed by Raseed) is Raseed's to decide, after the identity check.
4. **Anything else** (a request for another person's data, a law-enforcement request, a dispute between a company and
   its user): stop and ask the owner; the owner asks counsel.

## Intake

- Requests arrive at **`info@raseedstock.com`** (the ImprovMX alias that forwards to the owner's mailbox;
  `docs/DEPLOY-RAILWAY.md`). A request sent elsewhere (WhatsApp, `security@`, a support thread) is moved there: reply
  asking the person to write to `info@` from the address on their account.
- On the day it arrives, add a row to the request log (below) with status `received`, and acknowledge it.

## Identity check

Never export or de-identify on an unverified request. One of:

- **Through the company (the usual path):** the request comes from, or is confirmed by, a MANAGEMENT user of that
  company, writing from the email address on their account (check it: `privacy:user-export <their address>` must show a
  MANAGEMENT user of that company). The manager confirms which user it is about.
- **The person themselves (Raseed's own processing):** they write from the email address on the account. If they no
  longer have that mailbox, ask for something only the account holder knows (the company name and the phone on the
  account) **and** a confirmation from the company's managers; if neither is possible, ask the owner.
- Who receives an export: for a request routed through the company (O4), the MANAGEMENT user who asked, at the address
  on their account (the company decides what to pass to its employee); for a request about Raseed's own processing, the
  person, at the address on their account. Never any other address. Whether a manager-requested export should instead go
  to the employee directly is an open question for the owner.

## Access: export one person's data

```bash
railway ssh --service api -- node dist/scripts/privacy-user-export.js <email|userId> > export-<date>.json
```

Locally or on staging: `pnpm --filter @raseed/api privacy:user-export <email|userId> > export.json`.

- The JSON goes to stdout and everything else to stderr: nothing is written in the container (M16-c), so redirect it to
  a file **on your machine**. Check it parses before sending: `jq . export-<date>.json > /dev/null`.
- Each export is recorded in the platform trail (`/platform/audit`) as `PERSONAL_DATA_EXPORTED`, with the company and
  user ids (or the platform admin's id) and never the email or name, before any JSON is printed (M19, D-181). If that
  write fails, nothing is printed: the file is left empty, stderr says `nothing was exported: the audit row could not
  be written`, and the command exits 1. Rerun it once the platform database is reachable; an unknown person writes no row.
- It finds the user in whichever company holds the address or id, and, if the same address is a platform admin, that
  admin too. What it holds (an allowlist, `scripts/privacy-user-export.ts`): the user's account fields (no password
  hash, session version or device token; with the Terms and Privacy versions accepted and when, `termsVersion`,
  `termsAcceptedAt` and `privacyVersion`, written at signup only while a version is published, D-134), their terms acceptances
  (version, method, time and the IP kept as proof), their terms-banner state and the terms emails sent to them (D-161), whether two-step sign-in is on (no secret), the times of reset and
  verification links (no link), the audit rows they made or that are about them (with IP and device, except on a row another
  user made; the old and new values only on the rows about them), their offline commands, and the ids and dates of the movements, transfers, edit
  requests, imports, asset assignments and payments they recorded.
- One exception to "ids and dates only" on the rows they made (M18, D-168): a subscription cancel they made carries
  `cancellation: { reason, note }`, the reason code and the note they typed, picked by name from the audit row. The note
  is free text kept for good in the append-only trail, the one copy that can never be erased, so it is always exported.
- Send it encrypted (a password-protected zip with the password sent another way) to the verified address, then
  delete your local copy and record the date sent in the log.
- A company-wide export (all of a company's data) is a different thing: the one export the platform console serves to
  a CANCELLED or READ_ONLY company (D-053, D-149).

## Correction

- Name, role, project, language and active: the company's managers do it in Users.
- Email and phone (M16 Task 5, Ruling M16-h): a manager corrects ANOTHER user's in the same Users edit form. An email
  change clears the verification, mails a fresh link to the new address and a notice to the old one, and spends any
  open password-reset link; the audit row `USER_UPDATED` names the field (`contactChanged`), never the value.
  `companies.signupEmailKey` never changes (D-095). A manager cannot change their OWN email or phone there (403
  SELF_CHANGE: the route asks for no password): another manager of the company does it, or, for a company with one
  manager, the operator runs `tenant:correct-email` after the identity check (M17-g), recorded in the log:
  `pnpm --filter @raseed/api tenant:correct-email --company <uuid> --user <uuid> (--email <new> | --phone <+E.164>)`
  (production: `node dist/scripts/tenant-correct-email.js` with the same flags). It is a dry run until `--execute`, and
  the dry run runs every check and the update itself, then rolls back. It refuses when the company has another active
  MANAGEMENT user (they correct it in Users), the user is unknown, inactive or de-identified, the new email is a
  disposable domain or the same as now, or any user of any company holds the contact. `--execute` does what the in-app
  change does (clears the verification, ends the user's sessions, spends the open reset links, mails the verification
  link to the new address and a notice to the old one) and audits `USER_UPDATED { contactChanged, via: 'cli' }` with no
  actor. `signupEmailKey` never changes (D-095), so a later data export goes to the signup owner's current address
  once it is verified again: have the person open the verification link first.
- A platform admin's own details: `docs/runbooks/platform-mfa.md` and the admin CLIs.

## Erasure: de-identify one user

This is de-identification, not anonymisation in the legal sense (D-147): the records stay personal data, because the
company can usually tell who the user was, and the company, as controller, decides what is kept. Tell the requester so.
For Raseed's own controller data, an erasure request is answered within 14 days (reg 12(3)).

A user is never deleted: movements, transfers, edit requests, imports, asset assignments, payments and offline commands
point at them, and the audit trail keeps their id (O4). Erasure replaces what identifies the person.

```bash
railway ssh --service api -- node dist/scripts/privacy-anonymise-user.js <userId>            # dry run: the checks and the plan
railway ssh --service api -- node dist/scripts/privacy-anonymise-user.js <userId> --execute  # does it
```

Find the user id with an export by email (`tenantUser.user.id`); the managers confirm it is the right person. The
lookup opens one tenant transaction per company until it finds the user (carry D5, accepted): RLS keeps a transaction to
one company, and at today's size that is seconds. Revisit it if the company count reaches the thousands.

The dry run prints counts, never text: the rows of text the person wrote that `--execute` would change (per column), the
import jobs they uploaded or committed, the movements written by imports they uploaded or committed, and how many rows of other
people's text hold their name (below). Give the counts to the
managers with the plan.

What `--execute` does, in one transaction (`scripts/privacy-anonymise-user.ts`):
- the name becomes `Former user #<n>` (n counts the company's earlier de-identifications: #1, #2, …); email, phone, the
  last sign-in details, the active device and the email-verified date are cleared; the user is deactivated (the seat
  is freed); two-step sign-in is removed; the password is replaced by one nobody knows; every session ends;
- the user's authenticator row, password-reset links and email-verification links are deleted;
- **the IP address on their terms acceptances** (`terms_acceptances.ip`, M17c C5, D-161) is set to NULL; the acceptance rows
  stay as the proof of which version was accepted, when and how (the dry run counts the IPs);
- **the free text the person wrote** (owner ruling O4, D-147; M17) is cleared, found by who wrote each column (one row
  can hold two people's text):
  - set to empty (NULL): a movement's return note, a transfer's note (the dispatcher's) and cancel reason (the
    canceller's), an edit request's decision note (the decider's), an asset assignment's issue notes (the issuer's) and
    return notes (the returner's);
  - replaced by `[removed: de-identified]`, where the record needs some text: a movement's reason (an adjustment or a
    void must have one), an edit request's reason, the `reason`, `notes` and `returnNote` of a proposed correction,
    and the values of the company's **text** custom fields on the person's movements and proposed corrections
    (number, date and pick-list values stay);
  - a movement written when a request was approved (the void, the replacement or the approved issue) holds the
    **requester's** text, though it carries the approver's id: it is cleared with the requester, never with the
    approver. Direct corrections, transfer-cancel voids and import-undo voids are their recorder's;
- a `USER_ANONYMISED` row goes into the company's audit log (no actor, no old value; the counts above, never text).

Stock on hand, valuation and every report total are unchanged: none of these columns feeds a cost or a value.

A movement's document number, supplier, block, floor, apartment and element are kept on purpose: they are the
company's record of the stock (where it went, where it came from), not the person's notes.

Users de-identified before M17 (staging only; no production erasure ran) cannot be re-run to clear their text: the CLI
refuses a user who is already de-identified. Their notes stay until the company is deleted.

The company's reports, item cards and audit log keep working and show `Former user #<n>` where the name was.

It refuses, changing nothing:
- a user already de-identified;
- the **last active manager** of a company in use (trial, active or grace): the company must name another manager first.
  For a READ_ONLY company, only with `--company-deleted-next`;
- the **signup owner** (their signup address is also the company's trial-abuse key, `signupEmailKey`, D-095, which goes
  only with the company) unless `--company-deleted-next`: pass it only when the company itself is deleted next
  (`docs/runbooks/tenant-deletion.md`; that deletion still needs its own retention rule and the owner's go). The signup
  owner is the user whose address matches the key or the company's first user, even after an address change or a
  demotion. With the flag, the CLI prints a reminder that the company and the key remain until `tenant:delete` runs:
  record it in the request log.

What it does not erase (tell the requester):
- Attachments such as receipt photos with signatures, and application logs, are not cleared; backups clear as they
  rotate.
- **Earlier audit rows keep the old values they recorded** (for example "user created: <name>", the copies of a reason
  in "movement created", "movement voided", "movement corrected", "edit request created", "transfer cancelled" and
  "import undone", and the decision note in "edit request approved" and "edit request rejected"). The audit trail
  is append-only (D-136) and is not rewritten pending counsel (audit-15 owner question 6: legal-obligation or
  legitimate-interest grounds).
- **The person's import files are kept** (`import_jobs.rows`: the company's spreadsheet, not the person's own text). The
  dry run lists the person's import jobs by id. The customer may ask for those jobs' rows to be cleared; that is a
  separate request, decided by the managers.
- **Text with no author on record** (item and asset notes, item custom fields, project pick lists) cannot be attributed
  and is not touched.
- **Movements an import wrote are kept** (their reason, return note and custom fields come from the company's
  spreadsheet, like the import file). The dry run counts those of the imports the person uploaded or committed.
- Free text other users typed (a supervisor's name on a movement, an asset handed to a named person) is the company's
  data. The dry run counts the rows whose supervisor or custodian equals the person's former name (ignoring case); it
  never changes them. Give the counts to the managers, who edit them where the product allows.
- **Cancellation notes are kept** (M18, owner answer Q1 = A, D-168). A manager who cancels the subscription may add a
  short note (at most 300 characters, with a "do not include personal details" hint). It is stored in the
  SUBSCRIPTION_CANCELLED audit row, which is append-only, so it cannot be cleared. The dry run counts the person's notes
  ("cancellation notes they wrote in the audit trail") and never prints or changes them. Tell the requester they exist
  and are kept with the audit trail (as the copies above, pending counsel question 6); `privacy:user-export` gives them
  the text.
- Copies outside the database age out on their own schedule: backups (up to 400 days), Railway logs (7 days) and Sentry (30 days)
  (see `docs/privacy/data-inventory.md`), Resend (30 days) and Paystack (by its policy), and the app on the person's own phone (at the next sign-out).
- A signup owner de-identified with `--company-deleted-next`: the company's `signupEmailKey` holds their signup address
  until `tenant:delete` runs.

**A de-identified user cannot be reused by the company (M16 final review M1, refused since M17).** The app refuses a new
email, phone or name on `Former user #<n>`, reactivating it and issuing it a temporary password (`USER_DE_IDENTIFIED`), so
the erased person's history never becomes a new person's account (`docs/THREAT-MODEL.md` section 11). A manager may still
change its role or project. If the same person, or anyone else, needs access again, a manager adds them as a new user.

**A restore undoes an erasure.** A full restore (`docs/runbooks/restore.md` A or B) from a backup taken before the
de-identification brings the person's details back. The restore runbook re-runs every erasure the request log records after
the backup's time, after the deletion register ("The rules, always"); that is why the log must hold the exact command
(below). A re-run on a user who is already de-identified is refused before anything is written (the CLI finds the
`USER_ANONYMISED` audit row), so re-running is safe. A correction (email or phone) is reverted the same way; re-apply
it from its row in the log.

## Request log

Kept by the owner outside the database (the same place as the deletion register), one row per request. No copy of the
export or of identity documents goes in it.

For an erasure, **Command run** must hold the user id, every flag and the UTC time it ran, for example
`2026-12-15T09:40Z privacy-anonymise-user.js <userId> --execute --company-deleted-next`: a restore from an older backup
re-runs exactly that, for every erasure after the backup's time (`docs/runbooks/restore.md`, "The rules, always").

| Received | Channel | Requester (as written) | Company | Kind (access, correction, erasure, other) | Routed to managers on | Identity checked (how, by whom) | Decision (who) | Done on | Command run (ids, flags, UTC time; no names) | Answered on | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|

Statuses in order: received, acknowledged, routed, verified, done or refused (with the reason), answered.
