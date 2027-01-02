import { useCallback, useEffect, useRef, useState } from 'react';
import { countedQtySchema, dec, ERROR_CODES, STOCK_COUNT_SAVE_MAX, type StockCountLine } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { useAuth } from '../../auth/AuthProvider';
import { isStaleWrite } from '../StaleWriteAlert';
import { keptCount } from './keptCount';
import { timed, toServer } from './serverClock';

/** Why a typed count is still unsaved: it is not a number, or someone else saved the line meanwhile. */
export type DraftMark = 'invalid' | 'stale';
/** When a count was made: by this device's clock as it was typed, or the true time written on the paper it is typed from. */
export interface CountedWhen { at: number; onPaper: boolean }
/**
 * `version` is the line as the person saw it when they began to type: what arrives under a draft later does not change what
 * it may replace.
 */
interface Draft extends CountedWhen { text: string; version: number }
interface Entry { lineId: string; version: number; countedQty: string | null; typed: Draft }

/** A save without an answer for this long leaves its lines marked as not saved. */
const SLOW_MS = 3_000;

const without = <T,>(all: Record<string, T>, ids: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(id)));
const same = (a: string | null, b: string | null) => (a === null || b === null ? a === b : dec(a).equals(dec(b)));

/**
 * What is typed on a count sheet and not saved yet. Saves run one after another, each with the line's version as the one
 * before it left it, and say when they were sent and how long ago the count was made, so that one sent late, or long on its
 * way, is compared with the books of its own moment. A save that fails keeps what was typed, and the next save sends it
 * along. A line someone else saved meanwhile (STALE_WRITE) is shown as they left it and waits for the person's choice,
 * whatever is typed in it until then: nothing of theirs is overwritten unasked. This sheet's own save is no one else's,
 * though its answer was lost.
 *
 * What is in a box when another app takes over may be half a number (D-246). It is not saved then, but kept on this device: a
 * phone may drop the page meanwhile, and the sheet then opens with it in its box again.
 */
export function useCountDrafts({ countId, canCount, lines, onLines, onClosed }: {
  countId: string;
  canCount: boolean;
  lines: readonly StockCountLine[];
  /** Lines as the server now has them. */
  onLines: (lines: StockCountLine[]) => void;
  /** The count was closed, or its project archived, meanwhile. */
  onClosed: (error: unknown) => void;
}) {
  const api = useApi();
  const userId = useAuth().session?.user.id;
  const [restored] = useState(() => {
    const kept = userId && canCount ? keptCount.read(userId, countId) : null;
    return kept && lines.some((line) => line.id === kept.lineId) ? kept : null;
  });
  const [drafts, setDraftState] = useState<Record<string, Draft>>(() => {
    if (!restored) return {};
    const { lineId, text, at, onPaper, version } = restored;
    return { [lineId]: { text, at, onPaper, version } };
  });
  const [marks, setMarks] = useState<Record<string, DraftMark>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [slow, setSlow] = useState(false);
  // Read by the queued saves, which run after the render they were asked for in.
  const typedNow = useRef(drafts);
  const marksNow = useRef(marks);
  const known = useRef(new Map<string, StockCountLine>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waitingJobs = useRef(0);
  /** The line whose box has the focus and was typed in since: what is in it may be half a number. */
  const typing = useRef<{ id: string; typed: boolean } | null>(restored && { id: restored.lineId, typed: true });
  /** What was sent and not answered: it may have been saved. */
  const unanswered = useRef<Entry[]>([]);

  const remember = (next: readonly StockCountLine[]) => {
    for (const line of next) if (line.version >= (known.current.get(line.id)?.version ?? 0)) known.current.set(line.id, line);
  };
  useEffect(() => remember(lines), [lines]);

  /** The line another app interrupted: no save but one of its own takes it along until its box is entered and left. */
  const [interrupted, setInterrupted] = useState<string | null>(restored && restored.lineId);
  const interruptedNow = useRef(interrupted);
  const forget = useCallback(() => {
    interruptedNow.current = null;
    setInterrupted(null);
    if (userId) keptCount.forget(userId, countId);
  }, [countId, userId]);
  /** Another app is in front, or the screen went dark. */
  const keep = useCallback(() => {
    const at = typing.current;
    const draft = at?.typed ? typedNow.current[at.id] : undefined;
    if (!at || !draft) return;
    interruptedNow.current = at.id;
    setInterrupted(at.id);
    if (userId) keptCount.write(userId, countId, { lineId: at.id, ...draft });
  }, [countId, userId]);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') keep(); };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [keep]);
  // A sheet that is left took its question with it: nothing of it comes back. A page that is dropped does not get here.
  useEffect(() => forget, [forget]);

  const writeDrafts = useCallback((next: Record<string, Draft>) => {
    typedNow.current = next;
    setDraftState(next);
    if (interruptedNow.current !== null && !(interruptedNow.current in next)) forget();
  }, [forget]);
  const writeMarks = useCallback((next: Record<string, DraftMark>) => { marksNow.current = next; setMarks(next); }, []);

  const setDraft = useCallback((id: string, text: string, when: CountedWhen) => {
    const version = typedNow.current[id]?.version ?? known.current.get(id)?.version ?? 0;
    writeDrafts({ ...typedNow.current, [id]: { text, ...when, version } });
    typing.current = { id, typed: true };
    // A clash stays until it is answered.
    if (marksNow.current[id] === 'invalid') writeMarks(without(marksNow.current, [id]));
  }, [writeDrafts, writeMarks]);
  const discard = useCallback((id: string) => {
    writeDrafts(without(typedNow.current, [id]));
    writeMarks(without(marksNow.current, [id]));
  }, [writeDrafts, writeMarks]);

  /** What went wrong, or null: a clash is not a failure, its line is marked. */
  const send = useCallback(async (batch: Entry[]): Promise<unknown> => {
    if (batch.length === 0) return null;
    const settled = (entries: Entry[]) =>
      writeDrafts(without(typedNow.current, entries.filter((e) => typedNow.current[e.lineId] === e.typed).map((e) => e.lineId)));
    try {
      const now = Date.now();
      const sentAt = toServer(now);
      const saved = await timed(() => api.saveStockCountLines(countId, {
        sentAt: new Date(sentAt).toISOString(),
        // A paper's time is a true one: taken from the time of sending that goes with it, it arrives to the minute.
        lines: batch.map(({ lineId, version, countedQty, typed }) => ({ lineId, version, countedQty, countedAgoMs: Math.max(0, (typed.onPaper ? sentAt : now) - typed.at) })),
      }));
      remember(saved.lines);
      onLines(saved.lines);
      settled(batch);
      // Typed again while it was being saved: the newer one stays a draft, even at the same number, and replaces this one.
      const newer = saved.lines.filter((line) => line.id in typedNow.current);
      writeDrafts({ ...typedNow.current, ...Object.fromEntries(newer.map(({ id, version }) => [id, { ...typedNow.current[id]!, version }])) });
      if (newer.some((line) => line.id === interruptedNow.current)) keep();
      unanswered.current = unanswered.current.filter((e) => !batch.some((b) => b.lineId === e.lineId));
      return null;
    } catch (error) {
      const current = isStaleWrite(error) ? (error as ApiError).details?.current : undefined;
      if (!Array.isArray(current) || current.length === 0) {
        const code = error instanceof ApiError ? error.code : null;
        if (code === ERROR_CODES.STOCK_COUNT_CLOSED || code === ERROR_CODES.PROJECT_ARCHIVED) onClosed(error);
        if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
          unanswered.current = [...unanswered.current, ...batch.filter((e) => !unanswered.current.some((u) => u.typed === e.typed && u.version === e.version))];
        }
        return error;
      }
      const theirs = new Map((current as StockCountLine[]).map((line) => [line.id, line]));
      remember([...theirs.values()]);
      onLines([...theirs.values()]);
      const clash = batch.filter((e) => theirs.has(e.lineId));
      // Not theirs at all: an earlier save of this sheet that landed though its answer was lost.
      const landed = (e: Entry) => unanswered.current.find((u) => {
        const { version, countedQty, countedBy } = theirs.get(e.lineId)!;
        return u.lineId === e.lineId && u.version + 1 === version && same(u.countedQty, countedQty) && (countedQty === null || countedBy?.id === userId);
      });
      const agreed = clash.filter((e) => landed(e)?.typed === e.typed || (!landed(e) && same(theirs.get(e.lineId)!.countedQty, e.countedQty)));
      // The same number is there already. Counted no earlier than this one, there is nothing to save. Counted before it,
      // this is a recount: it is saved for its time.
      const again = clash.filter((e) => {
        if (landed(e)) return landed(e)!.typed !== e.typed;
        const { version, countedAt } = theirs.get(e.lineId)!;
        return agreed.includes(e) && version > e.version && countedAt !== null && Date.parse(countedAt) < (e.typed.onPaper ? e.typed.at : toServer(e.typed.at));
      });
      settled(agreed.filter((e) => !again.includes(e)));
      const open = clash.filter((e) => !agreed.includes(e) && !again.includes(e) && typedNow.current[e.lineId] !== undefined);
      writeMarks({ ...marksNow.current, ...Object.fromEntries(open.map((e) => [e.lineId, 'stale' as const])) });
      // One stale line refuses the whole batch; the others are sent again without it.
      return send([
        ...batch.filter((e) => !theirs.has(e.lineId)),
        ...again.map((e) => ({ ...e, version: theirs.get(e.lineId)!.version })),
      ]);
    }
  }, [api, countId, keep, onClosed, onLines, userId, writeDrafts, writeMarks]);

  /**
   * Saves everything typed and not saved yet, so that a count that failed goes with the next one. The box being typed in
   * when the save's turn comes is left out, unless `all`. `over` names a line to save over what someone else left
   * there. That answer holds for what they left, however often it has to be sent.
   */
  const save = useCallback(({ over, all = false }: { over?: string; all?: boolean } = {}): Promise<void> => {
    const mine = over === undefined ? undefined : typedNow.current[over];
    if (over !== undefined && mine) {
      writeDrafts({ ...typedNow.current, [over]: { ...mine, version: known.current.get(over)?.version ?? mine.version } });
      writeMarks(without(marksNow.current, [over]));
    }
    const job = async () => {
      const batch: Entry[] = [];
      for (const [lineId, typed] of Object.entries(typedNow.current)) {
        const line = known.current.get(lineId);
        const half = (typing.current?.typed && lineId === typing.current.id) || lineId === interruptedNow.current;
        if ((!all && half && lineId !== over) || line === undefined || marksNow.current[lineId] === 'stale') continue;
        const value = typed.text.trim();
        if (value !== '' && !countedQtySchema.safeParse(value).success) {
          writeMarks({ ...marksNow.current, [lineId]: 'invalid' });
        } else if (value === '' && line.countedQty === null && !unanswered.current.some((u) => u.lineId === lineId)) {
          // Nothing to take back. A count whose answer was lost may be there, so that one is cleared as any other.
          discard(lineId);
        } else {
          writeMarks(without(marksNow.current, [lineId]));
          batch.push({ lineId, version: typed.version, countedQty: value === '' ? null : value, typed });
        }
      }
      let failed: unknown = null;
      for (let i = 0; i < batch.length && failed === null; i += STOCK_COUNT_SAVE_MAX) failed = await send(batch.slice(i, i + STOCK_COUNT_SAVE_MAX));
      // A box still being typed in was left out. Nothing else to send: what failed before may be in it.
      const left = batch.length === 0 && Object.keys(typedNow.current).some((id) => marksNow.current[id] === undefined);
      setFailure((before: unknown) => failed ?? (left ? before : null));
    };
    waitingJobs.current += 1;
    setSaving(true);
    queue.current = queue.current.then(async () => {
      const timer = setTimeout(() => setSlow(true), SLOW_MS);
      try {
        await job();
      } finally {
        clearTimeout(timer);
        setSlow(false);
        waitingJobs.current -= 1;
        if (waitingJobs.current === 0) setSaving(false);
      }
    });
    return queue.current;
  }, [discard, send, writeDrafts, writeMarks]);

  return {
    drafts,
    marks,
    failure,
    /** A save is on its way or waits its turn. */
    saving,
    /** The save under way has had no answer for a few seconds. */
    slow,
    setDraft,
    discard,
    save,
    /** The line whose box has the focus now. */
    enter: useCallback((id: string) => { typing.current = { id, typed: false }; }, []),
    /** Whether its box, given the focus, goes on where it was left: what is in it was interrupted, or the window alone was `away` from it. */
    goesOn: useCallback((id: string, away: boolean) => interruptedNow.current === id || (away && typing.current?.id === id), []),
    keep,
    interrupted,
    /** What this device kept of a page that was dropped, and is in its box again. */
    restored,
    /**
     * Its box is left: what was typed in it is saved. Passing through sends nothing, or a save that fails would be repeated
     * as fast as the focus moves; what failed has its own times to go again.
     */
    leave: useCallback(() => {
      const at = typing.current;
      typing.current = null;
      if (at && at.id === interruptedNow.current) forget();
      else if (!at?.typed) return;
      void save();
    }, [forget, save]),
    /** The lines whose count waits for the person, read after an awaited `save`. */
    marked: useCallback(() => Object.keys(marksNow.current), []),
    /** Whether anything typed is still unsaved, read after an awaited `save`. */
    hasDrafts: useCallback(() => Object.keys(typedNow.current).length > 0, []),
  };
}
