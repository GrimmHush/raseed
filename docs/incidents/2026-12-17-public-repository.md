# Incident 2026-12-17: the GitHub repository was public

## Awareness

- **Became aware:** 2026-12-17, about 03:20 UTC (10:20 local, UTC+7). Source: the M18 checklist 20 audit ran
  `gh api repos/GrimmHush/raseed` and found `visibility: public`. The controller re-ran the call and confirmed
  `private: false`. Creation date 2026-11-19T13:01Z, so the repository had been public since it was created.
- **Owner told:** at once, in the same session.

## Containment

- 2026-12-17, the same session, on the owner's word: `gh repo edit GrimmHush/raseed --visibility private`. Confirmed
  with `private: true` from `gh api`, and an anonymous request to the repository page returns 404.
- 2026-12-17, later the same day: GitHub Actions refused to start any job on the private repository ("recent account
  payments have failed or your spending limit needs to be increased"). The owner was told that a public repository
  exposes the history (and old pull-request pages) again until the rewrite and GitHub's purge, and chose to make it
  public again while the work continues; the owner makes it private again when the work is done.
- Follow-up (owner ruling, same day): `docs/source/` stops being tracked, and git history is rewritten to remove every
  version of it (M18).

## Assessment (runbook §3)

- **What was exposed:** the pilot customer's original workbooks and system description in `docs/source/`. Until
  `87abc33` (2026-12-15) the master workbook's Supervisor column held 11 real first names in 86 cells; later
  versions hold fake names. The workbooks also hold the customer's operational data: items, quantities, prices,
  sites and suppliers. The rest of the repository was exposed too: source code, runbooks, legal drafts and
  decisions. The repository contains no live secrets: gitleaks scans the full history on every PR (D-092), and
  production secrets live only in Railway.
- **Which tenants:** the pilot customer only. No production database content is in the repository.
- **Which people:** 11 of the customer's supervisors, by first name only. There are no surnames, contact details or
  credentials.
- **Raseed's role:** the customer supplied the data for the migration, so Raseed acted as processor.
- **Evidence of access** (GitHub traffic API, captured 2026-12-17 after the flip; GitHub keeps 14 days; the captured
  evidence is kept outside the repository):
  - **Views:** 134 page views on 2026-12-02..15, from 1 unique visitor, judged to be the owner. The only referrer
    was github.com.
  - **Forks:** none.
  - **Clones:** 770 clones from 162 uniques. They follow the CI run counts day by day (every Actions job checks out
    the repository), so they are judged to be the project's own CI.
  - **Gap:** 2026-11-19..12-01 cannot be checked, because GitHub keeps no traffic data that far back.
- **Likely harm:** low. Bare first names cannot identify a person outside the customer's own context, and there is
  no sign that anyone outside the project viewed or copied the repository.

## Decision (runbook §3 "qualifying", §4)

- **Not notifiable.** The owner judged there is no real risk of harm to the people concerned (DPA 2019 s43(1)):
  first names only, one viewer (the owner), no forks, and clones that match CI.
- **Decided by:** the owner, 2026-12-17, in the M18 session. No notice was sent to the ODPC or the customer.
- No counsel is retained (runbook "Contacts"). Should counsel be retained later, this assessment is one to show them.

## Action items

1. Make the repository private: done, 2026-12-17.
2. Untrack `docs/source/` and rewrite history to remove it from every commit: M18, before the M18 branch.
3. Correct D-135 ("the repository is private") and `docs/privacy/transfer-impact-assessments.md` (GitHub).
4. Ask GitHub Support to purge cached views and pull-request refs of the removed objects: owner.
5. Check repository visibility in `access-review.md` each quarter, and in release-qa.
