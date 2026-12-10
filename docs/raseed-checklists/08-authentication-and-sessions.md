# 08 Authentication and Sessions

## Passwords [v1]
- [ ] argon2id with parameters tuned to roughly 250 to 500ms on production hardware
- [ ] Minimum length 8 (12 recommended for MANAGEMENT); no composition rules; maximum length at least 64
- [ ] Checked against breached-password list (HIBP k-anonymity API or local top list)
- [ ] Passwords never logged, never returned, never in error messages
- [ ] Constant-time comparison for any token or secret
- [ ] Every user can change their own password (current password required); other sessions invalidated and the user notified *(added 2026-12-10, partner feedback)*
- [ ] A temporary password issued by MANAGEMENT must be changed at first login (`mustChangePassword`): the API refuses other routes until it is changed *(added 2026-12-10, partner feedback)*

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
- [ ] User notified when password changes
- [ ] MANAGEMENT can reset a storekeeper's password (audited), since many site staff will lack email
- [ ] Email provider: Resend (free tier, 3,000 emails/month), sending from the product domain with SPF/DKIM/DMARC *(added 2026-12-10, partner feedback)*
- [ ] User manual has a section on recovering a forgotten password and changing the temporary password after first login *(added 2026-12-10, partner feedback)*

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
- [ ] Tests cover self password change and the forced first-login change of a temporary password *(added 2026-12-10, partner feedback)*
- [ ] Manual check: access token absent from localStorage and sessionStorage
- [ ] Cookie attributes screenshot from DevTools
- [ ] Rate limit test output
