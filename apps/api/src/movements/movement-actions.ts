import {
  CORRECTABLE_TYPES,
  EDIT_WINDOW_HOURS,
  MovementType,
  Role,
  type MovementTypeValue,
  type RoleValue,
} from '@raseed/shared';

const WINDOW_MS = EDIT_WINDOW_HOURS * 3_600_000;

export interface MovementActions {
  void: boolean;
  correct: boolean;
  requestEdit: boolean;
}

const NOTHING: MovementActions = { void: false, correct: false, requestEdit: false };

/**
 * The single source of D-020's permission table: what `actor` may do to one movement at `now`.
 * Pure, so the item card (which shows the buttons) and `CorrectionsService` (which enforces
 * them) cannot disagree.
 *
 *  - A row that cannot be voided gives nothing to anyone: already voided, a VOID (re-enter
 *    instead), or a transfer row (the transfer's cancel moves both sides as a unit).
 *  - STORES_MANAGER voids and corrects any row directly. MANAGEMENT voids any row directly but
 *    never corrects (ruling R3: section 7.4 names it for direct void only, and M1 gives it no
 *    movement-entry route, so it has no replacement to enter).
 *  - The creator, while a STOREKEEPER, voids and corrects within EDIT_WINDOW_HOURS of the
 *    movement's first entry -- `editWindowFrom ?? createdAt`, server time, never `occurredAt` --
 *    and afterwards may only request an edit. A correction's replacement carries the replaced
 *    row's start in `editWindowFrom` (ruling R7), so correcting at hour 23 does not reopen the
 *    window: the movement's age is its first entry, not its latest correction.
 *  - A row in an ARCHIVED project gives nothing to anyone (H-R3, D-020): the project is read-only
 *    and the service refuses the write (PROJECT_ARCHIVED), so the card stops offering it.
 *  - Anyone else, an ACCOUNTANT included, gets nothing (section 4: accountants change no quantity).
 *
 * What this cannot see -- an ISSUE that live returns name -- the service refuses separately
 * (MOVEMENT_HAS_DEPENDENTS); the table is about who, not about the ledger's state.
 */
export function actionsFor(
  row: {
    type: MovementTypeValue;
    createdById: string;
    createdAt: Date;
    editWindowFrom: Date | null;
    voided: boolean;
    transferLineId: string | null;
    /** The row's project is ARCHIVED (H-R3): read-only, so nothing is offered. */
    projectArchived: boolean;
  },
  actor: { userId: string; role: RoleValue | null },
  now: Date,
): MovementActions {
  if (row.projectArchived || row.voided || row.type === MovementType.VOID || row.transferLineId !== null) return NOTHING;
  if (!CORRECTABLE_TYPES.includes(row.type)) return NOTHING;

  if (actor.role === Role.STORES_MANAGER) return { void: true, correct: true, requestEdit: false };
  if (actor.role === Role.MANAGEMENT) return { void: true, correct: false, requestEdit: false };

  if (actor.role === Role.STOREKEEPER && row.createdById === actor.userId) {
    const open = now.getTime() - (row.editWindowFrom ?? row.createdAt).getTime() < WINDOW_MS;
    return open ? { void: true, correct: true, requestEdit: false } : { void: false, correct: false, requestEdit: true };
  }
  return NOTHING;
}
