# 05 Devices, Browsers, and PWA Install

*M13 (2026-12-13, branch `m13-checklists-04-07`, record in `docs/M13-CLOSEOUT.md`): each done item carries a one-line evidence pointer. **[owner]** items need real devices and are listed under "Owed to you" in the close-out. Nothing here was run on a real phone: the install prompt and the iOS guide are covered by unit tests with synthetic events, and the manifest and build target by config tests. The audit this was built from is `.superpowers/sdd/2026-12-13-m13-checklists-04-07/audit-05.md`.*

## Devices
- [ ] Tested on a low-end Android (2 to 3GB RAM, Android 11+), a mid-range Android, an iPhone, a Windows laptop **[owner]**
  - The device matrix is the owner's run (close-out, "Owed to you").
- [x] Desktop/laptop is a first-class target (sidebar layout at 1024px and up, installable from Chrome/Edge); the manual and landing page say "Works on computer and phone from any browser" *(added 2026-12-10, partner feedback)*
  - M8 evidence: the manual says «يعمل على الكمبيوتر والهاتف من أي متصفح» in chapter 1 and in the install section (git-ignored `out/manual/`).
  - M13 evidence (`b00382e`): the landing page now says it under the hero body (`landing.hero.devices`: "Works on computer and phone, from any browser." / «يعمل على الكمبيوتر والهاتف من أي متصفح»).
- [ ] Usable at 360px width in portrait; landscape does not break **[owner]**
  - M12 scans every route at 320 px in axe, in both languages. A landscape check and a real 360 px phone are the owner's.
- [x] Inputs do not trigger iOS zoom (16px minimum font on inputs)
  - Evidence: `apps/web/src/components/ui/Input.tsx` uses `text-base` (16 px). The Imports file input is `text-sm` (it is a file picker, audit-05).
- [x] Safe-area insets respected (`env(safe-area-inset-*)`)
  - Evidence (`b00382e`, fix `e2073d6`): the inset is added to the top-edge elements only, the `AppShell` header and the `MobileDrawer` content (`pt-[calc(… + env(safe-area-inset-top))]`); the bottom inset is in `apps/web/src/index.css`. `UpdateBanner` was reverted to plain padding because it sits under the header, which already carries the inset. Looks right only on a real notched phone: owner.
- [x] `100dvh` instead of `100vh`
  - Evidence (`b00382e`, `e2073d6`, fallback `4242bb2`): `min-h-dvh`/`h-dvh` in the shell, `ChunkErrorBoundary`, `PageSkeleton`, `HomeGate`, `Landing` and the platform screens; the test `no min-h-screen or 100vh in src` (`apps/web/src/pwa/pwaConfig.test.ts`) bans `h-screen` and `vh` everywhere but the fallback. `dvh` needs Chrome 108, below the floor, so an `@supports not (height: 1dvh)` block in `index.css` gives each `dvh` utility its `vh` value there (test `every dvh utility in src has a vh fallback for browsers without dvh`; the built CSS carries both, D-102).
- [ ] On-screen keyboard does not hide the submit button or active field **[owner]**
  - M12's sticky Record button (Ruling R24) needs a check on a real Android keyboard.
- [ ] Readable in bright sunlight (contrast, no thin light-grey text) **[owner]**
  - M12 pinned WCAG AA contrast in a token table; sunlight is a field check.

## Browsers
- [ ] Chrome (Android, desktop), Safari (iOS, macOS), Edge, Firefox, Samsung Internet **[owner]**
  - The browser matrix is the owner's. The floor is declared (below) and CI runs Chromium only.
- [x] `browserslist` defined; Vite build target matches
  - Evidence (`b00382e`, `4242bb2`, D-102): `apps/web/package.json` `browserslist` (chrome and edge 92, firefox 98, safari and ios_saf 15.4, samsung 16) and `build.target` `['chrome92', 'edge92', 'firefox98', 'safari15.4', 'ios15.4']` in `apps/web/vite.config.ts`, both pinned by `apps/web/src/pwa/pwaConfig.test.ts` (`declares the browser floor, the same in build.target and browserslist`). Firefox 98 by Ruling F-2. esbuild does not polyfill, so the browser floor (`BROWSER_FLOOR_RULES` and `browserFloor()` in `eslint-shared.cjs`, used by `apps/web/eslint.config.mjs` and `packages/shared/eslint.config.mjs` since M18, D-164; it was `eslint-browser-floor.cjs`) fails the root `pnpm lint` on APIs above the floor (`Object.hasOwn`, `structuredClone` and others, Ruling F-1).
- [x] Features without full support (e.g. Background Sync on iOS) have fallbacks
  - Evidence: no Background Sync is used (no `SyncManager` in `apps/web/src`); the one-runner lock uses `navigator.locks` with a `localStorage` lease fallback (`apps/web/src/offline/sync.ts`); `storage.persist()` is feature-checked (`offline/session.ts`); `crypto.randomUUID` falls back to `getRandomValues` and `requestIdleCallback` is feature-checked. Checked against the floor in the final review (`4242bb2`): `dvh` falls back to `vh` below Chrome 108; native `<dialog>` is at the floor since it moved to Firefox 98 (Ruling F-2); `Object.hasOwn` was replaced (Ruling F-1). One progressive use has no fallback and needs none: `html:has(.entry-form)` scroll padding (Chrome 105), below which a focused field can sit behind the sticky bar until scrolled (D-102).

## PWA install
- [x] Web app manifest: name, short_name ("Raseed" / "رصيد"), icons (192, 512, maskable), `start_url`, `display: standalone`, `theme_color`, `background_color`, `lang`, `dir`
  - Open: the manifest is static, so `lang` is `en`, `dir` is `ltr` and the names are Latin only (a known limit, D-102). The rest is pinned in `pwaConfig.test.ts`.
  - 2026-12-18 audit: PARTIAL, unchanged: `vite.config.ts` manifest has name and short_name "Raseed", icons 192, 512 and maskable, `start_url` `/login`, `display` standalone, colours, `lang` en, `dir` ltr, shortcuts and `id`; missing: Arabic short_name «رصيد» (static manifest, D-102).
  - *2026-12-18 close-out: the static-manifest limit is in D-102's Consequences, not its subject. Missing: the Arabic short name «رصيد» and `lang`/`dir` for Arabic users. Built in M22 (an Arabic manifest swapped with the language, D-190).*
  - *2026-12-18 M22 (D-191): `apps/web/public/manifest-ar.webmanifest` (same `id` "/", `name` and `short_name` «رصيد», `lang` ar, `dir` rtl, Arabic shortcut names, the same icons and colours) is linked in place of the English manifest by `i18n/index.ts` `applyManifest`, called from `applyDocumentDirection` (so `initI18n` and `setLocale` both swap it). Pinned: `pwa/pwaConfig.test.ts` (`the Arabic manifest matches the English one except language fields`), `manifestLink.test.ts`, and a Caddy revalidate line (`security-headers.test.ts`). Limits recorded in D-191: an installed app keeps the name it had at install time; whether Chrome follows a changed manifest URL for an installed app is not verified; on a first Arabic load the link swaps only after JS runs.*
- [x] Custom install prompt for Android (`beforeinstallprompt`) shown at a sensible moment, not on first load
  - Evidence (`0d8ccd5`, fix `581659f`, D-104): `apps/web/src/pwa/installStore.ts` and `components/InstallBanner.tsx`. Shown after the first successful write of the session (any 2xx POST, PUT, PATCH or DELETE through `apiFetch` outside `/auth`, `/sync` and `/platform`, and not a language switch or a verification-email resend, final review M4; or a sync that applied commands), dismissible for 30 days per device, never in standalone mode, never on platform screens. Tests: `installStore.test.ts`, `InstallBanner.test.tsx`, `api/client.test.ts`. A synthetic event only; the real Android prompt is the owner's check.
- [x] iOS install instructions screen (Share > Add to Home Screen) in both languages
  - Evidence (`0d8ccd5`): `components/IosInstallGuide.tsx`, two text steps, `install.*` in `locales/{en,ar}/common.json`; on iOS Safari (not standalone) the banner opens it. Shown by user-agent test, so it is unproven on a real iPhone.
- [ ] App works when launched from the home screen with no network **[owner]**
  - The airplane-mode launch from an installed icon is the owner's (offline boot is covered in a browser by `e2e/m5-offline.spec.ts`).
- [ ] Splash and icons look correct on Android and iOS **[owner]**
  - `b00382e` added `apple-mobile-web-app-capable`, `-status-bar-style` and `-title` to `apps/web/index.html`; no iOS startup images exist.
- [x] App shortcuts in manifest for "Record movement" and "Incoming transfers"
  - Evidence (`b00382e`, Ruling T4-a): two shortcuts, `/movements/new` and `/transfers?tab=incoming`, with the 192 icon (`pwaConfig.test.ts`); `Transfers.tsx` now opens the Incoming tab for `?tab=incoming`. Names are English only (static manifest).

## iOS-specific limits
- [x] No reliance on Background Sync (not supported on iOS); sync on app open, on reconnect, and on manual "Sync now"
  - Evidence: no Background Sync code (above). Sync runs on boot, on `online`, on the 5-minute tick, on **return to the app** (`visibilitychange`, `16484c2`), after a connectivity ping succeeds, and on "Sync now" at `/sync`.
- [x] Storage eviction risk on iOS handled: outbox persisted, user warned if unsynced data is older than N hours
  - Evidence (`16484c2`, Ruling M13-f): a warning when the oldest pending command is over 24 hours old, in the sync indicator (`sync-age`) and on `/sync` (`UNSYNCED_WARN_MS` in `offline/sync.ts`; tests `SyncIndicator.test.tsx`, `SyncIssues.test.tsx`: warns at over 24 h, silent at 23 h). The outbox is durable (Dexie). The iOS next-day check is the owner's.
- [x] `navigator.storage.persist()` requested where supported
  - Evidence: `apps/web/src/offline/session.ts` (requests it once, feature-checked).
- [x] Web push only if needed and only for installed PWAs on iOS 16.4+
  - N/A: Raseed uses no web push (no `pushManager` in `apps/web/src`).

## Updates
- [x] New version detection with "Update available" prompt; update never interrupts an in-progress form
  - Evidence: `apps/web/src/pwa/updateStore.ts`, `components/UpdateBanner.tsx`, `pwa/dirtyForm.ts` (the banner asks before replacing a dirty form; `UpdateBanner.test.tsx`, `dirtyForms.test.tsx`). The dirty-form guard covers the movement forms only.
- [x] Old service worker does not serve stale code after a breaking API change (API version check, forced refresh path)
  - Evidence (`b1ba505`, fix `872a9c0`, D-103): the API sends `X-Raseed-Min-Client`; a web build below it calls `updateStore.requireUpdate()`, which asks the service worker to update and shows the banner (`common:update.required`). Advisory: no request is refused (D-044). With no waiting worker, Reload reloads the page (Ruling T6-a). Tests: `apps/web/src/api/client.test.ts`, `pwa/UpdateBanner.test.tsx`, `apps/api/test/http-security.e2e-spec.ts`. No real service worker was driven in a browser.

## Verify before done
- [ ] Install and run on Android and iOS; screenshot home screen icon and splash **[owner]**
- [ ] Airplane mode launch from home screen works on both **[owner]**
- [ ] Offline entry and sync verified on a Windows laptop (Chrome and Edge, installed and in a tab) *(added 2026-12-10, partner feedback)* **[owner]**
  - M8 evidence (`4952a7a`): `e2e/m8-partner-feedback.spec.ts` (e) records an issue offline at 1440x900 in Chromium in a tab, and the outbox drains on reconnect. Still open: Edge, and the installed app, by hand on a real laptop.
- [ ] Ship a test update; confirm update prompt and no lost form data **[owner]**
  - The pieces are unit-tested (`UpdateBanner.test.tsx`, `dirtyForms.test.tsx`, the client-level tests); a real two-build update is the owner's check.
- [ ] Screenshots at 360px on low-end Android for every storekeeper screen **[owner]**
