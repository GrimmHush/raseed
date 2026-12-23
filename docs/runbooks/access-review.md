# Runbook: production access review

Owner: the owner. Written in M16 (2026-12-15, Task 8; checklist 15 line 40: "Access to production limited to named
people with 2FA; access reviewed quarterly"). The register below lists every account that can reach production data
or change what runs in production. Holders (owner, 2026-12-15): the owner holds every account below; Mr Eid, the backup person, has been given access
(which accounts: list them in the Holders column at the first review). Two-factor sign-in is the owner's choice per
account (owner, 2026-12-15); recommended on at least for Railway, GitHub, Cloudflare, Paddle and the Gmail, since
one stolen password there reaches every tenant's data or the deploy path.

## Every quarter

The calendar entry is the `access-review` row of `docs/operations-calendar.md` (imported once as an `.ics`; it starts
2027-01-01 and repeats every three months). Then:

1. Open each console in the register and list who has access (members, collaborators, API keys).
2. For each person: are they still meant to have it? Remove anyone who is not, the same day.
3. Confirm two-factor sign-in is on for each person, and where its recovery codes are kept.
4. For API keys and tokens: is each still used, and scoped as narrowly as the provider allows? Rotate or delete the
   rest (`credential-rotation.md`).
5. Platform admins: list them (`platform-mfa.md`, "Listing and deactivating admins") and deactivate any who should no
   longer have access. TOTP is mandatory for every platform admin (D-088).
6. Repository visibility (M18, D-163): `gh api repos/GrimmHush/raseed --jq '.private'`. The repository was public by
   mistake from 2026-11-19 to 2026-12-17 (`docs/incidents/2026-12-17-public-repository.md`), and is **public again
   by the owner's stated choice since 2026-12-17**: private broke the Actions billing (`docs/M18-CLOSEOUT.md`). So
   `false` is expected today. Check instead that nothing customer-identifying has been committed or written in an
   issue since the last review (`docs/runbooks/ops-review.md`, the public-repo rule). **Re-privatising is an owner
   item** (once Actions billing works on a private repository): `gh repo edit GrimmHush/raseed --visibility private
   --accept-visibility-change-consequences`, then update this step. If it prints `false` and the owner's choice has
   been withdrawn, make it private the same day.
7. Fill in the review log at the end of this file, and commit it.

Also do a review at once when someone with access leaves, changes role, or loses a device with recovery codes.

## The register

| Console or secret | What it reaches | Holders | 2FA on? | Recovery codes kept in | Source |
|---|---|---|---|---|---|
| Railway (project `raseed`) | Everything: the database, variables (every secret), deploys, logs, `railway ssh` | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1; `docs/DEPLOY-RAILWAY.md` |
| Cloudflare (R2 bucket `raseed-backups`) | The encrypted backups; the bucket keys | The owner | **[owner]** | **[owner]** | D-082; `docs/AGENT-HANDOVER.md` §1 |
| The `age` private key | Decrypts every backup | The owner: `out/backup/age-key.txt` and an offline copy | n/a | n/a | `docs/AGENT-HANDOVER.md` §1 "Where the secrets live"; `credential-rotation.md` "The age key pair" |
| Sentry (org `raseed-5y`) | Error events; the auth token | The owner | **[owner]** | **[owner]** | D-079; `docs/AGENT-HANDOVER.md` §1 |
| Better Stack | Monitors, heartbeats, the status page | The owner | **[owner]** | **[owner]** | `docs/runbooks/monitoring.md` |
| Resend | Outgoing email; sending keys | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Email" |
| Hostinger (DNS) | The domain's DNS: a change can redirect the site or the mail | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Email" |
| GitHub (`raseed` repository) | The code; pushing to `release` deploys to production | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1; `docs/OPERATIONS.md` §8 |
| Paddle (test and live accounts) | Payments, refunds, every subscription; the API keys | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 |
| ImprovMX | Inbound mail routing for `info@` and `security@` | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Email" |
| The owner's Gmail | Every `info@` and `security@` message, privacy requests included; replies as both addresses | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Email" |
| WhatsApp support line +254 795 029 950 | Support conversations with tenants' owners | The owner | **[owner]** | n/a | `incident.md` §2 |
| Platform admins (the `/platform` console) | Every company's billing, the cancellation export, payments | The owner | Mandatory TOTP | Recovery codes per admin | D-053, D-088 |
| The secrets files under `out/` on the owner's machine | Database role passwords, the platform admin login, MFA keys, Sentry, Better Stack, R2 and Resend keys | The owner | n/a (the machine's own sign-in, **[owner]**) | n/a | `docs/AGENT-HANDOVER.md` §1 "Where the secrets live" |

**Where recovery codes live (recommended, pending the owner).** `docs/AGENT-HANDOVER.md` §1 says the owner has no
password manager and keeps secrets in files under `out/`. Keep recovery codes off that laptop, so one lost or stolen
machine does not take both the passwords and the way back in: print each account's codes, seal them in two
envelopes, and keep one at the owner's home and one with Mr Eid. Re-print after any regeneration, and note the date
here. The `age` backup key's offline copy can share the envelopes.

**Backup person: Mr Eid** (owner, 2026-12-15). He has been given access (owner, 2026-12-15), so he can act on an
outage or a breach when the owner cannot be reached.

## Review log

| Date | Reviewer | Changes made (removed, added, rotated) | 2FA confirmed for every holder? |
|---|---|---|---|
