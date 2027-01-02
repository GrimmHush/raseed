import { useCallback, useState } from 'react';
import { dayInZone, timeInZone } from '@raseed/shared';
import { useCompanyTimeZone } from '../../auth/AuthProvider';
import { keptCounts } from '../../offline/keptCounts';

/** An instant as a `datetime-local` value in the company's zone, and back. */
export const toLocal = (at: number | string, zone: string) => `${dayInZone(new Date(at), zone)}T${timeInZone(new Date(at), zone)}`;
export function fromLocal(value: string, zone: string): number {
  const wall = Date.parse(`${value}:00Z`);
  if (Number.isNaN(wall)) return NaN;
  const offset = (at: number) => Date.parse(`${toLocal(at, zone)}:00Z`) - at;
  // Twice: near a clock change the first guess reads the offset on its wrong side.
  return wall - offset(wall - offset(wall));
}

/** Typing in a paper sheet: `time` is when it was counted, '' while that is not given. Null: counting on the screen. */
export interface PaperSheet { time: string; /** It goes on from an earlier opening of the sheet, and nobody has said so since. */ again: boolean }

/**
 * Whether the sheet is typed in from paper, remembered on this device for the user and the stock count (D-246): a page that
 * was closed half way through the paper would otherwise date the rest of it now. On a later day the time has to be given
 * again, so that what is counted on the screen then is not dated by an old paper.
 */
export function usePaper(userId: string | undefined, countId: string): [PaperSheet | null, (time: string | null, again?: boolean) => void] {
  const zone = useCompanyTimeZone();
  const [paper, setPaper] = useState<PaperSheet | null>(() => {
    const kept = userId === undefined ? null : keptCounts.paper(userId, countId);
    if (!kept) return null;
    return { time: kept.at === null || kept.on !== dayInZone(new Date(), zone) ? '' : toLocal(kept.at, zone), again: true };
  });
  const change = useCallback((time: string | null, again = false) => {
    setPaper(time === null ? null : { time, again });
    if (userId === undefined) return;
    const at = time === null ? NaN : fromLocal(time, zone);
    keptCounts.setPaper(userId, countId, time === null ? null : { at: Number.isNaN(at) ? null : at, on: dayInZone(new Date(), zone) });
  }, [countId, userId, zone]);
  return [paper, change];
}
