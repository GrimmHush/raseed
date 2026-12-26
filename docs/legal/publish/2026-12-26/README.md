# Publish bundle: version 2026-12-26, when a plan change starts (D-229)

**Published 2026-12-26T14:45:48Z** by the agent, on the owner's instruction; effective 2027-01-25T21:00Z (2027-01-26 00:00
Nairobi). The two bodies are a record and must not change: a correction is a new version in its own folder.

Only section 11, clauses 1 and 2, differ from version 2026-12-23. It is **material** because that version was still pending
(effective 2027-01-23), and a minor one cannot follow a pending material one.

| File | What it is |
|---|---|
| `terms.en.md`, `terms.ar.md` | The two bodies the CLI takes |
| `intro.en.md`, `intro.ar.md` | The introduction at the top of each body, unchanged |
| `publish.sh` | The command, with both summaries. Without `--execute` it is a dry run |

## How it was published

The three files were streamed into the production `api` container, each checked by SHA-256, then the dry run, then `--execute`.
A long argument does not survive `railway ssh`; standard input does:

```
gzip -9nc terms.en.md | base64 -w 76 | railway ssh --service api -- "base64 -d | gzip -d > /tmp/terms.en.md"
```
