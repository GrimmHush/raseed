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

1. **Fill the two placeholders**, in `docs/legal/drafts/terms.en.md` and `terms.ar.md` (section 1 of each), then run
   `build.sh`:
   - `[[FILL: provider's full legal name ...]]`: who contracts. Until a company exists, your full name followed by
     "trading as Raseed Stock"; once incorporated, the company's registered name and number (then publish a new
     version, minor, under the transfer clause in Part A section 19.1).
   - `[[FILL: postal address in Kenya]]`: a postal address (P.O. Box or physical).

   The CLI refuses a body that still contains `[[FILL:` (check: `grep -n "\[\[FILL" docs/legal/publish/2026-12-22/terms.*.md`
   prints nothing).
2. Read both bodies once in full. Have the Arabic read by a native speaker if you can (D-029); the English governs.
3. Decide material or minor (below).

## Choice 1 (recommended, the runbook's default for a first version): material, 30 days' notice

Existing customers never ticked anything, so they get 30 days: every Management User of an active, trialling or grace
company is emailed on the next ops cron run (about every 6 hours) and sees a banner; anyone who does not agree can
cancel before the effective date (an annual customer gets the whole unused months back, `billing:refund --reason
TERMS_CHANGE`); continued use after the date is recorded as acceptance. New signups tick the box at once.

The version is the day you run it in Nairobi; the effective date must be at least 30 days later, so use the day 31 days
after it. Published on 2026-12-22, that is 2027-01-22 (a bare date is 00:00 Nairobi). Change both dates if you run it
on another day.

In the production `api` container (copy the two body files in first, for example to `/tmp`; see the runbook "Steps"):

```
node dist/scripts/legal-publish.js --version 2026-12-22 --effective-at 2027-01-22 --material \
  --summary-en "Our first published Terms of Service, Privacy Policy and Data Processing Agreement, in one document: how subscriptions, trials, payments, refunds and cancellation work, how we handle personal data, and our commitments when we process your company's data." \
  --summary-ar "أول إصدار منشور من شروط الخدمة وسياسة الخصوصية واتفاقية معالجة البيانات في وثيقة واحدة: كيف تعمل الاشتراكات والفترات التجريبية والمدفوعات والاسترداد والإلغاء، وكيف نتعامل مع البيانات الشخصية، والتزاماتنا عند معالجة بيانات شركتكم." \
  --body-en-file /tmp/terms.en.md --body-ar-file /tmp/terms.ar.md --by <your name>
```

That is the dry run: it checks everything and writes nothing. Check the version, "material", the effective instant,
the summaries and the first line of each body ("# Raseed Stock: Terms of Service, ..."). Then run the same command
with `--execute` added at the end.

Locally or on staging, the same arguments after `pnpm --filter @raseed/api legal:publish`, with the files' paths
(`docs/legal/publish/2026-12-22/terms.en.md`, `.../terms.ar.md`).

## Choice 2 (only if you rule it): minor, effective now

The same command with `--effective-at now` and **without** `--material`:

```
node dist/scripts/legal-publish.js --version 2026-12-22 --effective-at now \
  --summary-en "..." --summary-ar "..." \
  --body-en-file /tmp/terms.en.md --body-ar-file /tmp/terms.ar.md --by <your name>
```

(the two summaries as in Choice 1), then again with `--execute`.

What it means for existing customers: the terms bind them from their next request, recorded as acceptance by
continued use, before most Management Users have read the email (the emails still go out for 14 days, saying the terms
"take effect on" a date already past). There is no window in which to object and cancel first, so the refund for
annual customers who reject the terms does not apply, and a customer could argue that terms imposed without notice
(the liability caps, the refund rule, the indemnity) do not bind it. Today there are no paying customers, so the
practical difference is small; it grows with every customer you add before publishing.

## After publishing

- Check `https://raseedstock.com/api/legal/terms/current` and open `/terms/<version>`, `/terms/<version>#privacy` and
  `/terms/<version>#dpa` in both languages.
- Tick nothing in the checklists by hand until it is live; then record the version and date in
  `docs/raseed-checklists/15-privacy-legal-and-compliance.md` (the Documents lines) and `docs/operations-log.md`.
- A published version cannot be edited. A correction is a new version (material while this one is pending).
