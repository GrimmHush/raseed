# 05 Devices, Browsers, and PWA Install

## Devices
- [ ] Tested on a low-end Android (2 to 3GB RAM, Android 11+), a mid-range Android, an iPhone, a Windows laptop
- [ ] Desktop/laptop is a first-class target (sidebar layout at 1024px and up, installable from Chrome/Edge); the manual and landing page say "Works on computer and phone from any browser" *(added 2026-12-10, partner feedback)*
  - M8 evidence: the manual says «يعمل على الكمبيوتر والهاتف من أي متصفح» in chapter 1 and in the install section (git-ignored `out/manual/`). Still open: the landing page has no such sentence yet (no locale string).
- [ ] Usable at 360px width in portrait; landscape does not break
- [ ] Inputs do not trigger iOS zoom (16px minimum font on inputs)
- [ ] Safe-area insets respected (`env(safe-area-inset-*)`)
- [ ] `100dvh` instead of `100vh`
- [ ] On-screen keyboard does not hide the submit button or active field
- [ ] Readable in bright sunlight (contrast, no thin light-grey text)

## Browsers
- [ ] Chrome (Android, desktop), Safari (iOS, macOS), Edge, Firefox, Samsung Internet
- [ ] `browserslist` defined; Vite build target matches
- [ ] Features without full support (e.g. Background Sync on iOS) have fallbacks

## PWA install
- [ ] Web app manifest: name, short_name ("Raseed" / "رصيد"), icons (192, 512, maskable), `start_url`, `display: standalone`, `theme_color`, `background_color`, `lang`, `dir`
- [ ] Custom install prompt for Android (`beforeinstallprompt`) shown at a sensible moment, not on first load
- [ ] iOS install instructions screen (Share > Add to Home Screen) in both languages
- [ ] App works when launched from the home screen with no network
- [ ] Splash and icons look correct on Android and iOS
- [ ] App shortcuts in manifest for "Record movement" and "Incoming transfers"

## iOS-specific limits
- [ ] No reliance on Background Sync (not supported on iOS); sync on app open, on reconnect, and on manual "Sync now"
- [ ] Storage eviction risk on iOS handled: outbox persisted, user warned if unsynced data is older than N hours
- [ ] `navigator.storage.persist()` requested where supported
- [ ] Web push only if needed and only for installed PWAs on iOS 16.4+

## Updates
- [ ] New version detection with "Update available" prompt; update never interrupts an in-progress form
- [ ] Old service worker does not serve stale code after a breaking API change (API version check, forced refresh path)

## Verify before done
- [ ] Install and run on Android and iOS; screenshot home screen icon and splash
- [ ] Airplane mode launch from home screen works on both
- [ ] Offline entry and sync verified on a Windows laptop (Chrome and Edge, installed and in a tab) *(added 2026-12-10, partner feedback)*
  - M8 evidence (`4952a7a`): `e2e/m8-partner-feedback.spec.ts` (e) records an issue offline at 1440x900 in Chromium in a tab, and the outbox drains on reconnect. Still open: Edge, and the installed app, by hand on a real laptop.
- [ ] Ship a test update; confirm update prompt and no lost form data
- [ ] Screenshots at 360px on low-end Android for every storekeeper screen
