# Runbook: a user's offline entries will not sync

Entries made offline queue on the phone (the outbox) and go to `POST /sync/commands` (D-044, D-046). The
sync page (`/sync`) shows what is waiting and every entry the server set aside as an issue.

**Ask the user:** what the `/sync` page says, the Request ID the app shows on an error, and whether the
phone is online.

1. **Online, queue not moving.** Look in the API logs for the user's `userId` and route `/sync/commands`.
   - `statusCode` 401 with `SESSION_REPLACED`: the user signed in on another device (single active
     device). The queue pauses until they sign in again on this phone as the same user.
   - `SUBSCRIPTION_READ_ONLY`: the company is read-only. Entries stay queued and send after the payment
     is recorded (D-049). Fix billing, not sync.
   - `statusCode` 5xx: look in Sentry for the same `reqId`, and `docs/runbooks/replay-failure.md` if it
     mentions valuation.
2. **A `SYNC_STUCK` issue.** The app set an entry aside after three runs stopped at it, or the server
   refused it alone. It keeps the whole command and the last error. The user can Retry, Edit and retry,
   or Discard. Read `details.lastError`; fix the cause (a removed item, a closed project, a role), then
   Retry.
3. **Common refusals:** `BACKDATE_NOT_ALLOWED` (a stores manager must record it online, the sync page offers
   Copy), `SYNC_WRONG_DEVICE` (Retry sends it again from this phone), `SYNC_ID_CONFLICT` (it may already be
   recorded: open the item card and check before retrying).
4. **Never delete rows from `sync_commands` by hand** (RLS forced, SELECT and INSERT only by design: it is
   the idempotency record). A command that was applied and answered is safe to send again; the server
   answers DUPLICATE.
5. **Still stuck after the above:** ask the user to open `/sync`, Copy the issue, and send it with the
   Request ID. Add the company id and time to a bug report.
