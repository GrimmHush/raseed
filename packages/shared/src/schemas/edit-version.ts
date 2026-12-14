import { z } from 'zod';

/**
 * M15 (O8, D-128): the `version` of the row the client loaded, sent back with a save. The server writes only while the
 * row still has it (409 STALE_WRITE otherwise) and gives the row the next one; it is a precondition, never a value the
 * client sets. Optional (A2): a client that does not send it keeps last-write-wins. The column is a Postgres integer,
 * hence the upper bound (a larger number would fail in the database, not here).
 */
export const editVersion = z.number().int().min(0).max(2_147_483_647).optional();
