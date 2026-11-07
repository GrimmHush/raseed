-- raseed_auth is reachable by unauthenticated traffic. Since login's
-- sessionVersion bump moved into a tenant-scoped transaction, the only writes
-- through it are signup's three INSERTs, so UPDATE is a dead privilege.
-- SELECT stays (login lookup, signup contact probe) and INSERT stays (signup).
REVOKE UPDATE ON "companies", "subscriptions", "users" FROM "raseed_auth";
