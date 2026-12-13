-- M14 Task 6 (owner rulings O2, O6; D-109): the last successful sign-in's device id, its coarse "Browser · OS"
-- label and its IP, written by AuthService.login in the same UPDATE as "lastLoginAt" (so they are as reliable as
-- the login itself, not best effort like its audit row). Kept apart from "activeDeviceId", which logout clears.
-- GET /users returns them to MANAGEMENT only (users.service.ts). Nullable, no backfill: a user who has not signed
-- in since this release shows no device.
--
-- No grant change: raseed_app's table-level grants on "users" cover new columns, and raseed_auth (SELECT only on
-- "users", D-003) only reads them in login's lookup.
ALTER TABLE "users" ADD COLUMN     "lastLoginDevice" VARCHAR(200),
ADD COLUMN     "lastLoginDeviceId" VARCHAR(200),
ADD COLUMN     "lastLoginIp" VARCHAR(64);
