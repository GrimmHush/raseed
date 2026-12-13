# Runbook: platform-admin two-step sign-in (MFA)

Since M10 every platform admin signs in with a password **and** a 6-digit code from an authenticator app
(Google Authenticator, 1Password, Authy, Microsoft Authenticator, or any app that reads a TOTP QR code).
There is no way to switch this off (Rulings M10-a, M10-b). Tenant users have their own, optional two-step sign-in
since M14 (D-110); their lost-phone paths are in section 6.

## 1. Enrolling, right after the release

Enrolment happens at the next sign-in; nothing is pre-provisioned (Ruling M10-b). Until an admin has
enrolled, anyone who holds that admin's password could enrol first, so **the owner signs in and enrols
both admins as soon as the release is live.**

1. Go to `https://raseedstock.com/platform` and sign in with the email and password.
2. The console shows a QR code and the same secret as text, in groups of four. Scan the QR code with the
   authenticator app, or type the secret in.
3. Enter the 6-digit code the app shows. The console signs in and shows **ten recovery codes, once**.
4. Store the recovery codes **offline**, the way the backup `age` key is kept: printed or written down,
   in the same safe place, never in a chat, a ticket, an email or a cloud note. Each one works once.
5. Sign out and sign in again: this time the console asks only for a code. That proves the enrolment.

Each admin enrols their own device. Do not share one authenticator between two admins.

## 2. Signing in with a recovery code (phone lost or app wiped)

1. Sign in with the email and password as usual.
2. On the code screen choose **Use a recovery code** and type one of the ten (the hyphen and the case do
   not matter).
3. Before the console opens, it says how many codes are left (and, at 3 or fewer, advises the reset in
   section 3). Choose **Continue**. That code can never be used again.
4. Then reset the authenticator (section 3) and enrol the new device, which also issues ten fresh codes.
   Do not keep signing in on recovery codes.

## 3. Resetting an admin's MFA from the command line

Use this when an admin has lost both the device and the recovery codes, when the codes may have been seen
by someone else, or to **unlock an admin who is being kept locked out**. The reset also clears the admin's
failed sign-in count (Ruling R8): ten failures in 15 minutes, passwords and codes counted together, answer
"Too many attempts" until the window ends or this reset runs.

What the reset does:
- clears the authenticator secret, any enrolment in progress and every recovery code;
- ends every session the admin has (their tokens stop working at once);
- clears their failed sign-in count;
- with a password given (`PLATFORM_ADMIN_PASSWORD` or `--password-stdin`), also replaces the admin's password in the same statement (below);
- writes a `PLATFORM_MFA_RESET` row to the platform audit trail (no admin as actor, `via: cli`, the
  reset admin's id, and `passwordChanged`).

It needs production database access, so it runs only **with the owner's go**, by someone with Railway access.
In production the command runs in the api container, where every variable is already set and the
database is reachable on the private network (as `create-platform-admin`, `docs/DEPLOY-RAILWAY.md`
section 6, including the one-time `railway ssh` setup):

```bash
railway ssh --service api -- node dist/scripts/reset-platform-mfa.js --email ops@example.com
```

(`railway run pnpm --filter @raseed/api platform:reset-mfa --email ops@example.com` runs the same thing
from a workstation with production's variables, but the database URLs name the private host
`postgres.railway.internal`, which a workstation cannot reach; use `railway ssh`.)

On a local or staging stack: `pnpm --filter @raseed/api platform:reset-mfa --email ops@example.com`, or
`docker compose -f docker-compose.staging.yml -p raseed-staging run --rm --no-deps -T api node dist/scripts/reset-platform-mfa.js --email …`.

It prints `platform admin MFA reset: <email> (<id>)`. An unknown email exits 1 and changes nothing.

**A new password in the same reset.** Set `PLATFORM_ADMIN_PASSWORD` for that one command only, never as a
service variable (a variable left set would replace the password on every later reset), exactly as
`create-platform-admin` takes it: from the environment, never as an argument. The password must be 12 to 128
characters, and it gets the same breached-password check as `create-platform-admin` (production runs with
`BREACHED_PASSWORD_CHECK=hibp`). A password that is too short or found in a breach exits 1 with nothing
changed: not the password, not the authenticator, not the sessions. On success it prints `, password replaced`.

```bash
railway ssh --service api -- sh -c "PLATFORM_ADMIN_PASSWORD='…' node dist/scripts/reset-platform-mfa.js --email ops@example.com"
```

Locally or on staging: `PLATFORM_ADMIN_PASSWORD='…' pnpm --filter @raseed/api platform:reset-mfa --email …`. Hand
the new password to the admin out of band, and have them sign in and enrol at once.

Then the admin signs in with the password, is asked to enrol, and follows section 1 (new QR code, new
recovery codes, stored offline).

**If the reset was not asked for by the admin** (a takeover is suspected): replace the admin's password in
the same reset (`PLATFORM_ADMIN_PASSWORD`, above), check the platform audit trail (`/platform`, Audit) for
sign-ins and actions you do not recognise, and follow `docs/runbooks/incident.md`.

**Passwords from stdin.** `platform:create-admin` and `platform:reset-mfa` also take `--password-stdin`: they read
one line from stdin (the trailing newline is stripped) instead of the environment. That keeps the password out of
argv, shell history and `ps`. An empty line, a terminal on stdin, or `--password-stdin` together with
`PLATFORM_ADMIN_PASSWORD` is refused (exit 1, nothing changed); `PLATFORM_ADMIN_PASSWORD` alone still works
(Ruling M11-j). Locally:

```bash
printf '%s\n' "$PW" | pnpm --filter @raseed/api platform:reset-mfa --email ops@example.com --password-stdin
```

In production, pipe it into `railway ssh`, which keeps the password out of the remote command line (argv):

```bash
printf '%s\n' "$PW" | railway ssh --service api -- node dist/scripts/reset-platform-mfa.js --email ops@example.com --password-stdin
```

`railway ssh --help` describes `[COMMAND]...` as "Command to execute instead of starting an interactive shell"
and says nothing about stdin, so **check that stdin is forwarded before relying on it** (Railway docs/help do not
promise it). A harmless check with no secret: `printf 'x\n' | railway ssh --service api -- head -n 1` must print
`x`. If it prints nothing, or the command hangs, it does not forward stdin. Then open an interactive session and
read the password there without echo, so it still never appears in argv or history:

```bash
railway ssh --service api
# in the container shell:
read -rs PW && printf '%s\n' "$PW" | node dist/scripts/reset-platform-mfa.js --email ops@example.com --password-stdin; unset PW
```

The same two forms work for `create-platform-admin.js --email … --name … --password-stdin`.

**Listing and deactivating admins.** An admin who should no longer have access (someone who left, or an account
you cannot trust at all) is deactivated, not deleted: an admin with audit rows cannot be deleted (D-087). The
`platform:admin` command does it, **only with the owner's go**, in the api container as above:

```bash
railway ssh --service api -- node dist/scripts/platform-admin.js list
railway ssh --service api -- node dist/scripts/platform-admin.js deactivate --email ops@example.com
railway ssh --service api -- node dist/scripts/platform-admin.js reactivate --email ops@example.com
```

(Locally: `pnpm --filter @raseed/api platform:admin list`, and so on.)

- `list` prints each admin's id, email, active, MFA enrolled and created-at. It prints no hash, secret or code.
- `deactivate` marks the admin inactive and bumps `sessionVersion`, so every token they hold stops working at once;
  their next sign-in is refused and audited as failed. It **refuses the last active admin** (exit 1, nothing
  changed): create or reactivate another admin first (Ruling M11-j). An unknown email, or an admin already
  inactive, also exits 1.
- `reactivate` marks the admin active again and leaves their authenticator enrolment as it was. Follow it with a
  reset (above) if they must enrol a new device.
- Each change writes a `PLATFORM_ADMIN_DEACTIVATED` or `PLATFORM_ADMIN_REACTIVATED` row to the platform audit
  trail: no admin as actor, `via: cli`, and the target admin's id (never the email).

The M10 SQL step (a hand-written update of the admin row through `railway connect postgres`) is
retired; the command replaces it and adds the last-admin guard the SQL never had.

## 4. PLATFORM_MFA_KEY

The authenticator secrets are stored encrypted under `PLATFORM_MFA_KEY` (base64 of 32 random bytes; the API
refuses to boot in production without it). If the key is lost or rotated, no stored secret can be read
back, so every admin must be reset (section 3) and re-enrol. See `docs/runbooks/credential-rotation.md`.

## 5. Staging

`scripts/staging-smoke.sh` and the first run of `scripts/staging-up.sh` create a fresh platform admin and
run `pilot:load` with `PILOT_PLATFORM_ENROL=1`, so the loader enrols that throwaway admin through the API to
record the activation payments; it keeps neither the secret nor the recovery codes. To use that admin in the
staging console, reset it (section 3, staging command) and enrol your own device.

Without `PILOT_PLATFORM_ENROL=1` the loader never enrols: an un-enrolled admin stops it with
`PILOT_PLATFORM_MFA_ENROLL_REQUIRED` before any write. Never set it for a real admin, and never against
production: enrol in the console first and record the activation payments there.

## 6. Tenant users (M14, D-110)

Any tenant user may turn on two-step sign-in in Settings (optional). Their secrets are encrypted under
`TENANT_MFA_KEY`, not the platform key. When one loses the phone:

1. **A recovery code.** On the code screen, "use a recovery code". Each of the ten works once.
2. **A MANAGEMENT colleague.** Users, the person, "Reset two-step sign-in" (`POST /users/:id/mfa/reset`). It turns it
   off, signs the person out everywhere and emails them; they sign in with the password alone and can turn it on
   again. A manager cannot reset their own.
3. **The operator, when the person is the company's only MANAGEMENT user** (or every manager has lost theirs).
   Confirm who they are and which company out of band first (a call from a number you know, not just an email),
   and get the company id from the platform console (the company's page URL). Then:

```bash
railway ssh --service api -- node dist/scripts/reset-tenant-mfa.js --company <company uuid> --email owner@example.com
```

A phone-only owner (no email on the account) is found by phone instead, in E.164 form, exactly one of the two:
`node dist/scripts/reset-tenant-mfa.js --company <company uuid> --phone +254712345678`.

(Locally: `pnpm --filter @raseed/api tenant:reset-mfa --company <uuid> --email <email>` or `--phone <+E.164>`.)

It finds the user by email or phone **inside that company only** (one registered elsewhere is "no user"), turns
two-step sign-in off, bumps `sessionVersion` (every session ends), clears the failed sign-in count, and writes
`USER_MFA_RESET` to the company's audit log with no actor and `via: cli`. It does not touch the password and sends
no email. It exits 1, changing nothing, for an invalid company id, email or phone, both or neither given, an unknown user, or a user without
two-step sign-in. Tell the person to sign in with their password and turn it on again in Settings.
