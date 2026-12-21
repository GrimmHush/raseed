# Runbook: a planned maintenance window

Owner: the owner. Written in M26 (checklist 20 "Maintenance window policy and customer notice", checklist 21 "Planned
maintenance notices", D-197). Every Railway step below is the owner's, done in the Railway dashboard; an agent never
touches production.

A window is an announcement, not a switch. `MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT` only make `GET /me` carry
a notice (`maintenanceNotice()` in `apps/api/src/me/maintenance.ts`). Nothing stops the app at the start instant and
nothing brings it back at the end: the work itself is done by hand, inside the window.

## 1. When a window is needed

- **The release rehearsal shows a migration holding a lock for over 30 seconds** on `movements`, `audit_logs`,
  `subscriptions` or `users` (`docs/runbooks/release-rehearsal.md` section 6). The other choice there is to split the
  migration (`docs/OPERATIONS.md` section 4); a window is for when it cannot be split.
- **Planned infrastructure work** that can make the API or the database unavailable: a PostgreSQL major upgrade by dump
  and restore (`docs/runbooks/restore.md`), a move of the region, or a provider change.

**A normal release needs no window.** The API drains in-flight requests before it stops (D-138,
`RAILWAY_DEPLOYMENT_DRAINING_SECONDS`), and migrations are expand then contract, so the previous release runs on the
new schema. Do not announce an ordinary release: a notice people see every month is a notice they stop reading.

## 2. How much notice, and when

- **At least 48 hours** before the start (`release-rehearsal.md` section 6; audit-20 owner question 5).
- **At least 54 hours, if you want the email to give 48.** The maintenance email goes out with the next billing sweep,
  which runs every 6 hours (section 4), so it can reach people up to 6 hours after the deploy.
- **The quiet time (owner answer, 2026-12-22, D-198):** any time between **19:00 and 07:00 Nairobi time**
  (Africa/Nairobi, UTC+3; that is 16:00 to 04:00 UTC). The window must start and end inside those hours. The API does
  not check this (plan ruling 2): it is yours to follow when you set the two variables. A customer in another time zone
  (Egypt is UTC+2 or UTC+3, Turkey UTC+3) is also asleep then for most of it.

## 3. Announce it

Do both on the same day, at least 48 hours ahead. To cancel or move a window, change or remove the variables the same
way: edit, press Deploy, reload to check.

1. **In the app.** In the Railway dashboard, open the project's `api` service, then its Variables, and add both:
   - `MAINTENANCE_STARTS_AT`, for example `2027-01-10T21:00:00+03:00`;
   - `MAINTENANCE_ENDS_AT`, for example `2027-01-10T23:00:00+03:00`.

   The values are ISO 8601 instants with an offset or `Z`. Set both or neither, and the end must be after the start:
   with a bad value, only one of the pair, or an end that is not after the start, **the API refuses to boot**
   (`apps/api/src/config/env.ts`). The table in `docs/INFRASTRUCTURE.md` section 3 lists the variables; it is not copied
   here. **A dashboard edit is only staged:** it does nothing until you press **Deploy** on the "N changes" bar at the
   top of the project canvas (`docs/DEPLOY-RAILWAY.md` section 11; a staged key once sat unseen for days). Pressing
   Deploy restarts the API (it drains as in a release, D-138). Do it when you can watch the deploy finish and
   `https://raseedstock.com/api/health/ready` answer 200; if the deploy fails, read its log, correct the value, and
   press Deploy again.
   - **Check it is live:** sign in in a private window (it holds no session, so this needs a fresh sign-in and may ask
     for the second factor), or a browser that has not dismissed this window. A browser that
     dismissed a window with the same start instant shows nothing (section 4, "Dismissing"). The banner shows within a
     few minutes at most (section 4). No banner in that window means the change is still staged or the deploy failed:
     look at the "N changes" bar and the deploy log before you tell anyone the window is announced.
2. **On the status page.** Post the same two times, in the same words, on the Better Stack status page
   (`https://raseed.betteruptime.com`, `docs/runbooks/monitoring.md`), as a scheduled maintenance.
3. **The email goes by itself** (M27, D-198): the next billing sweep (within 6 hours) mails every active user with an
   email, in their language, the start and end in their company's time zone. One email per company per window; a
   changed start or end is a new window and is mailed again. Nothing is mailed once the window has started, and no
   cancellation email exists: to cancel a window, remove the variables and say so on the status page and to the
   customers you know.
4. **Tell the customers you know by name** by email or WhatsApp (the pilot customer's named contact,
   `docs/runbooks/setup-service.md` section 8), with the same times.

## 4. What users see and when

`maintenanceNotice()` returns the window from the moment the API runs with the two variables until the **end** instant,
whatever the lead time: there is no earlier cut-off, so the banner appears for everyone as soon as step 3.1 is deployed,
and not before. At the end instant it returns nothing, and the banner (which also checks the clock itself) hides.

- **Who:** every signed-in user, whatever the role (owner answer, M26). It is a `role="status"` bar under the header
  (`apps/web/src/components/MaintenanceBanner.tsx`).
- **Before the start:** "Planned maintenance on {date}, {from} to {to}. Raseed may be unavailable then; entries saved
  offline will sync afterwards." A window that crosses midnight shows both dates instead. **From the start:**
  "Maintenance is under way until {to}. Entries saved offline will sync afterwards." The Arabic text is in
  `apps/web/src/locales/ar/common.json`. Times are shown in the company's time zone (D-024), with Western digits.
- **Dismissing:** each user can hide it, but the choice is kept in the browser (a `localStorage` key for that start
  instant), so it belongs to the browser or device, not the person: on a shared tablet, one person's dismissal hides it
  for the next. A window moved to a new start shows again, and a window with only a new end does not (browsers that
  dismissed it keep it hidden).
- **How soon a device learns of it:** the app re-reads `/me` when it loads, when the tab becomes visible, when the device
  comes back online and every 5 minutes while the tab is visible (`apps/web/src/auth/SubscriptionProvider.tsx`). Expect everyone with the
  app open and visible to see it within about five minutes of the deploy.
- **Offline users:** a phone with no signal works as always. Movements are saved on the phone and sync after the window
  (`apps/web/src/help/content/en/offline.md`); the banner's own text says so. A user who was offline when the notice was
  set sees it at the next load or reconnect.

## 5. During the window

Do the work (the migration, the restore, the change). Keep the status page updated at the start, at any delay and at the
end, and check `https://raseedstock.com/api/health/ready` and the Better Stack monitors before closing it.

## 6. Afterwards

1. In the Railway dashboard, remove both `MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT` from the `api` service (an
   empty value counts as unset, but remove them), then press **Deploy** on the "N changes" bar (the removal is staged
   until you do, `docs/DEPLOY-RAILWAY.md` section 11), which restarts the API again. The banner is already gone at the
   end instant, so this is tidiness, but a pair left behind makes a stale announcement of a window that is over, and
   forces the next window to overwrite values nobody remembers. **Check it:** after the deploy finishes, the "N changes"
   bar is gone. For a window you cancel or move before it ends, also sign in in a private window (as in section 3; a fresh sign-in, which may ask for the second factor): it
   must show no banner, or only the new window. A browser that had dismissed the old window shows nothing either way, so
   it proves nothing.
2. Mark the status page maintenance complete.
3. Write one dated line in `docs/operations-log.md`: the window, why it was needed, what ran, and the real duration
   against the announced one.

## 7. Availability: an announced window still counts

A planned window is not excluded from the availability target. The 99.5% per calendar month in `docs/SLO.md` is
measured by the Better Stack "API ready" monitor, which does not know a window was announced; `docs/SLO.md` is not
amended (M26 plan ruling 7). About 3 h 36 min a month is the whole budget, so plan a window as spending it: a two-hour
window leaves under two hours for everything else that month. Say so in that month's review (`docs/SLO.md`
"The monthly review").
