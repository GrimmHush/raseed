# 22 Product Analytics

## Principles
- [ ] Measure to answer specific questions, not to collect everything
- [ ] No personal data or business data values (prices, quantities, item names) in analytics events
- [ ] Analytics tool chosen with data location and privacy in mind (PostHog EU/self-hosted, or Plausible for the marketing site) **[owner]**
- [ ] Analytics disabled in local and test environments

## Key metrics
- [ ] Trial signups per week, by source
- [ ] Activation rate (definition from checklist 21)
- [ ] Trial to paid conversion
- [ ] Monthly recurring revenue, churn, expansion (upgrades, extra seats)
- [ ] Weekly active companies and weekly active storekeepers
- [ ] Movements recorded per active project per week
- [ ] Share of movements recorded offline
- [ ] Sync issue rate
- [ ] Time to first movement after signup

## Events
- [ ] Naming convention documented (`object_action`, e.g. `movement_created`, `transfer_received`)
- [ ] Core events: signup_completed, project_created, user_invited, movement_created (with type and online/offline), transfer_dispatched, transfer_received, price_set, report_exported, import_completed, plan_upgraded, subscription_cancelled
- [ ] Properties limited to IDs, role, plan, locale, platform, app version
- [ ] Event schema in `docs/analytics-events.md`

## Business reporting
- [ ] Platform admin dashboard with the key metrics above, computed from the database where possible
- [ ] Monthly review with the business partner

## Verify before done
- [ ] Trigger each core event in staging; screenshot in the analytics tool
- [ ] Event payload sample reviewed: no personal or business values
