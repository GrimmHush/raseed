# Browser storage and cookies

Written in M16 (2026-12-15, Task 8; checklist 15 lines 48 and 49). What the Raseed app stores on a person's phone or
browser, why, and when it goes. Everything listed is strictly necessary for the app to work (signing in, the
language, working offline); nothing is used for tracking or advertising, and no third party stores anything.

Keep it current: a new cookie or storage key updates this file in the same commit.

## Cookies

One cookie, set by the API only (`apps/api/src/auth/refresh-cookie.ts`):

| Name | What | Attributes | Lifetime |
|---|---|---|---|
| `__Host-raseed_refresh` | The refresh token that keeps a user signed in | httpOnly, SameSite=Lax, Secure, path `/`, no domain | `JWT_REFRESH_TTL`, 30 days by default (`apps/api/src/config/env.ts`); cleared at sign-out |
| `raseed_rt` | The same token under its old name, written in parallel during the rename | As above | As above; written until the follow-up after 2027-01-13 (`TODO(2027-01-13, D-108)` in `refresh-cookie.ts`) |

The platform console sets no cookie and stores nothing: its token is held in memory only, and a reload means signing
in again (`apps/web/src/platform/platformClient.ts`).

## localStorage

| Key | What | When it goes | Source |
|---|---|---|---|
| `raseed.locale` | The chosen language | Kept | `apps/web/src/i18n/index.ts` |
| `raseed.theme` | Light, dark, or as the device (`light`, `dark`, `auto`) | Kept | `apps/web/src/theme/themeStore.ts`; D-226 |
| `raseed.deviceId` | A random device id that binds the session to this device (mirrored in IndexedDB) | Kept | `apps/web/src/auth/deviceId.ts` |
| `raseed.recent.<userId>.<projectId>` | The item picker's recent items | At sign-out | `apps/web/src/components/recentItems.ts`; `apps/web/src/offline/localUserState.ts` |
| `raseed.tags.<userId>.<projectId>` | The block, floor and element of the last issue | At sign-out | `apps/web/src/routes/movementTags.ts`; `localUserState.ts` |
| `raseed.mfaNudgeDismissed.<userId>` | When the "turn on two-step sign-in" reminder was dismissed (a time only) | Kept, so the dismissal lasts its 30 days | `localUserState.ts` (`MFA_NUDGE_PREFIX`); D-110 |
| `raseed.setupChecklistDismissed.<userId>` | The dashboard's setup checklist was hidden by this user (the value is `1`, nothing else) | Kept, so it stays hidden after the next sign-in | `apps/web/src/components/SetupChecklist.tsx` (`SETUP_DISMISS_PREFIX`); M18, D-173 |
| `raseed.tourSeen.<userId>` | This user finished or skipped the walkthrough (the value is `1`, nothing else) | Kept | `apps/web/src/tour/tourStore.ts`; D-225 |
| `raseed.graceBannerDismissed.<companyId>.<day>` | The grace banner was dismissed that day | Kept | `apps/web/src/components/SubscriptionBanner.tsx` |
| `raseed.installAsk` | When the app was first used on this browser, when the install card was dismissed, and whether the app was installed | Kept | `apps/web/src/pwa/installStore.ts`; D-224 |
| `raseed.seenAlerts.<userId>` | Which urgent alerts this user has dismissed or opened (short ids that name nothing) | Kept; ids of cleared alerts are dropped | `apps/web/src/offline/seenAlerts.ts`; D-223 |
| `raseed.syncLease` | Which browser tab runs sync (a lock between tabs) | Overwritten while the app runs | `apps/web/src/offline/sync.ts` (`LEASE_KEY`) |

## sessionStorage

| Key | What | Source |
|---|---|---|
| `raseed.chunkReload` | One automatic reload after a failed code download, so it is not repeated | `apps/web/src/lazyRoute.ts` |

## IndexedDB (`raseed`, `apps/web/src/offline/db.ts`)

| Store | What | When it goes |
|---|---|---|
| `session`, row `snapshot` | A snapshot of the signed-in user (id, name, role, language, home project) and company (id, name, language, zone, currency), plus the device id. Never a token | At sign-out (`clearSessionData` in `apps/web/src/offline/session.ts` deletes only this row) |
| `session`, row `deviceId` | The install's device id (`apps/web/src/auth/deviceId.ts`), mirrored in localStorage. Not a secret | Kept across sign-outs: sessions and queued commands are bound to the device |
| `session`, row `storagePersisted` | Whether the browser granted persistent storage (true or false) | Kept across sign-outs |
| `session`, row `logoutPending` | Set while a sign-out could not reach the server, so the next online start finishes it | Deleted once that sign-out completes |
| `session`, row `referenceGeneration` | A counter that marks the reference cache stale (D-046) | Kept across sign-outs |
| `reference` | The sync reference cache: company, projects, items, balances, transfers | At sign-out |
| `outbox` | Movements and other commands queued offline, each with the user's name; the payloads may hold free text such as a supervisor's or supplier's name | Kept per user across sign-outs until they sync, by design: "waiting for <name> to sign in" (D-046) |
| `issues` | Commands the server refused, for the user to review | Kept per user across sign-outs (D-046) |

## Cache Storage

The service worker precaches the app shell only (Workbox). There is no `runtimeCaching` in `apps/web/vite.config.ts`, so
no API data is cached there.

## Nothing third-party

- The Content Security Policy allows scripts from the app's own origin only (`script-src 'self'`) and connections to
  the app and Sentry's EU ingest only (`connect-src 'self' https://*.ingest.de.sentry.io`), in
  `apps/web/security-headers.ts`.
- There are no analytics or advertising scripts, on the landing page or in the app. The landing page is the
  signed-out `/` of the same app (`docs/LANDING-REDESIGN-CLOSEOUT.md`).
- So no consent banner is needed under the current design (checklist 15 line 49). Re-open this if a product analytics
  tool is added (checklist 22).
- The usage metrics of the platform console (M18, D-170 and D-172) are first-party counts computed on the server from
  rows the database already holds (`docs/analytics-events.md`). They put nothing on a device and send no event.

## What stays on a device after sign-out

- The queued commands and refused commands of a user who had not synced (`outbox`, `issues`): they wait for that user
  (D-046).
- The language, the device id and the dismissal times above.
- The `session` store's own rows: `deviceId`, `storagePersisted`, `referenceGeneration`, and `logoutPending` while a
  sign-out is still pending. None names the user.
- Everything else of the user (the snapshot, the reference cache, recent items and remembered tags) is cleared by
  `clearSessionData`.
