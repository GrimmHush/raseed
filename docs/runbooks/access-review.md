# Runbook: production access review

Owner: the owner. Written in M16 (2026-12-15, Task 8; checklist 15 line 40: "Access to production limited to named
people with 2FA; access reviewed quarterly"). The register below lists every account that can reach production data
or change what runs in production. Holders (owner, 2026-12-15): the owner alone holds every account below. The two-factor state and where recovery
codes are kept are **[owner]** to fill in.

## Every quarter

Put a recurring calendar entry on the first working day of January, April, July and October (**[owner]**: create
it). Then:

1. Open each console in the register and list who has access (members, collaborators, API keys).
2. For each person: are they still meant to have it? Remove anyone who is not, the same day.
3. Confirm two-factor sign-in is on for each person, and where its recovery codes are kept.
4. For API keys and tokens: is each still used, and scoped as narrowly as the provider allows? Rotate or delete the
   rest (`credential-rotation.md`).
5. Platform admins: list them (`platform-mfa.md`, "Listing and deactivating admins") and deactivate any who should no
   longer have access. TOTP is mandatory for every platform admin (D-088).
6. Fill in the review log at the end of this file, and commit it.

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
| Paystack | Payments; the secret key | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 |
| ImprovMX | Inbound mail routing for `info@` and `security@` | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Email" |
| The owner's Gmail | Every `info@` and `security@` message, privacy requests included; replies as both addresses | The owner | **[owner]** | **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Email" |
| WhatsApp support line +254 795 029 950 | Support conversations with tenants' owners | The owner | **[owner]** | n/a | `incident.md` §2 |
| Platform admins (the `/platform` console) | Every company's billing, the cancellation export, payments | The owner | Mandatory TOTP | Recovery codes per admin | D-053, D-088 |
| The secrets files under `out/` on the owner's machine | Database role passwords, the platform admin login, MFA keys, Sentry, Better Stack, R2 and Resend keys | The owner | n/a (the machine's own sign-in, **[owner]**) | n/a | `docs/AGENT-HANDOVER.md` §1 "Where the secrets live" |

**[owner]: where recovery codes live.** `docs/AGENT-HANDOVER.md` §1 says the owner has no password manager and keeps
secrets in files under `out/`, and `region-outage.md` ("Lost access to the Railway account"), `restore.md` B and `tenant-deletion.md` (step 6) now say
the same. Still open: decide where recovery codes and the registers are kept.

**Backup person: Mr Eid** (owner, 2026-12-15). He holds no account today, so if the owner is unreachable nothing in
production can be changed. Give him either his own access with 2FA to Railway, Cloudflare and GitHub, or sealed
printed recovery codes, and record which here (**[owner]**).

## Review log

| Date | Reviewer | Changes made (removed, added, rotated) | 2FA confirmed for every holder? |
|---|---|---|---|
