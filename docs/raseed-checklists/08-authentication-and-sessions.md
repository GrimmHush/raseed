# 08 Authentication and Sessions

## Passwords [v1]
- [ ] argon2id with parameters tuned to roughly 250 to 500ms on production hardware
- [ ] Minimum length 8 (12 recommended for MANAGEMENT); no composition rules; maximum length at least 64
- [x] Checked against breached-password list (HIBP k-anonymity API or local top list)
  - M10 evidence (`2ccf0d2`, D-089, Ruling M10-f): `src/auth/breached-password/` asks the HIBP range API with a 5-character SHA-1 prefix and `Add-Padding`; a hit refuses with 400 `PASSWORD_BREACHED` on signup, change, reset and platform-admin creation, never on login, never for server-generated temporary passwords. Fail-open with a 3 s timeout (one `warn` line, no password or hash). `BREACHED_PASSWORD_CHECK` defaults to `hibp` in production. Tests: `test/breached-password.e2e-spec.ts` (only the prefix is sent; fail-open; login never asks), `breached-password.checker.test.ts`. Existing passwords are not re-checked.
- [ ] Passwords never logged, never returned, never in error messages
- [ ] Constant-time comparison for any token or secret
- [x] Every user can change their own password (current password required); other sessions invalidated and the user notified *(added 2026-12-10, partner feedback)*
  - M8 evidence (`991e193`, `d58f828`, `ae0d605`, `6c40385`, D-076): `POST /auth/change-password` requires the current password and bumps `sessionVersion`. Other devices get `SESSION_REPLACED`, and this one gets fresh tokens. The screen warns «سيُسجَّل خروج حسابك من الأجهزة الأخرى.». A user with an email also gets the "password changed" email (final review I3; fire-and-forget, never the password), and any outstanding reset link dies with the change (I1). A request still in flight with the old token no longer signs out or re-flags the new session (I2). Tests: `test/password-change.e2e-spec.ts` (the fake provider records exactly one email; a phone-only user gets none), `ChangePassword.test.tsx`, `AuthProvider.test.tsx`.
- [x] A temporary password issued by MANAGEMENT must be changed at first login (`mustChangePassword`): the API refuses other routes until it is changed *(added 2026-12-10, partner feedback)*
  - M8 evidence (`991e193`, `267870a`, `d58f828`, D-074): `users.mustChangePassword`. `TenantSessionCheck.verify` refuses with 403 `PASSWORD_CHANGE_REQUIRED` outside 4 allowlisted routes. Tests: `test/password-gate.e2e-spec.ts` (route inventory), `test/password-change.e2e-spec.ts`, `App.test.tsx` redirects, browser `m8-partner-feedback.spec.ts` (a).

## Login [v1]
- [ ] Login with email or phone; phone normalized to E.164 (+254...)
- [ ] Generic error ("Invalid credentials") without revealing whether the account exists
- [ ] Rate limiting per IP and per account with progressive delay; temporary lockout with notification
  - M10 evidence, partly done (`db5fd64`, `069e93a`, `24a07f2`, D-085, D-086, Ruling M10-d): the per-IP buckets now live in Postgres and are shared by every instance (`test/pg-throttler-storage.e2e-spec.ts`, `test/auth-throttle.e2e-spec.ts`). A per-account limit of 10 failures per 15 minutes answers 429 `RATE_LIMITED` for known and unknown identifiers alike, reserved before the verify so a parallel burst cannot outrun it, with no plaintext identifier in the key (`test/auth-account-lock.e2e-spec.ts`, `account-lock.service.test.ts`). **Still open:** the delay is a fixed window, not progressive, and nobody is notified of a lockout.
- [ ] Login events audited (success, failure, lockout) with IP and device
  - M10 evidence, platform admins only (`0c49259`, D-087): sign-in, failed sign-in and MFA events are rows in `platform_audit_logs` with the IP and request id (`test/platform-audit.e2e-spec.ts`). A lockout (429) writes no row. **Still open:** tenant-user login events were not changed in M10.
- [ ] Inactive users and users of archived projects cannot log in

## Tokens [v1]
- [ ] Short-lived JWT access token (5 to 15 minutes), signed with an asymmetric key (EdDSA or RS256) or a strong HMAC secret, with `iss`, `aud`, `exp`, `sub`, `companyId`, `sessionVersion`
- [ ] Algorithm pinned on verification (no `alg: none`, no algorithm confusion)
- [ ] Access token kept in memory, not localStorage
- [ ] Refresh token in an httpOnly, Secure, SameSite cookie scoped to the refresh path
- [ ] Refresh tokens either rotated with reuse detection and stored hashed server-side, or (current design) stateless and revoked through `sessionVersion`; the chosen trade-off recorded in DECISIONS
- [ ] Key rotation procedure documented

## Single active device [v1]
- [ ] Login increments `sessionVersion` and binds `activeDeviceId`
- [ ] Every request checks `sessionVersion`; stale returns `SESSION_REPLACED`
- [ ] Old device shows a clear translated message and keeps its outbox
- [ ] Device ID generated once per install and stored durably
- [ ] Abuse case considered: users fighting over one account show up in the audit log; MANAGEMENT can see last login device per user

## Password reset and account recovery [v1]
- [ ] Reset via email link or SMS/WhatsApp OTP for phone-only users **[owner: SMS/WhatsApp provider]**
- [ ] Reset tokens single-use, short expiry (15 to 30 minutes), stored hashed
- [ ] Same response whether or not the account exists
- [ ] Reset invalidates all sessions (increments `sessionVersion`)
- [x] User notified when password changes
  - M8 evidence (`f7377e4`, `ae0d605`, D-076): the "password changed" email (EN/AR, `passwordChangedEmail`) goes out after a reset through a link and after a self-service change, to users with an email, after the commit and never awaited. Tests: `test/password-reset.e2e-spec.ts`, `test/password-change.e2e-spec.ts`. A MANAGEMENT reset sends none: the manager hands the temporary password over in person, and most site staff have no email. A live send waits on the provider (Q7).
- [ ] MANAGEMENT can reset a storekeeper's password (audited), since many site staff will lack email
- [ ] Email provider: Resend (free tier, 3,000 emails/month), sending from the product domain with SPF/DKIM/DMARC *(added 2026-12-10, partner feedback)*
  - M8 evidence (`f7377e4`, D-075): the `EMAIL_PROVIDER=fake|resend|unset` seam and `ResendEmailProvider` are built; production refuses `fake`. Still open **[owner]**: the domain (Q7), SPF/DKIM/DMARC in Resend, and a live send.
- [x] User manual has a section on recovering a forgotten password and changing the temporary password after first login *(added 2026-12-10, partner feedback)*
  - M8 evidence (Task 14, git-ignored `out/manual/`): chapter 3 «كلمة المرور: التغيير والاستعادة» covers the first sign-in change, a change at any time and a forgotten password. Chapter 4 covers MANAGEMENT's reset. Fresh screenshots 44–49.

## Invitations
- [ ] Invite links single-use, expiring, bound to company, project, and role
- [ ] Seat limit checked at invite acceptance, not only at invite creation

## Two-factor authentication
- [ ] TOTP 2FA available for all users, strongly encouraged for MANAGEMENT and required for platform admin
  - M10 evidence, platform admins done, **TENANT USERS STILL OPEN** (`ead42a1`, `1c834b3`, `dd47624`, `ed503b4`, `eebb7b8`, `13f3000`, D-088, Rulings M10-a to M10-c): TOTP is mandatory for platform admins, enrolled at the next sign-in. Tests: `test/platform-mfa.e2e-spec.ts` (enrolment, replay, parallel races, shared budget, CLI reset as a real process, no secret in the logs), `src/platform/mfa/*.test.ts`, `PlatformMfa.test.tsx`, browser `e2e/platform-mfa.spec.ts`. Tenant-user TOTP is deferred to a later milestone: it touches offline login and the single active device rule (M10-a).
- [x] Recovery codes generated and stored hashed (platform admins only)
  - M10 evidence, platform admins (`ead42a1`, `dd47624`, D-088): 10 single-use codes at enrolment, shown once, stored as sha256, spent by one conditional UPDATE (case and hyphen ignored). Tests: `src/platform/mfa/recovery-codes.test.ts`, `test/platform-mfa.e2e-spec.ts` ("recovery codes": once only; two parallel spends of one code let exactly one through). Tenant users have no recovery codes because they have no 2FA yet.
- [ ] Passkeys (WebAuthn) considered for a later version

## CSRF and cookies [v1]
- [ ] CSRF protection on cookie-authenticated endpoints (refresh, logout): SameSite plus a double-submit or custom header check
- [ ] Cookies: `Secure`, `HttpOnly`, `SameSite=Lax` or `Strict`, `__Host-` prefix where possible

## Platform admin
- [x] Separate admin auth with mandatory 2FA, IP allowlist if practical
  - M10 evidence (`dd47624`, `eebb7b8`, D-088): `POST /platform/auth/login` never returns a token; the sign-in finishes at `/platform/auth/mfa/enroll/confirm` or `/mfa/verify` with a TOTP or recovery code (`test/platform-mfa.e2e-spec.ts`; the web console `PlatformMfa.tsx`). The authenticator secret is AES-256-GCM under `PLATFORM_MFA_KEY`, and production refuses to boot without it (`src/config/env.test.ts`, `test/boot-guard.e2e-spec.ts`). Lost device: a recovery code, or `platform:reset-mfa` (`docs/runbooks/platform-mfa.md`). **No IP allowlist:** not built, judged not practical (two admins on changing addresses, and a wrong list would lock the owners out of production), which is what the "if practical" clause allows.
- [ ] Impersonation (if added) requires a reason, is time-limited, visible to the tenant in the audit log

## Verify before done
- [ ] Test suite covers: wrong password, lockout, token expiry, refresh rotation, refresh reuse detection, SESSION_REPLACED, reset flow, invite expiry
- [x] Tests cover self password change and the forced first-login change of a temporary password *(added 2026-12-10, partner feedback)*
  - M8 evidence: `test/password-change.e2e-spec.ts`, `test/password-gate.e2e-spec.ts`, `test/password-reset.e2e-spec.ts`, `offline/syncPasswordGate.test.ts`, `ChangePassword.test.tsx`, browser `e2e/m8-partner-feedback.spec.ts` (a) and `e2e/m1-flow.spec.ts` (through the change screen).
- [ ] Manual check: access token absent from localStorage and sessionStorage
- [ ] Cookie attributes screenshot from DevTools
- [ ] Rate limit test output
  - M10 note: the specs that produce it are `test/auth-throttle.e2e-spec.ts`, `test/auth-account-lock.e2e-spec.ts` and `test/pg-throttler-storage.e2e-spec.ts`; their CI output is the evidence once the branch runs. Not ticked until that run is attached.
