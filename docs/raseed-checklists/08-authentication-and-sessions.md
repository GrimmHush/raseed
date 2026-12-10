# 08 Authentication and Sessions

## Passwords [v1]
- [ ] argon2id with parameters tuned to roughly 250 to 500ms on production hardware
- [ ] Minimum length 8 (12 recommended for MANAGEMENT); no composition rules; maximum length at least 64
- [ ] Checked against breached-password list (HIBP k-anonymity API or local top list)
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
- [ ] Login events audited (success, failure, lockout) with IP and device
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
- [ ] Recovery codes generated and stored hashed
- [ ] Passkeys (WebAuthn) considered for a later version

## CSRF and cookies [v1]
- [ ] CSRF protection on cookie-authenticated endpoints (refresh, logout): SameSite plus a double-submit or custom header check
- [ ] Cookies: `Secure`, `HttpOnly`, `SameSite=Lax` or `Strict`, `__Host-` prefix where possible

## Platform admin
- [ ] Separate admin auth with mandatory 2FA, IP allowlist if practical
- [ ] Impersonation (if added) requires a reason, is time-limited, visible to the tenant in the audit log

## Verify before done
- [ ] Test suite covers: wrong password, lockout, token expiry, refresh rotation, refresh reuse detection, SESSION_REPLACED, reset flow, invite expiry
- [x] Tests cover self password change and the forced first-login change of a temporary password *(added 2026-12-10, partner feedback)*
  - M8 evidence: `test/password-change.e2e-spec.ts`, `test/password-gate.e2e-spec.ts`, `test/password-reset.e2e-spec.ts`, `offline/syncPasswordGate.test.ts`, `ChangePassword.test.tsx`, browser `e2e/m8-partner-feedback.spec.ts` (a) and `e2e/m1-flow.spec.ts` (through the change screen).
- [ ] Manual check: access token absent from localStorage and sessionStorage
- [ ] Cookie attributes screenshot from DevTools
- [ ] Rate limit test output
