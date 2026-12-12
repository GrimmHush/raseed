# 24 Ongoing Operations and Maintenance

## Daily (automated)
- [ ] Backups succeeded
- [ ] Payment reconciliation job clean
- [ ] Balance reconciliation job clean
- [ ] Subscription state transitions ran
- [ ] Error tracking reviewed for new issues

## Weekly
- [ ] Security dependency updates merged
  - M11: Dependabot security updates stay on (a repository setting), and routine updates arrive as at most 2 grouped PRs a month (`.github/dependabot.yml`, D-092). Not ticked: this is a recurring task, and no cycle has run yet.
- [ ] Failed jobs and dead letters reviewed
- [ ] Sync issue reports reviewed for patterns
- [ ] Support requests reviewed and turned into issues where needed

## Monthly
- [ ] Metrics review with business partner (checklist 22)
- [ ] SLO and error budget review
- [ ] Infrastructure cost vs tenants
- [ ] Slow query log review and index tuning
- [ ] Non-security dependency updates

## Quarterly
- [ ] Restore drill (checklist 17)
- [ ] Access review: who has production, Railway, GitHub, payment provider, domain access
- [ ] Secret rotation for long-lived keys
- [ ] Full accessibility and security scans re-run
- [ ] Help center and in-app guides updated for new features
- [ ] Translation review of new strings by a native Arabic speaker
- [ ] Refresh the disposable-email-domain list: `pnpm --filter @raseed/api disposable:update`, review the diff (a real provider appearing in it is a reason to stop), commit `apps/api/src/auth/disposable-domains.generated.ts` (D-095)

## Yearly
- [ ] Legal documents and subprocessor list reviewed
- [ ] ODPC registration renewal (if registered)
- [ ] Penetration test or thorough security review
- [ ] Major framework upgrades (NestJS, React, Vite, Prisma, Node LTS)
- [ ] These checklists re-read and updated for current best practices
- [ ] Domain and TLS renewals confirmed
- [ ] Every year before Expires (2027-12-11): renew `apps/web/public/.well-known/security.txt` (push `Expires` one year ahead, confirm both Contacts are still monitored: `security@raseedstock.com` via ImprovMX, and the support line). `apps/web/security-txt.test.ts` goes red inside 30 days of Expires, so a red CI is the reminder

## Tenant operations
- [ ] Platform admin tools for: plan override, manual payment, extend trial, one-time export, tenant deletion after retention, feature flags per tenant
- [ ] Every platform admin action audited
- [ ] Procedure for customer data requests (export, correction, deletion)

## Verify
- [ ] Recurring reminders created for each cadence
- [ ] `docs/operations-log.md` updated at each review
