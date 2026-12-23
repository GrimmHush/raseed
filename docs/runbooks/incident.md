# Runbook: running an incident

Use this for any problem customers can feel: the app or API is down, data looks wrong, payments are
failing, sync is stuck for a tenant, or a backup failed. The specific runbooks say how to fix things. This
one says how to declare an incident, keep customers informed, close it out, and learn from it.

**Status page:** https://raseed.betteruptime.com (Better Stack, free plan). It shows the three monitors
(Web app, API, Payments webhook). When one of them goes down, the page turns red by itself.
**Alerts:** email to the owner, from Better Stack (`alerts@alerts.betterstack.com`) and Sentry. The free
plans send no SMS or calls, so during the working day keep email notifications on your phone.

## 1. Declare

You have an incident when any of these happens:
- an alert email that does not clear by itself within one check (3 minutes for a monitor, the next run for
  a heartbeat);
- a customer reports something the monitors cannot see (wrong totals, one tenant cannot sync);
- you find data loss or a security problem.

Give it a severity:

| Sev | Meaning | Examples | First customer update |
|---|---|---|---|
| 1 | Nobody can work, or data is lost or exposed | API down, restore needed, a leak between tenants | within 30 minutes |
| 2 | One function or one tenant is down | payments failing, one tenant's sync stuck, imports broken | within 2 hours |
| 3 | Degraded, with a workaround | slow reports, one PDF export failing | when it is fixed |

Open an incident note: a new file `docs/incidents/YYYY-MM-DD-short-name.md`, using the template in
section 5. Fill in the timeline as you go, with UTC times. Writing it later from memory loses the details.
In the note, name tenants by company id, never by company or person name.

## 2. Communicate

- **Status page.** An outage the monitors see shows on the page without any action. For anything else (one
  feature, data problems, planned maintenance), post an update by hand: Better Stack, Status pages, Raseed,
  Status updates, New. Say what is affected, what users should do, and when the next update will come.
  Never post a cause before you know it.
- **WhatsApp to affected tenants.** Message each affected company's owner from the support number, +254 795 029 950. Find
  the tenants from the Sentry issue's `companyId` tag, or the API log lines' `companyId` for the failing
  route. Their contact is in the platform console (`https://raseedstock.com/platform`, the company page).
  Templates (the Arabic text needs a native review, D-029):

  > Raseed: we are having a problem with [what]. [What still works, e.g. "You can keep recording movements
  > on your phone; they will sync when it is fixed."] Next update by [time].

  > رصيد: نواجه مشكلة في [الخدمة]. [ما زال يعمل، مثلًا: «يمكنكم متابعة تسجيل الحركات على الهاتف، وستتم
  > مزامنتها عند الإصلاح».] التحديث القادم قبل [الوقت].

- **Offline first.** During a short API outage, site staff can keep working: the PWA queues movements and
  syncs them later. Say so in the first message. It stops people from writing things on paper twice.
- **Updates.** Send an update by the time you promised, even when nothing has changed.

## 3. Resolve

Fix the problem with the matching runbook:

| Symptom | Runbook |
|---|---|
| A bad deploy | `rollback.md` |
| Data lost or corrupted | `restore.md` |
| Payments failing | `payment-outage.md` (to stop Paddle: `paddle-stop.md`) |
| A tenant's sync stuck | `stuck-sync.md` |
| A replay failure | `replay-failure.md` |
| The region or Railway is down | `region-outage.md` |
| A leaked secret | `credential-rotation.md` |
| Personal data exposed (a data breach) | `data-breach.md` |
| Which alert means what | `monitoring.md` |

When it is fixed, confirm it from outside: the monitors are green, `curl -s
https://raseedstock.com/api/health/ready` returns `ok`, and for a tenant problem, that tenant's sync or
report works. Then post a final status update and send the WhatsApp message "fixed, here is what to check
on your side" to the same people.

## 4. Postmortem (Sev 1 and 2; within 3 working days)

Finish the incident note. It has no blame and is short: one page. Its point is the action items. Each one
is a change that stops this from happening again or finds it sooner: a test, an alert, or a runbook fix.
Track each action item as a GitHub issue, and link the issues from the note.

If personal data was exposed, follow `data-breach.md`. For customer data Raseed is the processor: it tells the
affected customer within 48 hours of becoming aware, and the customer, as controller, notifies the ODPC within 72
hours. For Raseed's own controller data, Raseed notifies the ODPC itself within 72 hours (D-147;
`docs/legal/legal-answers-2026-12-15.md`, "Breaches").

## 5. Template

```markdown
# Incident YYYY-MM-DD: <short name>

- Severity: 1 | 2 | 3
- Duration: <start> to <end> UTC (<minutes>)
- Affected: all tenants | company ids ...
- Detected by: <monitor / heartbeat / Sentry / customer>

## Timeline (UTC)
- HH:MM what happened / what we did

## Cause
<what broke, and why it got through>

## Impact
<what customers could not do; any data lost or wrong, and how it was repaired>

## Action items
- [ ] <change> (#issue)
```
