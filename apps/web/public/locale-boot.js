// English is the static default in index.html. Flip to Arabic before first paint for users who
// chose it, and at /ar, the Arabic landing URL (M19-c), whatever is stored. A classic, blocking script in <head> (not a
// module, not deferred), so there is no flash of the wrong direction; it is a file, not inline, so the CSP needs no
// script hash or nonce. The key must match LOCALE_STORAGE_KEY (pinned by a test).
try { if (/^\/ar\/?$/i.test(location.pathname) || localStorage.getItem('raseed.locale') === 'ar') {
  document.documentElement.lang = 'ar'; document.documentElement.dir = 'rtl'; /* logical-css-ignore: sets the document direction for Arabic */
} } catch (e) {}
// Dark before the first paint too (M35), so a dark screen never flashes white. The key and the rule are themeStore.ts's (pinned by a test).
try { var theme = localStorage.getItem('raseed.theme'); if (theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)) {
  document.documentElement.dataset.theme = 'dark';
} } catch (e) {}
