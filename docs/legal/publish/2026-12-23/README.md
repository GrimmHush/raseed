# Publish bundle: version 2026-12-23, for selling through Paddle (M31, plan task 12)

**Published 2026-12-23T12:48:06Z** by the agent, on the owner's instruction; effective 2027-01-22T21:00Z (2027-01-23 00:00
Nairobi). The two bodies are a record and must not change: a correction is a new version in its own folder. What a lawyer
should look at later: `docs/legal/drafts/REVIEW-2026-12-22.md` section 5.

| File | What it is |
|---|---|
| `terms.en.md`, `terms.ar.md` | The two bodies the CLI takes: Terms, Privacy Policy and Data Processing Agreement in one document |
| `intro.en.md`, `intro.ar.md` | The introduction at the top of each body |

## How it was published

Dry run, then the same command with `--execute`, in the production `api` container, with the two bodies copied in and
their SHA-256 compared first. It is **material**, because version 2026-12-22 was still pending (effective 2027-01-22), and
effective 31 days after publishing. The setup fee is sold through Paddle in clause 8.5; if Paddle refuses its tax category,
that clause needs a new version.

```
node dist/scripts/legal-publish.js --version 2026-12-23 --effective-at 2027-01-23 --material \
  --summary-en "Raseed Stock subscriptions are now sold by Paddle: prices are in US dollars, tax is added at checkout, a subscription renews automatically until you cancel it, and Paddle takes payments and pays refunds. The Privacy Policy now covers Paddle." \
  --summary-ar "أصبحت اشتراكات رصيد ستوك تُباع عبر Paddle: الأسعار بالدولار الأمريكي، وتُضاف الضريبة عند الدفع، ويتجدد الاشتراك تلقائيًا حتى تلغوه، وتتولى Paddle استلام المدفوعات وردّ المبالغ. وأصبحت سياسة الخصوصية تشمل Paddle." \
  --body-en-file /tmp/terms.en.md --body-ar-file /tmp/terms.ar.md --by "agent for the owner" --execute
```
