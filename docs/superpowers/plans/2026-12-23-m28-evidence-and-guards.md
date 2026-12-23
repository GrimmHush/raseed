# M28: evidence and guards

**In plain words.** Nothing new for customers to learn. Buttons that wait now say so, a few rules that people had to
remember are now checked by a machine, and four things we had only assumed are now measured or pictured.

**Source:** the M28 item of `docs/raseed-checklists/00-AUDIT-2026-12-22.md`. **Decision:** D-206.
**Branch:** `feat/m28-evidence-and-guards`, on top of the Paystack removal (D-205). No migration, no route change.

| Checklist line | What was built |
|---|---|
| 01:147 busy states | `RetryButton`; `loading` on the download buttons; the language toggles' `aria-busy` |
| 01:182 component kit | `Money` and `Quantity` in `components/ui/Figures.tsx`; the line amended by D-206 |
| 06:38 horizontal motion | `scripts/check-logical-css.mjs` refuses motion along X |
| 20:26 releases through CI | `.github/workflows/release-guard.yml` |
| 20:58 long-locking migrations | `checkLargeTables` in `scripts/check-migration-headers.mjs` |
| 23:69 Lighthouse | `scripts/perf/lighthouse.mjs` also measures `/ar`; one local run filed |
| 03:104 item card, 10,000 movements | `scripts/perf/item-card.mjs`; the fix it led to (`LedgerRow`) |
| 06:106, 14:96 pictures | `.github/workflows/screens.yml`; the import with broken rows in `e2e/capture-screens.ts` |

Also: the two flaky tests the audit names (the replaced-session browser test, and `window is not defined` after a test's
teardown), each fixed at its cause.
