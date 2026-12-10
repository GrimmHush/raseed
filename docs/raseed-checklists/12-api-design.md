# 12 API Design

## Conventions
- [ ] Resource-oriented REST with consistent plural nouns (`/projects/:id/movements`)
- [ ] Commands that are not CRUD use explicit action endpoints (`POST /transfers/:id/receive`, `POST /movements/:id/void`)
- [ ] Consistent casing (camelCase JSON) and date format (ISO 8601 with timezone)
- [ ] Decimals as strings
- [ ] IDs as UUIDs
- [ ] API versioned (`/v1`) so old PWA clients keep working during rollouts

## Errors [v1]
- [ ] One error shape everywhere: `{ code, message, details?, requestId }`
- [ ] Stable, documented error codes (`SEAT_LIMIT`, `PLAN_PROJECT_LIMIT`, `SESSION_REPLACED`, `SUBSCRIPTION_READ_ONLY`, `INSUFFICIENT_STOCK`, `VALIDATION_FAILED`, ...) in a shared enum
- [ ] Validation errors return field paths so the UI can map them
- [ ] Correct HTTP status codes (400, 401, 403, 404, 409 for conflicts, 422 for business rule failures, 429 for rate limits)
- [ ] 404 (not 403) for resources in other tenants, to avoid confirming existence

## Pagination, filtering, sorting
- [ ] Cursor pagination on ledgers, audit logs, and large lists; response includes `nextCursor`
- [ ] Maximum page size enforced
- [ ] Filters and sorts allowlisted per endpoint

## Idempotency and concurrency
- [ ] `Idempotency-Key` header supported on create endpoints
- [ ] Optimistic concurrency (`version` or `updatedAt` check) on editable non-ledger entities (items, settings) returning 409 on conflict

## Documentation
- [ ] OpenAPI spec generated from NestJS decorators/Zod schemas, published for internal use
- [ ] Typed client for the web app generated or shared from `packages/shared`
- [ ] Changelog of breaking changes

## Contracts
- [ ] Contract tests ensure web and API agree on shared schemas
- [ ] Deprecation policy for old client versions (minimum supported PWA version enforced with a clear "please update" response)

## Verify before done
- [ ] OpenAPI spec validates and covers every route
- [ ] Test asserting every error response matches the shared error schema
- [ ] List of all error codes with HTTP status and UI translation key
