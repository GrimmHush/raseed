# 18 Testing and QA

## Strategy
- [ ] Test pyramid: many unit tests for domain logic, solid API e2e tests against a real Postgres, a focused set of browser E2E tests
- [ ] Valuation engine and limit enforcement written test-first (spec requirement)
- [ ] Each bug fix adds a test that fails without the fix

## Unit (Jest for API, Vitest for web and shared)
- [ ] Valuation replay, including the cement example
- [ ] Money/qty helpers and rounding
- [ ] Date parsing for imports (every format in the spec plus invalid samples)
- [ ] Subscription state machine with simulated clock
- [ ] Permission matrix helpers
- [ ] Proration calculations

## Property-based (fast-check)
- [ ] Random movement sequences: no negative stock, replay equals incremental, voids restore prior state
- [ ] Random import rows: parser never throws, always classifies valid or invalid

## API e2e (Jest + real test DB)
- [ ] Every endpoint: happy path, validation failure, unauthorized, wrong role, wrong tenant, wrong project
- [ ] Tenancy and role matrix tests generated from the route list (checklist 09)
- [ ] Concurrency tests (seat limits, last-unit issue, double transfer receive)
- [ ] Sync endpoint: ordering, idempotency, partial failures, session replaced, read-only
- [ ] Transfers full flow including partial receipt and cancellation
- [ ] Edit request flow (24h lock, approval executes void + new movement)
- [ ] Webhook signature, idempotency, and out-of-order events
- [ ] Each test runs in an isolated transaction or schema; tests parallelizable

## Browser E2E (Playwright)
- [ ] Signup to first movement in Arabic and English
- [ ] Storekeeper: receipt, issue, return, transfer dispatch, transfer receive
- [ ] Offline: record movements in offline mode, reconnect, sync
- [ ] Accountant: set price on pending receipt, valuation updates
- [ ] Manager: approve edit request, view dashboard, export report
- [ ] Subscription: trial end, grace banner, read-only blocks actions and exports, payment restores
- [ ] Mobile viewport runs for storekeeper flows
- [ ] axe checks inside E2E runs

## Visual regression
- [ ] Screenshots of key screens in AR/EN, mobile/desktop compared on each PR

## Load
- [ ] k6/Artillery scripts for movement save, sync, item card, dashboard (checklist 04)

## Test data
- [ ] Seed scripts: small demo tenant, large performance tenant, pilot-like tenant from anonymized data
- [ ] No real customer personal data in test fixtures

## Manual QA before each release
- [ ] Release checklist run on staging on a real Android phone and a desktop
- [ ] Arabic walkthrough by the business partner
- [ ] Exploratory session on the newest feature

## Coverage
- [ ] Coverage reported; domain modules (valuation, limits, subscriptions, sync) at 90%+ line and branch
- [ ] Coverage is a guide, not a target for UI code

## Verify before done
- [ ] CI run with all suites green; link attached
- [ ] Coverage report for domain modules
- [ ] Playwright HTML report for the release
