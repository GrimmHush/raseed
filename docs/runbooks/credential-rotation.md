# Runbook: rotate a credential

Use this on a schedule, when a person with access leaves, or at once on any suspicion of exposure (a
secret in a log, a screenshot, a chat, a laptop that was lost).

**General rules**
- Set Railway variables with the CLI and pipe the value in, so it never lands in a command line or shell
  history: `printf '%s' "$NEW" | railway variable set NAME --stdin --service <service>`. Or use the dashboard
  and press **Deploy** on the "N changes" bar (`docs/DEPLOY-RAILWAY.md` section 11: dashboard edits stay
  staged until then).
- Generate with `openssl rand -hex 24` (passwords) or `openssl rand -base64 48` (JWT secrets).
- Never write the value in a commit, a ticket or a chat. Keep it where the other secrets live. The owner has no
  password manager: they are files under the git-ignored `out/` (`docs/AGENT-HANDOVER.md` §1, "Where the secrets
  live"). A real password manager is still recommended.
- After each rotation: `curl -s https://raseedstock.com/api/health/ready`, sign in, and watch Sentry for ten
  minutes.

## Database roles (`raseed_owner`, `raseed_app`, `raseed_auth`, `raseed_platform`)

A role that exists keeps its password (`docker/provision-roles.sql` never resets it). Rotate in two steps:
1. As the Postgres superuser: `ALTER ROLE raseed_app WITH PASSWORD '<new>';` (psql through the TCP proxy or
   a Railway Postgres shell; the new value is typed, not in history).
2. Update the matching variable (`DATABASE_URL`, `AUTH_DATABASE_URL`, `PLATFORM_DATABASE_URL`,
   `MIGRATION_DATABASE_URL`) to the new password and redeploy `api`. Between the two steps the old URL
   fails, so do them back to back.

## `raseed_backup` (offsite backups)

`ALTER ROLE raseed_backup WITH PASSWORD '<new>';`, then update `BACKUP_DATABASE_URL` on the backup cron
service. The role is BYPASSRLS and reads every tenant's rows (D-082), so treat its URL like the superuser's.
It must never appear on `api`, and the boot guard refuses it there. Run the service once by hand
(redeploy the service in Railway, which runs it) and check the heartbeat goes green.

## JWT secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `PLATFORM_JWT_SECRET`)

Rotating any of them signs the affected users out: every session with a token signed by the old secret
answers 401. That is the point after a leak. All three must stay different and 32+ characters. Rotate all
three at once on `api`, redeploy, and warn users to sign in again. Offline queues survive: entries stay on the
phone and send after sign-in as the same user. The synthetic check signs in each run, so it recovers on
its own.

## `PLATFORM_MFA_KEY` (platform admin authenticators)

The key (base64 of 32 random bytes) encrypts every platform admin's authenticator secret (D-088). It is a
**recovery secret**: store it the way you store the age key (`out/railway/platform-mfa-key.txt`, with an
offline copy). **Losing it, or rotating it, makes every stored authenticator secret unreadable, so every admin
must be reset and enrol again.** The recovery codes are stored
hashed and do not use the key, but the authenticator's own codes no longer verify, so reset each admin.

1. Generate: `openssl rand -base64 32`. Save it in `out/railway/platform-mfa-key.txt` before setting it.
2. Set `PLATFORM_MFA_KEY` on `api` (`printf '%s' "$NEW" | railway variable set PLATFORM_MFA_KEY --stdin --service api`)
   and redeploy. The boot guard refuses a missing, wrong-length or development-placeholder key in production.
3. For each admin: `railway ssh --service api -- node dist/scripts/reset-platform-mfa.js --email <email>`, then
   the admin signs in, enrols a new authenticator and stores the new recovery codes
   (`docs/runbooks/platform-mfa.md`). Until then that admin cannot reach the console.
4. Do it for **both** admins in one sitting, so the owner is never locked out of the console.

Rotate on suspicion of exposure (a leaked key alone does not open the console: it is the second step, but it
lets someone holding the database decrypt the secrets and compute codes). There is no scheduled rotation.

## `TENANT_MFA_KEY` (tenant users' authenticators)

The key (base64 of 32 random bytes, different from `PLATFORM_MFA_KEY`) encrypts every tenant user's authenticator
secret (D-110). Each stored secret names the key it was written under, so **a rotation needs no reset**: the old key
stays readable as `TENANT_MFA_KEY_PREVIOUS` while users sign in.

1. Generate: `openssl rand -base64 32`. Save it in `out/railway/tenant-mfa-key.txt` (keep the old one until step 4).
2. On `api`, set `TENANT_MFA_KEY_PREVIOUS` to the **current** key and `TENANT_MFA_KEY` to the new one
   (`printf '%s' "$OLD" | railway variable set TENANT_MFA_KEY_PREVIOUS --stdin --service api`, then the same for
   `TENANT_MFA_KEY` with `$NEW`), and redeploy. The boot guard refuses the two being equal.
3. Each enrolled user's secret is re-encrypted under the new key at their next successful code. Leave the previous key
   set for at least as long as you want sign-ins to keep working without a reset (a month covers active users).
4. Remove `TENANT_MFA_KEY_PREVIOUS` and redeploy. Anyone who did not sign in with a code meanwhile gets
   `INTERNAL` on the code step: they use a recovery code, or a manager (or `tenant:reset-mfa`,
   `docs/runbooks/platform-mfa.md` section 6) resets them.

A stored secret written under a key that is neither `TENANT_MFA_KEY` nor `TENANT_MFA_KEY_PREVIOUS` (two rotations
inside one window, or the previous key dropped early) answers a 500 `INTERNAL` on that user's authenticator code, every
time (a recovery code still signs them in: it is hashed, not encrypted). The recovery is `tenant:reset-mfa` for that
user (section 6 of `docs/runbooks/platform-mfa.md`), or a MANAGEMENT colleague's reset; they then turn it on again
under the current key.
So never drop `TENANT_MFA_KEY_PREVIOUS` until every enrolled user has signed in with a code, or reset the rest.

**Losing the key** (not rotating it) makes every tenant authenticator unreadable: every enrolled user needs a
recovery code or a reset. Store it like the age key. Rotate on suspicion of exposure; there is no scheduled rotation.

## Paystack (`PAYSTACK_SECRET_KEY`)

1. Paystack dashboard, Settings, API Keys & Webhooks: roll or regenerate the secret key (the live key for
   production, `sk_test_` for staging).
2. Set `PAYSTACK_SECRET_KEY` on `api`, apply, redeploy. The same key signs API calls and verifies webhook
   signatures, so webhooks sent between the roll and the redeploy answer 401: replay them from the Paystack
   dashboard (Events) afterwards (`docs/runbooks/payment-outage.md`).

## Resend (`RESEND_API_KEY`)

Create a new `sending_access` key scoped to the sending domain in Resend, set `RESEND_API_KEY` on `api`,
redeploy, trigger a forgot-password for a test user and confirm the mail arrives, then delete the old key.

## Sentry

- **DSNs** (`SENTRY_DSN` on `api`, `VITE_SENTRY_DSN` on `web`) are public by design; they only let someone send
  events. If abused (spam events), disable the DSN key in the project settings, create a new one, update
  both variables, redeploy `api` and rebuild `web` (the DSN is baked into the web bundle at build time).
- **The org auth token** (`SENTRY_AUTH_TOKEN`, web build only, source-map upload) can write to the org:
  revoke it in Sentry (Settings, Developer Settings), create a new one, update the `web` build variable and
  rebuild. It is a Docker build argument, so it stays in the build stage's layers (D-079): revoke it
  promptly after any suspicion, and prefer a token with only the release and source-map scopes.

## Offsite bucket keys

Create a new access key scoped to the bucket in the provider, update `RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID`
and `RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY` on the backup service, run it once and check an object
appears under `daily/`, then revoke the old key.

## The age key pair (offsite backups)

The public key (`BACKUP_AGE_RECIPIENT`, starts `age1`) is on the backup service. The private key is
`out/backup/age-key.txt` on the owner's workstation plus the owner's offline copy (no password manager,
`docs/AGENT-HANDOVER.md` §1), and it decrypts every offsite backup. **Losing the private key makes every backup
unreadable. Leaking it lets anyone with bucket access read all tenants' data.**

- **Generate on the owner's own machine, offline:** `age-keygen -o age-key.txt`. It prints the public key
  (`# public key: age1...`). Keep the file as `out/backup/age-key.txt` and make the
  owner's offline copy, then delete any other copy.
- **Rotate:** generate a new pair, set `BACKUP_AGE_RECIPIENT` to the new public key. New backups use it. Old
  backups still need the OLD private key: keep it until the last backup encrypted to it has expired from the
  bucket (monthly objects live 400 days, so about 14 months). Record which key covers which dates next to
  the key files.
- **If the private key leaked:** treat every backup encrypted to it as exposed. Rotate the recipient at
  once, and decide with the owner whether to delete the old objects from the bucket.
