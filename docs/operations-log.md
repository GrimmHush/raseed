# Operations log (the index)

One dated line per review of any cadence (M19, checklist 24 "`docs/operations-log.md` updated at each review", ruling
R7, D-185). This is an **index**, not a fourth detailed log: where a review has its own log, the detail goes there and
this line points to it. A review with no detailed home (the weekly review, slow queries, dependency updates,
translations, legal, checklists) writes its few words of detail here.

The cadences, their runbooks and their logs are in `docs/operations-calendar.md`; what to do at each review is in
`docs/runbooks/ops-review.md`.

**What a line holds:** the date, the calendar row id, who, the outcome in a few words, and the link to the detailed log,
pull request or commit. Never a customer name, email or phone: the repository is public. Newest at the bottom.

| Date | Row | By | Outcome | Detail |
|---|---|---|---|---|
| 2026-12-11 | `restore-drill` | agent, owner's go | Real offsite restore of `daily/2026-12-11.dump.age` from R2: 28 tables restored, counts equal to production but one `audit_logs` row; RLS diff and scratch sign-in not checked that time. Next drill due 2027-03-11. | `docs/runbooks/restore.md` "Drill log" |
| 2026-12-22 | `legal-review` | owner (agent checked) | First legal version published: Terms, Privacy Policy and DPA in English and Arabic, version 2026-12-22, material, effective 2027-01-22 00:00 Nairobi; not counsel-reviewed (D-199). Next yearly review 2027-12-01. | `docs/legal/publish/2026-12-22/README.md`, checklist 15 "Documents" |
| 2026-12-23 | `legal-review` | agent, on the owner's instruction | Second legal version published, for selling through Paddle: version 2026-12-23, English and Arabic, material, effective 2027-01-23 00:00 Nairobi; not counsel-reviewed (D-199). | `docs/legal/publish/2026-12-23/README.md` |
