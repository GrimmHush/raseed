// English is the static default in index.html. Flip to Arabic before first paint for users who
// chose it. A classic, blocking script in <head> (not a module, not deferred), so there is no flash
// of the wrong direction; it is a file, not inline, so the CSP needs no script hash or nonce.
// The key must match LOCALE_STORAGE_KEY (pinned by a test).
try { if (localStorage.getItem('raseed.locale') === 'ar') {
  document.documentElement.lang = 'ar'; document.documentElement.dir = 'rtl'; /* logical-css-ignore: sets the document direction for Arabic */
} } catch (e) {}
