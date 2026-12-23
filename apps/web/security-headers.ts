/**
 * The browser-facing security headers of the web origin (M9, checklist 10). Caddy sends them in
 * production (Caddyfile; security-headers.test.ts pins that the two agree) and `vite preview` sends
 * them in the browser suite, so the e2e specs run under the policy that ships.
 *
 * Scripts are never relaxed: no inline script (the locale boot is public/locale-boot.js), no eval.
 * connect-src names Sentry's EU ingest, used only when VITE_SENTRY_DSN is set at build time.
 * The payment page (pay.<domain>) is a top-level navigation (window.location.assign), which CSP does not restrict.
 * No upgrade-insecure-requests: the smoke stack is plain http, and HSTS covers production.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.ingest.de.sentry.io",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Turns off every powerful browser feature the app does not use (M14, ZAP 10063). The app uses only
 * the clipboard (copy buttons), and clipboard-write is left at its default, so it is not listed.
 */
export const PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'bluetooth=()',
  'hid=()',
  'magnetometer=()',
  'gyroscope=()',
  'accelerometer=()',
  'browsing-topics=()',
  'interest-cohort=()',
].join(', ');

/**
 * M31 (D-201): the checkout page `/pay` alone may load Paddle's script, styles and window. Paddle.js writes inline
 * styles, so this page allows them; scripts stay ours and Paddle's, with no inline script and no eval. Both Paddle
 * environments are listed so the image is the same in each. The app's own policy above is not changed by this.
 */
export const PAY_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://cdn.paddle.com",
  "style-src 'self' 'unsafe-inline' https://cdn.paddle.com https://sandbox-cdn.paddle.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-src https://buy.paddle.com https://sandbox-buy.paddle.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** As PERMISSIONS_POLICY, but Paddle's window may ask for Apple Pay or Google Pay. */
export const PAY_PERMISSIONS_POLICY = PERMISSIONS_POLICY.replace(
  'payment=()',
  'payment=(self "https://buy.paddle.com" "https://sandbox-buy.paddle.com")',
);

/** The payment host's front page (D-207): a static page with no script, so nothing but its style and icon may load. */
export const PAY_HOME_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "style-src 'self'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Every header except the CSP, as the Caddyfile sends them. */
export const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': PERMISSIONS_POLICY,
};
