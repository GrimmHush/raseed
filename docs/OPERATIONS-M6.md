# Operations: putting M6 (subscriptions) on a server

> Superseded by `docs/OPERATIONS.md`, which absorbs this runbook; read that one first. Paystack, which sections 3 and 5 set up, was
> removed on 2026-12-23 (D-205).

A short runbook for an existing deployment that is moving to M6. It covers the fourth database role,
the new environment variables, the migrations, the first platform admin and the Paystack webhook.
D-052, D-053 and D-055 in `docs/DECISIONS.md` give the reasons.

Run every step in order. Steps 1 to 3 come before the new API version starts. The
`m6_platform_role` migration refuses to run until the role exists.

## 1. Create the `raseed_platform` role (as the bootstrap superuser)

Production does **not** run `docker/m6-platform-role.sql`. That file is for development volumes: it
uses the published dev password and grants CONNECT only on `raseed_dev` and `raseed_test`.

Connect as the bootstrap superuser (the role in `ADMIN_DATABASE_URL`) to the production database, and
replace `<db>` and `<secret>` below:

```sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_platform') THEN
    CREATE ROLE raseed_platform WITH LOGIN PASSWORD '<secret>'
      NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;
-- If the role already exists (for example, created earlier with the dev script), set a real password:
ALTER ROLE raseed_platform WITH PASSWORD '<secret>';

GRANT CONNECT ON DATABASE <db> TO raseed_platform;
GRANT USAGE ON SCHEMA public TO raseed_platform;
```

- **Password:** generate a long random one, for example with `openssl rand -base64 36`. Never reuse
  `raseed_platform_dev`.
- **No other grants:** do not grant it table privileges by hand, and do not add it to
  `ALTER DEFAULT PRIVILEGES`. The migration grants exactly what it needs and checks that it holds
  nothing more. A table added later gives it nothing.

## 2. Set the environment

Add these to the API's environment:

| Variable | Value |
|---|---|
| `PLATFORM_DATABASE_URL` | `postgresql://raseed_platform:<secret>@<host>:<port>/<db>?schema=public` (add `&connection_limit=…` as for the other URLs) |
| `PLATFORM_JWT_SECRET` | 32+ random characters. It must differ from `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, or boot fails. |
| `PAYMENT_PROVIDER` | `paystack`, or leave it unset for manual payments only. `fake` is refused unless `NODE_ENV` is explicitly `development` or `test`. |
| `PAYSTACK_SECRET_KEY` | The Paystack secret key (`sk_live_…`). Required when `PAYMENT_PROVIDER=paystack`. It signs the API calls and verifies the webhooks. |
| `PUBLIC_WEB_URL` | The web app's public origin, for example `https://app.example.com`. Card payments return to `<PUBLIC_WEB_URL>/settings/billing?ref=…`. |
| `NODE_ENV` | `production` |

`config/env.ts` validates all of these at boot and lists every problem at once. The boot guard also
checks that the platform role cannot bypass RLS.

## 3. Run the migrations, and seed the plans

```bash
pnpm --filter @raseed/api db:deploy
pnpm --filter @raseed/api db:seed     # the plan rows; safe to re-run
```

### If the deploy failed because the role was missing

Prisma records the `20261204130000_m6_platform_role` attempt as failed, and `migrate deploy` refuses
to run again until that attempt is resolved. Do step 1, then:

```bash
pnpm --filter @raseed/api exec prisma migrate resolve --rolled-back 20261204130000_m6_platform_role
pnpm --filter @raseed/api db:deploy
```

## 4. Create the first platform admin

```bash
PLATFORM_ADMIN_PASSWORD='<a strong password>' pnpm --filter @raseed/api platform:create-admin --email ops@example.com --name "Ops"
```

- The password is read from the environment, never from the command line.
- A second run with the same email is refused.
- The admin signs in at `/platform` in the web app.

## 5. Point Paystack's webhook at the API

In the Paystack dashboard, where the API keys are, set the webhook URL to:

```
https://<api-origin>/billing/webhooks/paystack
```

- **API origin:** `<api-origin>` is the address the API is reached at from the internet. If a reverse
  proxy serves the API under a path prefix (the web build reaches it as `/api`), include that prefix.
- **Signature:** the webhook is verified with `x-paystack-signature` (HMAC-SHA512 of the raw body,
  keyed with `PAYSTACK_SECRET_KEY`). A bad signature is 401 and records nothing.
- **Replays:** a replayed event applies once.

## 6. Check

- `GET /health` answers ok.
- Sign in as the platform admin. The companies list shows every company with its resolved status.
- In Paystack test mode, pay a small invoice by card. The browser returns to
  `/settings/billing?ref=…`, the page shows "Confirming your payment", and then it shows the invoice
  as paid.
