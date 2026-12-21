# What only the owner or the client can close

Written 2026-12-18 during the close-out pass that followed `00-AUDIT-2026-12-18.md`. Each item names its checklist line
(file:line as of 2026-12-18; find it by its text if lines have moved), the exact step, and where to record the result.
When an item is done, add a dated note to the line and tick it, or ask an agent to.

Lines that code can close are being built in their own milestones; lines closed by decision are in D-190.

## 1. The pilot gate (`[v1]`): four lines

| Line | Step | Record |
|---|---|---|
| 01:10 | Time a trained storekeeper recording one issue on a mid-range Android, from opening movement entry to the saved confirmation. Target under 30 s. Three tries, note each time and where they hesitated. | The line's note, with the date and the phone model. |
| 09:40 | Send the client message below (Q2). | `docs/DECISIONS.md` open-questions table row Q2, and the line. |
| 09:65 | Same message (Q1). | Row Q1, and the line. |
| 11:54 | Same message (Q6). | Row Q6, and the line. |

### The client message (copy, adjust names)

> Three short questions so we can finish setting up Raseed for you. Each one is already built the way described; we only
> need you to confirm or tell us otherwise.
>
> 1. **Seats (Q1).** Each project includes 3 user seats. Every user, including management and the stores manager, takes
>    one seat in their home project, and company-wide roles can still see every project. Is that how you want seats
>    counted?
> 2. **The accountant (Q2).** An accountant sees one project, their home project. Should your accountant see one project,
>    or all of them?
> 3. **Returns from site (Q6).** When material comes back from a site, it re-enters stock at the cost it was issued at
>    (if the return names the issue), otherwise at the project's current average cost. Is that the value you want?

## 2. Devices and people

| Line(s) | Step |
|---|---|
| 01:157, 05:6, 05:11, 05:19, 05:21, 05:25 | One device session: a low-end Android (2 to 3 GB), a mid-range Android, an iPhone, a Windows laptop. On each: sign in, record a receipt, an issue and a transfer (time them, 01:157), rotate to landscape, check the keyboard does not hide Save, read the screen in sunlight, and note the browser and version. |
| 05:40, 05:42, 05:64, 05:65 | On the Android and the iPhone: install from the browser, screenshot the home-screen icon and splash, then airplane mode and launch from the icon. |
| 05:66 | On the laptop: Edge in a tab and the installed app, record one issue offline, reconnect, confirm it syncs. |
| 05:68 | On the next release: keep a half-filled form open on the phone, let the update arrive, confirm the prompt and that the form keeps its text. |
| 05:70 | Screenshots at 360 px on the low-end Android of each storekeeper screen (movement entry, item card, transfers, sync). |
| 07:83 | Screen-record the airplane-mode test: 10 movements offline, reconnect, all sync. |
| 07:93 | iPhone: leave an unsynced movement, close the app, reopen next day, confirm it syncs. |
| 02:148 | NVDA + Chrome on the laptop and TalkBack on the Android: movement entry and the item card, in Arabic and English. |
| 03:8 | On the mid-range Android over mobile data: time the first load and a reload of the app. |
| 03:72 | With the pilot company signed in on a phone: Chrome → Settings → Site settings → raseedstock.com shows storage used. |
| 06:77, 06:79, 19:91, 24:69 | The business partner reads the Arabic strings added since M13 (`pnpm locale:diff`) and picks one term for each "Inconsistent" row in `docs/glossary-ar-en.md`. |
| 06:88 | The partner says whether Arabic text should be a little larger than English; an agent then builds it. |
| 18:121, 18:123, 18:125 | release-qa items 25 to 27 on the next release: the phone and desktop run, the partner's Arabic walkthrough, a 30-minute exploratory session. |
| 21:79 | Watch someone new sign up and reach a first receipt without help; note the time and where they got stuck. |
| 21:81 | Trigger each email once in each language (verification and reset are done; still: trial ending, renewal due, grace, read-only, price change, payment received, MFA reset, account locked, email changed) and screenshot each. |
| 08:122 | DevTools → Application → Cookies on raseedstock.com: screenshot `__Host-raseed_refresh`. |
| 10:132 | As an admin: open billing, company, custom fields, audit; download one PDF and one Excel; start a test-mode checkout. Watch the console for CSP errors. |
| 22:57 | Screenshot the platform Metrics page in production. |

## 3. The client and the pilot

- 23:55: agree with the client how long the pilot runs before public signups (recommendation: 4 weeks with no data
  fix needed).
- 21:69: name the client's contact and a weekly check-in day for the first month.
- 22:53, 24:38: name the business partner's monthly review day.
- 21 (setup service, M26): decide the price of the setup service and any allowance of your time (hours of walkthrough,
  rounds of corrections). `docs/runbooks/setup-service.md` names neither; quote a customer only what you have decided.
  Record the decision in `docs/DECISIONS.md` and in the runbook's opening section.

## 4. Billing and tax

| Line(s) | Step | Recommendation |
|---|---|---|
| 13:61, 23:58 | Open the Paystack live account (business verification), switch the keys on Railway, pay one small real amount. | After the entity question below. |
| 13:141 | In test mode on production: an STK push that succeeds, one cancelled, one left to time out, a test card success and a test card failure. Note each in release-qa. | Do it before going live. |
| 13:71, 13:74 | Ask Paystack whether the Kenya account accepts Egyptian and Turkish cards and USD; test with a real card from each country. | Only when a customer there exists. |
| 13:110, 13:113, 15:120 | Ask an accountant: KRA PIN, VAT registration (the threshold is KES 5 million a year), whether subscription invoices must go through eTIMS. | Not something to decide by ruling. |
| 13:117, 15:127 | Counsel confirms the refund rule already shown at checkout and in the Terms draft. | The CLI (`billing:refund`) is enough tooling for the pilot (D-190). |

## 5. Legal

**Drafted, awaiting your publish (D-199, 2026-12-22).** On your instruction the Terms, Privacy Policy and DPA are
written in English and Arabic without a lawyer (`docs/legal/drafts/`). To publish: fill the two placeholders (your full
legal name or company, and a postal address) in `terms.en.md` and `terms.ar.md`, rebuild, choose material with 30 days'
notice (recommended) or minor effective now, and run the commands in `docs/legal/publish/2026-12-22/README.md`. That
moves the checklist 15 document lines (Terms, Privacy, DPA, Arabic and English, acceptance at signup, refund policy) and
23's legal-pages line. Still owed after that: a native reading of the Arabic (D-029), and a lawyer's review when one is
retained (`docs/legal/drafts/REVIEW-2026-12-22.md`, with the Kenyan cross-border clauses and the breach categories). Also: ODPC registration after incorporation (15:23), the ODPC email for the
breach contacts (15:107), counsel's view on keeping billing records (15:61), trademark searches in Kenya, Egypt and
Turkey (23:8, 23:10), Egypt's and Turkey's data laws before the first customer there (15:96).

## 6. Operations

| Line(s) | Step |
|---|---|
| 04:36 | In the Railway Postgres console: `SELECT rolname, rolconfig FROM pg_roles WHERE rolname LIKE 'raseed%';` Confirm `statement_timeout` on each role; record the output's date in `docs/operations-log.md`. |
| 04:38 | Same console: `SHOW log_min_duration_statement;` record it. |
| 16:54, 23:60 | The free Better Stack plan has no push, SMS or call (checked 2026-12-18: the API refuses `push`). Free phone path: in the Gmail app, a filter on mail from Better Stack that labels it and turns on notifications for that label. Or upgrade Better Stack and turn on push. |
| 16:57 | After a month of alerts (about 2027-01-18), adjust any threshold that fired without a real problem. |
| 15:115, 24:57 | Fill the holders table in `docs/runbooks/access-review.md`; the first review is due 2027-01-01. |
| 17:52 | Name a backup owner for the Railway account and store the 2FA recovery codes somewhere they can reach. |
| 17:60 | The quarterly extraction drill, due 2027-03-11. |
| 20:61, 20:110 | The rollback drill on the next release (`docs/runbooks/rollback.md`); record the time. |
| 20:85, 20:100, 20:103 | In Railway: read the service metrics and the month's bill; record them against the tenant count in `docs/SLO.md`'s review log. |
| 21:41, 23:56 | Set `VITE_SUPPORT_WHATSAPP` and `VITE_STATUS_URL` on the Railway `web` service, redeploy. |
| 21:43, 21:49, 21:51 | Decide support hours, the response-time promise and the support inbox; an agent then puts the hours in the Help dialog. |
| 21:30, 21:32, 21:37, 21:34 | The partner's role guides, videos, sales summary and the manual refresh. |
| 20 (maintenance window, M26) | Choose the quiet window: which hours, in your customers' time zone, are the usual quiet time for a release or a planned maintenance window. Tell an agent, who writes them into `docs/runbooks/maintenance-window.md` section 2 and `docs/runbooks/release-qa.md` section A item 3. |
| 21 (help centre, M26) | Have the business partner read the ten Arabic help articles in `apps/web/src/help/content/ar/` (and the Arabic maintenance and welcome texts) before the release that carries M26 goes out; send the corrections to an agent. Later, each quarter's `help-review` covers the same. |
| 23:29, 23:34, 23:44, 23:62 | Turkish site (only with a Turkish customer), testimonials after the pilot, search research and the launch plan. |
| 24:108 | Import `out/operations-calendar.ics` (`pnpm ops:calendar`) into your calendar. |
| 24:92 | Read the registrar's renewal date into `docs/INFRASTRUCTURE.md` §2. |
| Checklist 24 | Run each cadence when its calendar row comes due and log it in `docs/operations-log.md`. |
