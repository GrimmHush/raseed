# 23 Marketing Site and Launch

The app itself should not be indexed. A separate marketing site sells Raseed. For the marketing site's general web quality, also apply the website checklists (accessibility, performance, SEO, security, sharing).

## Branding
- [ ] **[owner]** Product name confirmed (Raseed / رصيد) and trademark search done in Kenya (KIPI) and Egypt
- [ ] **[owner]** Trademark search in Turkey and any other target market *(added 2026-12-10, partner feedback)*
- [ ] Domain registered (Q7) **[owner]**
- [ ] Logo, favicon set, PWA icons, social images
- [ ] Brand used consistently in app, emails, PDFs, and invoices

## Marketing site
- [ ] Clear one-line value proposition for construction companies and factories
- [ ] Problems it solves (spreadsheets, lost materials, inter-site transfers, no live stock value) in the customer's words
- [ ] Feature sections: offline site entry, transfers, weighted-average valuation, plan vs actual, Arabic and English, roles
- [ ] Pricing page matching the DB plans, with annual savings and extra seat price; VAT stated
- [x] Landing and Billing prices shown in USD ("$X, or the equivalent in local currency"), ENTERPRISE as "up to 5 projects", a $40/month extra project on every plan, and a $15/month extra user; fixed USD rather than auto-converting by visitor country *(added 2026-12-10, partner feedback)*
  - M8 evidence (`43109ec`, `6d24e6f`, D-072): the landing page shows USD only, ENTERPRISE "Up to 5 projects", and footnotes for $15 per user and $40 per project. Billing shows KES with `≈ $X` under each price (R6: invoices stay in KES). Fixed USD. Tests: `LandingPricing.test.tsx`, `Landing.test.tsx`, browser `landing.spec.ts`.
- [ ] Turkish (or other) site language for the new markets **[owner]** *(added 2026-12-10, partner feedback)*
- [ ] Setup service and migration offer explained
- [ ] Real screenshots in both languages
- [ ] Testimonials only from real customers with permission
- [ ] Clear CTA: start 7-day trial; secondary: book a demo / WhatsApp
- [ ] Full Arabic version with RTL and `hreflang`
- [ ] Legal pages linked (terms, privacy, DPA, subprocessors)

## SEO
- [ ] Target searches researched: "inventory management software Kenya", "construction stores management", "warehouse system for contractors", Arabic equivalents
- [ ] `SoftwareApplication` structured data with offers
- [ ] App subdomain `noindex`; marketing site indexed

## Launch readiness
- [ ] All `[v1]` items verified for pilot; all items verified or N/A for GA
- [ ] Pilot customer live and stable for an agreed period before public signups **[owner]**
- [ ] Status page, support channels, and help center live
- [ ] Payment provider in live mode, tested with a real small payment
- [ ] Monitoring and alerts routed to phones
- [ ] Launch plan: who is told, where announced, follow-up schedule

## Verify before done
- [ ] Marketing site passes the website checklists' verify sections
- [ ] Pricing page values compared to DB plans; identical
- [ ] USD reference prices compared to the KES plan prices at the agreed rate; landing, Billing, manual and sales summary all show the same numbers *(added 2026-12-10, partner feedback)*
  - M8 evidence: the landing page, Billing (`≈ $`) and the manual all show 75/140/230, 750/1,400/2,300, $15 and $40 (D-072). Still open: the partner's sales summary does not exist yet.
- [ ] App subdomain returns `noindex`
