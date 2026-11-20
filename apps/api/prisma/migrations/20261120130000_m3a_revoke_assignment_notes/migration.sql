-- Since the hardening pass the application writes "returnNotes" on a return and never "notes".
-- Take the column grant away so D-028 ("the issue's notes are never overwritten") is enforced by
-- the database, not only by the service.
REVOKE UPDATE ("notes") ON "asset_assignments" FROM "raseed_app";
