# Publish bundle: the version for selling through Paddle (M31, plan task 12)

Not published. Publishing is the owner's command; no agent runs it. The steps and what follows them are in
`docs/runbooks/legal-publish.md`. What a lawyer should look at later: `docs/legal/drafts/REVIEW-2026-12-22.md` section 5.

| File | What it is |
|---|---|
| `terms.en.md`, `terms.ar.md` | The two bodies the CLI takes: Terms, Privacy Policy and Data Processing Agreement in one document |
| `intro.en.md`, `intro.ar.md` | The introduction at the top of each body |
| `build.sh` | Builds the bodies from `docs/legal/drafts/`. Run it after any change to a draft |

## Before you publish

1. **Read the two sentences changed after your approval** (REVIEW section 5): Terms 11.1, the USD 0.70 smallest charge, and
   Privacy section 3 "Billing", what we send Paddle. Both languages.
2. **When.** Before the first real sale: a new signup accepts the newest published version at once. With no customers
   the 30 days affect nobody.
3. **Setup fee.** The text sells it through Paddle (Terms 8.5). If Paddle refuses its tax category, change that clause and
   rebuild first.

## The command

It must be **material**, because version 2026-12-22 is still pending (effective 2027-01-22) and only a material version may
follow it until then. `--version` is the day you run it, Nairobi time. `--effective-at` is that day **plus 31**: 30 full
days are required, and a bare date means midnight. The example is for a run on 2027-01-04.

```
node dist/scripts/legal-publish.js --version 2027-01-04 --effective-at 2027-02-04 --material \
  --summary-en "Raseed Stock subscriptions are now sold by Paddle: prices are in US dollars, tax is added at checkout, a subscription renews automatically until you cancel it, and Paddle takes payments and pays refunds. The Privacy Policy now covers Paddle." \
  --summary-ar "أصبحت اشتراكات رصيد ستوك تُباع عبر Paddle: الأسعار بالدولار الأمريكي، وتُضاف الضريبة عند الدفع، ويتجدد الاشتراك تلقائيًا حتى تلغوه، وتتولى Paddle استلام المدفوعات وردّ المبالغ. وأصبحت سياسة الخصوصية تشمل Paddle." \
  --body-en-file /tmp/terms.en.md --body-ar-file /tmp/terms.ar.md --by <your name>
```

That is the dry run, in the production `api` container with the two bodies copied to `/tmp` first. Check what it prints,
then run it again with `--execute` at the end.

## After publishing

- Open `/terms/<version>`, `/privacy` and `/refunds` in both languages.
- Rename this folder to the version, delete `build.sh`, and record the version in
  `docs/raseed-checklists/15-privacy-legal-and-compliance.md` and `docs/operations-log.md`.
