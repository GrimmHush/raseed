# Publish bundle: the first legal version (D-199)

Agent-drafted on 2026-12-22 on the owner's instruction, **without a lawyer's review** (D-199). What a lawyer should look
at later is in `docs/legal/drafts/REVIEW-2026-12-22.md`. Publishing is the owner's command; no agent runs it. The steps
are those of `docs/runbooks/legal-publish.md`; read its "What happens next" first.

## What is here

| File | What it is |
|---|---|
| `terms.en.md`, `terms.ar.md` | The two bodies the CLI takes. Each holds all three documents, built from `docs/legal/drafts/`: an introduction with links, then Part A Terms of Service (`#terms`), Part B Privacy Policy (`#privacy`), Part C Data Processing Agreement (`#dpa`). The page shows them at `/terms/<version>`; `/terms/<version>#privacy` opens at the Privacy Policy. |
| `intro.en.md`, `intro.ar.md` | The introduction at the top of each body. |
| `build.sh` | Rebuilds the two bodies from the drafts. Run it after any change to a draft: `sh docs/legal/publish/2026-12-22/build.sh` from the repository root. |
| `summaries.md` | The one-sentence summaries, English and Arabic. |

The drafts' headings end in `{#terms}`, `{#privacy}` and `{#dpa}`: the app turns those into anchors and does not show
them (GitHub shows them as text).

## Before you publish

1. **The owner facts are in** (2026-12-22): the provider is "Seifeldin Adel Elsayed Hassan Ali, trading as Raseed
   Stock"; there is no postal address, so email to `info@raseedstock.com` is the formal notice channel; support is
   Monday to Friday, 08:00 to 17:00 Nairobi time, except Kenyan public holidays, with a reply within one business day.
   No `[[FILL:` placeholder remains (check: `grep -n "\[\[FILL" docs/legal/publish/2026-12-22/terms.*.md` prints
   nothing); the CLI would refuse one. Once a company is formed, publish a new version naming it (Part A section 19.1).
2. The Arabic was read and approved by the owner on 2026-12-22. After any change to a draft, run `build.sh` again.
3. **Material, 30 days' notice** (owner, 2026-12-22): the command below.

## The command: material, 30 days' notice (the owner's choice, 2026-12-22)

Existing customers never ticked anything, so they get 30 days: every Management User of an active, trialling or grace
company is emailed on the next ops cron run (about every 6 hours) and sees a banner; anyone who does not agree can
cancel before the effective date (an annual customer gets the whole unused months back, `billing:refund --reason
TERMS_CHANGE`); continued use after the date is recorded as acceptance. New signups tick the box at once.

**The two dates.**

- `--version` is the day you run it, in Nairobi (the CLI refuses a later day).
- `--effective-at` must be at least 30 days after the moment you run it (the CLI refuses less). A bare date means 00:00
  Nairobi on that day, and 30 days after a run at, say, 10:00 on 2026-12-23 is 10:00 on 2027-01-22, so 2027-01-22
  (00:00) would be a few hours short and refused. Use **the run day plus 31 days**: run on 2026-12-23, effective
  2027-01-23; run on 2026-12-24, effective 2027-01-24. (Only a run at exactly midnight could use day plus 30.)

In the production `api` container (copy the two body files in first, for example to `/tmp`; see the runbook "Steps").
The example is for a run on 2026-12-23; change both dates to match the day you run it:

```
node dist/scripts/legal-publish.js --version 2026-12-23 --effective-at 2027-01-23 --material \
  --summary-en "Our first published Terms of Service, Privacy Policy and Data Processing Agreement, in one document: how subscriptions, trials, payments, refunds and cancellation work, how we handle personal data, and our commitments when we process your company's data." \
  --summary-ar "أول إصدار منشور من شروط الخدمة وسياسة الخصوصية واتفاقية معالجة البيانات في وثيقة واحدة: كيف تعمل الاشتراكات والفترات التجريبية والمدفوعات والاسترداد والإلغاء، وكيف نتعامل مع البيانات الشخصية، والتزاماتنا عند معالجة بيانات شركتكم." \
  --body-en-file /tmp/terms.en.md --body-ar-file /tmp/terms.ar.md --by <your name>
```

That is the dry run: it checks everything and writes nothing. Check the version, "material", the effective instant,
the summaries and the first line of each body ("# Raseed Stock: Terms of Service, ..."). Then run the same command
with `--execute` added at the end.

Locally or on staging, the same arguments after `pnpm --filter @raseed/api legal:publish`, with the files' paths
(`docs/legal/publish/2026-12-22/terms.en.md`, `.../terms.ar.md`).

**Not chosen: minor, effective now** (`--effective-at now` without `--material`). It would bind existing customers from
their next request, with no window to object and cancel first. Recorded here only so the choice is visible (D-199).

## After publishing

- Check `https://raseedstock.com/api/legal/terms/current` and open `/terms/<version>`, `/terms/<version>#privacy` and
  `/terms/<version>#dpa` in both languages.
- Tick nothing in the checklists by hand until it is live; then record the version and date in
  `docs/raseed-checklists/15-privacy-legal-and-compliance.md` (the Documents lines) and `docs/operations-log.md`.
- A published version cannot be edited. A correction is a new version (material while this one is pending).
