# 23 Marketing Site and Launch

The app itself should not be indexed. A separate marketing site sells Raseed. For the marketing site's general web quality, also apply the website checklists (accessibility, performance, SEO, security, sharing).

M19 note (D-177, Q-origin confirmed by the owner on 2026-12-18): there is no separate marketing site and no app subdomain. One origin, `raseedstock.com`, serves the signed-out landing (`/`, `/ar`) and the app; a path- and host-matched `X-Robots-Tag: noindex` keeps the app out of search. Evidence is cited per line; `docs/M19-CLOSEOUT.md` holds the rulings.

## Branding
- [ ] **[owner]** Product name confirmed (Raseed / رصيد) and trademark search done in Kenya (KIPI) and Egypt
  - M19: still the owner's (`docs/M19-CLOSEOUT.md` "Owed to you"). The brand rule is recorded (R2, D-179): "Raseed" is the product, "Raseed Stock" the trader.
- [ ] **[owner]** Trademark search in Turkey and any other target market *(added 2026-12-10, partner feedback)*
- [x] Domain registered (Q7) **[owner]**
  - M19 evidence (audit-23 row 3): `raseedstock.com` is live (`docs/DEPLOY-RAILWAY.md` DNS table, `CORS_ORIGINS`) and Resend has sent from it since 2026-12-12 (D-175). The expiry date and auto-renew state are still `[owner]` cells in `docs/INFRASTRUCTURE.md` §2 (checklist 24, "Domain and TLS renewals").
- [x] Logo, favicon set, PWA icons, social images
  - **M19 evidence (D-177, ruling M19-d): ticked Amended.** Logo tile `components/shell/BrandMark.tsx`; PWA icons `apps/web/public/icons/*` (192, 512, maskable, apple-touch); `index.html` `<link rel="icon">` is `/icons/icon-192.png`, `og:image` `/icons/icon-512.png` with `twitter:card` `summary`; `/favicon.ico` answers a plain 404, checked by `scripts/ci/web-image-smoke.sh` in CI's `images` job. Amended: the social image is the existing PWA icon; a designed 1200×630 image is an owner item.
- [x] Brand used consistently in app, emails, PDFs, and invoices
  - M19 evidence (ruling R2, D-179): "Raseed" / «رصيد» in the app (`common:app.name`, `BrandMark`) and every email (`email/templates.ts`); "Raseed Stock" is the trader on invoices, the VAT line and legal pages. The invoice PDF's first note is "Issued by Raseed Stock, info@raseedstock.com" (`report-labels.ts` `invoice.issuedBy`, above `vatNote`; `invoice.view.test.ts` "O3: the VAT position is printed as a note, in both languages" pins both notes). The Arabic issuer line («صادرة عن رصيد») is on the native-read list (D-029): it names the product, not "Raseed Stock".

## Marketing site
- [x] Clear one-line value proposition for construction companies and factories
  - M19 evidence (D-179): `landing:hero.body` names construction companies and factories (the `hero.title` h1 is kept); `Landing.test.tsx` "names the buyers and lists the valuation and plan-against-actual features". Arabic is a draft owed a native read.
- [x] Problems it solves (spreadsheets, lost materials, inter-site transfers, no live stock value) in the customer's words
  - M19 evidence (D-179): `routes/landing/LandingProblems.tsx` with four items (`landing:problems.items.spreadsheets`, `lost`, `transfers`, `value`) before the features; `Landing.test.tsx` "renders the problems section with its four items, before the features". The wording is agent-drafted; the partner's confirmation that it is in the customers' words is owed (`docs/M19-CLOSEOUT.md` "Manual checks").
- [x] Feature sections: offline site entry, transfers, weighted-average valuation, plan vs actual, Arabic and English, roles
  - M19 evidence (D-179): `LandingFeatures.tsx` has eight cards, adding `features.valuation` and `features.planVsActual` to offline, transfers, reports, alerts, imports and roles; Arabic and English are the hero's `hero.small` line and the language toggle. `Landing.test.tsx` "shows eight feature cards and the pricing anchor".
- [x] Pricing page matching the DB plans, with annual savings and extra seat price; VAT stated
  - M19 evidence (audit-23 row 9, D-178): `LandingPricing.tsx` renders `GET /public/plans` (`PlanPricesService.publicPlans`, `plan_prices` in effect); "2 months free" only when `annualIsTenMonths` holds for KES **and** USD (`api/publicPlans.ts`, fixed in M19); extra user and extra project footnotes from the USD columns; `pricing.vatNote` (D-148). Tests: `LandingPricing.test.tsx` "claims two months free only when USD holds too, even with KES consistent", "O3: states the VAT position under the prices, also when the price list fails".
- [x] Landing and Billing prices shown in USD ("$X, or the equivalent in local currency"), ENTERPRISE as "up to 5 projects", a $40/month extra project on every plan, and a $15/month extra user; fixed USD rather than auto-converting by visitor country *(added 2026-12-10, partner feedback)*
  - M8 evidence (`43109ec`, `6d24e6f`, D-072): the landing page shows USD only, ENTERPRISE "Up to 5 projects", and footnotes for $15 per user and $40 per project. Billing shows KES with `≈ $X` under each price (R6: invoices stay in KES). Fixed USD. Tests: `LandingPricing.test.tsx`, `Landing.test.tsx`, browser `landing.spec.ts`.
- [ ] Turkish (or other) site language for the new markets **[owner]** *(added 2026-12-10, partner feedback)*
- [x] Setup service and migration offer explained
  - **M19 evidence (ruling R3, D-179): ticked Amended.** The contact block (`LandingContact.tsx`, `landing:contact.setupTitle`, `setupBody`) offers setup, migration and training "on request", with no price and no digits, through the WhatsApp or demo CTA until the pilot sets a price. `Landing.test.tsx` "offers setup on request, with no price in the block".
- [ ] Real screenshots in both languages
  - M19: **not built by decision (ruling R1, D-179).** The hero keeps the CSS preview for launch (nothing to go stale, nothing for a screen reader); real screenshots wait for the owner's art.
- [ ] Testimonials only from real customers with permission
  - M19: owner, after the pilot, with written permission. None are on the page.
- [x] Clear CTA: start 7-day trial; secondary: book a demo / WhatsApp
  - M19 evidence (D-179): primary `hero.cta` to `/signup`; secondary in the hero and the contact block, a `wa.me` link when `VITE_SUPPORT_WHATSAPP` is set, else a `mailto:` demo request (`landing:contact.whatsapp`, `contact.demo`). `Landing.test.tsx` "is WhatsApp (wa.me, digits only) in the hero and the contact section when a number is set", "is a demo email when no number is set". Setting the number on the Railway `web` service is an owner step.
- [x] Full Arabic version with RTL and `hreflang`
  - M19 evidence (owner answer Q-ar, D-178, ruling M19-c): `/ar` renders the landing in Arabic, RTL from the first paint (`detectLocale` and `public/locale-boot.js` read the path); `applyHead` sets the canonical and `hreflang` en/ar/x-default at runtime; `public/sitemap.xml` lists `/` and `/ar` with alternates. Tests: `seo.test.ts` "/ and /ar each carry en, ar and x-default (to /) alternates", `head.test.ts`, `Landing.test.tsx` "persists ar after a real boot at /ar with en stored", browser `landing.spec.ts` "ar URL: Arabic RTL with en stored; ...". The Arabic copy is a draft owed a native read (D-029, D-065).
- [ ] Legal pages linked (terms, privacy, DPA, subprocessors)
  - M19: `/terms` is linked from the footer (M17c). Privacy, DPA and the subprocessor page wait on counsel (ruling R5; drafts in `docs/legal/drafts/`). **[owner]**

## SEO
- [ ] Target searches researched: "inventory management software Kenya", "construction stores management", "warehouse system for contractors", Arabic equivalents
  - M19: owner and partner. Arabic searches can now land on `/ar` (D-178).
- [x] `SoftwareApplication` structured data with offers
  - M19 evidence (D-178): `seo/jsonLd.ts` builds a `SoftwareApplication` with one USD `Offer` per plan from the same `usePublicPlans()` data the pricing cards use (no hardcoded price, D-064); `Landing.tsx` injects it at runtime (the inline-script test forbids it in `index.html`) and removes it on unmount. Tests: `jsonLd.test.ts` "gives one USD Offer per plan", `Landing.test.tsx` "adds the JSON-LD once the plans load and removes it on unmount".
- [x] App subdomain `noindex`; marketing site indexed
  - **Amended (M19, D-177; the owner confirmed Q-origin, one origin, on 2026-12-18).** There is no app subdomain; on one origin `apps/web/Caddyfile` sends `X-Robots-Tag: noindex` at the site level on every path except `/`, `/ar`, `/terms`, `/terms/*`, `/login`, `/signup`, `robots.txt` and `sitemap.xml`, and on every host other than `raseedstock.com`; `www` redirects 301 to the apex. Evidence: `seo.test.ts` (the `robotsTag` table), `security-headers.test.ts` (the Caddyfile lines built from `site.ts`), and `scripts/ci/web-image-smoke.sh`, which CI's `images` job runs against the built web image (green at M19 CP4 and since). `apps/web/src/seo/site.ts` holds the lists.

## Launch readiness
- [ ] All `[v1]` items verified for pilot; all items verified or N/A for GA
  - **M19 (owner answer Q-gate, D-187):** a `[v1]` line ticked Amended, or left open as not built by decision with its D-entry, counts as met for this gate: 01:18 (D-097), 08:27 (D-113) and 10:28 (D-111). 01:14 is ticked Amended (R14, D-187); 06:12, 06:14, 06:16 and 11:86 are ticked (D-184). **Open, so the gate is not met:** six owner lines: 01:10 (the timed storekeeper run), 08:76 (one live Arabic reset email to the inbox), 09:40 and 09:65 (Q2 and Q1 with the client), 11:54 (Q6 with the client), 16:16 (the log drain). The GA half is not assessed.
- [ ] Pilot customer live and stable for an agreed period before public signups **[owner]**
- [ ] Status page, support channels, and help center live
  - M19: the status page is live (`https://raseed.betteruptime.com`) and linked from the landing footer (D-179) and the Help & support dialog (D-182), both hidden until `VITE_STATUS_URL` is set on the Railway `web` service (ruling R15; an owner step). Support: the dialog's email and WhatsApp (D-167). **Open:** the help center is deferred (checklist 21), and the status link shows only after the variable is set.
- [ ] Payment provider in live mode, tested with a real small payment
  - M19: owner (Paystack is in test mode, `docs/DEPLOY-RAILWAY.md` `PAYSTACK_SECRET_KEY`).
- [ ] Monitoring and alerts routed to phones
  - M19: owner (email on the phone today, `docs/runbooks/incident.md`).
- [ ] Launch plan: who is told, where announced, follow-up schedule
  - M19: owner and partner.

## Verify before done
- [ ] Marketing site passes the website checklists' verify sections
  - M19: `scripts/perf/lighthouse.mjs` now measures the signed-out landing first and records the `seo` category (D-179); it stays manual (D-175) and has not been run. The landing's axe scan runs in CI in both languages (`e2e/a11y.spec.ts` "landing"). **Open:** one manual Lighthouse run on the released site, with its numbers filed.
- [x] Pricing page values compared to DB plans; identical
  - M19 evidence (D-179): API e2e `public-plans.e2e-spec.ts` "equals the seeded PLANS on a fresh seed" (API = seed), and browser `landing.spec.ts` "pricing cards equal /api/public/plans" (each card, the annual toggle and the extra-price footnotes; boundary-safe, so $75 does not match $750). Together: page = API = seed. Production prices can move through `billing:set-price`, so this proves the code path, not a production snapshot.
- [ ] USD reference prices compared to the KES plan prices at the agreed rate; landing, Billing, manual and sales summary all show the same numbers *(added 2026-12-10, partner feedback)*
  - M8 evidence: the landing page, Billing (`≈ $`) and the manual all show 75/140/230, 750/1,400/2,300, $15 and $40 (D-072). Still open: the partner's sales summary does not exist yet.
  - M19: the landing's figures are now tied to the API and the seed by the line above. Still open for the sales summary (owner and partner).
- [x] App subdomain returns `noindex`
  - **Amended (M19, D-177; Q-origin confirmed by the owner on 2026-12-18), as the line above.** On one origin the check is "every non-landing path answers `X-Robots-Tag: noindex`; `/`, `/ar`, `/terms`, `/login` and `/signup` do not". CI proves it on the built image (`scripts/ci/web-image-smoke.sh --image`: `/items`, `/settings/billing`, `/platform/login`, `/forgot-password`, assets, `/termsx`, `/ar/` noindex; the indexable pages 200 with no tag; `www` 301; a non-apex host noindex). **The `/api/*` half passed on 2026-12-18:** `bash scripts/staging-smoke.sh` on master exited 0 ("PASS: staging smoke test"), including `/api/health` noindex, the indexing section above through `web-image-smoke.sh --url`, and `www.raseedstock.com/x?y=1` answering 301 to `https://raseedstock.com/x?y=1`. **Still owed:** a live `curl -I` on `raseedstock.com` after the release.
