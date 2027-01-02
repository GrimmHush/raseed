import { useCallback, useEffect, useRef, useState } from 'react';
import { countedQtySchema, dec, ERROR_CODES, STOCK_COUNT_SAVE_MAX, type StockCountLine } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { useAuth } from '../../auth/AuthProvider';
import { keptCounts, sameCount, type CountedWhen, type Draft, type Entry, type OwnCounts } from '../../offline/keptCounts';
import { suppressUnloadWarning } from '../../pwa/dirtyForm';
import { isStaleWrite } from '../StaleWriteAlert';
import { timed, toServer } from './serverClock';

/**
 * Why a typed count is still unsaved: it is not a number; someone else saved the line meanwhile; or the page was dropped
 * while it was typed, so that it may be half a number.
 */
export type DraftMark = 'invalid' | 'stale' | 'half';

/** A save without an answer for this long leaves its lines marked as not saved. */
const SLOW_MS = 3_000;

const without = <T,>(all: Record<string, T>, ids: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(id)));
/** Whether the line is as this count of the user left it: a save that landed though its answer was lost. */
export const isAsSent = (sent: Entry, line: StockCountLine, userId: string | undefined): boolean =>
  sent.lineId === line.id && sent.version + 1 === line.version && same(sent.countedQty, line.countedQty) && (line.countedQty === null || line.countedBy?.id === userId);
const same = (a: string | null, b: string | null) => (a === null || b === null ? a === b : dec(a).equals(dec(b)));

/**
 * What is typed on a count sheet and not saved yet. Saves run one after another, each with the line's version as the one
 * before it left it, and say when they were sent and how long ago the count was made, so that one sent late, or long on its
 * way, is compared with the books of its own moment. A save that fails keeps what was typed, and the next save sends it
 * along. A line someone else saved meanwhile (STALE_WRITE) is shown as they left it and waits for the person's choice,
 * whatever is typed in it until then: nothing of theirs is overwritten unasked. This sheet's own save is no one else's,
 * though its answer was lost.
 *
 * All of it is kept on this device too (D-246): a phone may drop the page while it waits for a signal, and the sheet then
 * opens with it again and sends it. What is in a box when another app takes over may be half a number. It is not saved then,
 * and after a dropped page it waits until the person has said that it is whole.
 */
export function useCountDrafts({ countId, own, canCount, lines, onLines, onClosed }: {
  countId: string;
  /** Where the counts are kept, with what was there; null for a reader who can save nothing now. */
  own: OwnCounts | null;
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
    const drafts = Object.entries(own?.kept.drafts ?? {}).filter(([id]) => lines.some((line) => line.id === id));
    // Of two, the one typed last: its box gets the focus.
    return { drafts, half: drafts.filter(([, draft]) => draft.half).sort(([, a], [, b]) => b.at - a.at)[0]?.[0] };
  });
  const [drafts, setDraftState] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(restored.drafts.map(([id, { text, at, onPaper, version }]) => [id, { text, at, onPaper, version }])));
  const [marks, setMarks] = useState<Record<string, DraftMark>>(() =>
    Object.fromEntries(restored.drafts.filter(([, draft]) => draft.half).map(([id]) => [id, 'half' as const])));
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
  const typing = useRef<{ id: string; typed: boolean } | null>(null);
  /** The boxes left since the sheet opened: a number that a dropped page left half typed goes on only until then. */
  const gone = useRef(new Set<string>());
  /** What was sent and not answered: it may have been saved. */
  const unanswered = useRef<Entry[]>(own?.kept.sent ?? []);

  const remember = (next: readonly StockCountLine[]) => {
    for (const line of next) if (line.version >= (known.current.get(line.id)?.version ?? 0)) known.current.set(line.id, line);
  };
  useEffect(() => remember(lines), [lines]);

  /** The line another app interrupted: no save but one of its own takes it along until its box is entered and left. */
  const [interrupted, setInterrupted] = useState<string | null>(restored.half ?? null);
  const interruptedNow = useRef(interrupted);
  /** `dropped`: no longer to be kept. `stored`: something is, as it is now. */
  const keeping = useRef({ dropped: false, stored: restored.drafts.length > 0 && !own?.from });
  const open = useRef(canCount);
  open.current = canCount;
  const store = useCallback(() => {
    if (!own || !open.current) return;
    // Gone from under the sheet: the person logged out, here or in another tab. An answer that comes after that brings nothing back.
    if (keeping.current.stored && !keptCounts.has(own.key)) keeping.current.dropped = true;
    if (keeping.current.dropped) return;
    const half = (id: string) => (typing.current?.typed && typing.current.id === id) || interruptedNow.current === id || marksNow.current[id] === 'half';
    const now = Object.entries(typedNow.current).map(([id, draft]) => [id, half(id) ? { ...draft, half: true } : draft] as const);
    const sent = unanswered.current.filter((e) => e.lineId in typedNow.current);
    keeping.current.stored = keptCounts.write(own, { drafts: Object.fromEntries(now), sent }) && now.length > 0;
  }, [own]);
  const drop = useCallback(() => {
    keeping.current.dropped = true;
    if (own) keptCounts.write(own, { drafts: {}, sent: [] });
  }, [own]);
  const interrupt = useCallback((id: string | null) => {
    interruptedNow.current = id;
    setInterrupted(id);
  }, []);
  /** Another app is in front, or the screen went dark. */
  const keep = useCallback(() => {
    const at = typing.current;
    if (!at?.typed || !(at.id in typedNow.current)) return;
    interrupt(at.id);
    store();
  }, [interrupt, store]);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') keep(); };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [keep]);
  useEffect(() => {
    if (!own) return undefined;
    let held = own.held ?? keptCounts.hold(own.key);
    // It is this effect's now. Run again, as StrictMode does, it asks for a new one.
    own.held = undefined;
    /** Another tab took the counts over: this page is out of date. */
    const taken = () => {
      if (!keeping.current.stored || keptCounts.has(own.key)) return;
      suppressUnloadWarning();
      window.location.reload();
    };
    // The browser may set the page aside and bring it back, as Back does. Meanwhile its counts are anyone's to take over.
    const aside = (event: PageTransitionEvent) => { if (event.persisted) held.letGo(); };
    const back = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      held = keptCounts.hold(own.key);
      taken();
      // A tab that is just taking them over holds the key until it has them.
      void held.got.then(taken);
    };
    window.addEventListener('pagehide', aside);
    window.addEventListener('pageshow', back);
    return () => {
      window.removeEventListener('pagehide', aside);
      window.removeEventListener('pageshow', back);
      // The answer to a save on its way still changes what is kept.
      void queue.current.finally(() => held.letGo());
    };
  }, [own]);

  const writeDrafts = useCallback((next: Record<string, Draft>) => {
    typedNow.current = next;
    setDraftState(next);
    if (interruptedNow.current !== null && !(interruptedNow.current in next)) interrupt(null);
    store();
  }, [interrupt, store]);
  const writeMarks = useCallback((next: Record<string, DraftMark>) => { marksNow.current = next; setMarks(next); }, []);

  const setDraft = useCallback((id: string, text: string, when: CountedWhen) => {
    const was = typedNow.current[id];
    const version = was?.version ?? known.current.get(id)?.version ?? 0;
    typing.current = { id, typed: true };
    // The rest of a half typed number does not go over from paper to the screen, or back. Once emptied, the box takes a new one.
    const goesOn = was && was.text !== '' && (was.onPaper || when.onPaper) && !gone.current.has(id) && restored.drafts.some(([line, draft]) => line === id && draft.half);
    const { at, onPaper } = goesOn ? was : when;
    writeDrafts({ ...typedNow.current, [id]: { text, at, onPaper, version } });
    // A clash stays until it is answered.
    if (marksNow.current[id] !== 'stale') writeMarks(without(marksNow.current, [id]));
  }, [restored, writeDrafts, writeMarks]);
  const discard = useCallback((id: string) => {
    writeDrafts(without(typedNow.current, [id]));
    writeMarks(without(marksNow.current, [id]));
  }, [writeDrafts, writeMarks]);

  /** What went wrong, or null: a clash is not a failure, its line is marked. */
  const send = useCallback(async (batch: Entry[]): Promise<unknown> => {
    if (batch.length === 0) return null;
    const settled = (entries: Entry[]) =>
      writeDrafts(without(typedNow.current, entries.filter((e) => typedNow.current[e.lineId] === e.typed).map((e) => e.lineId)));
    // Said before it goes: a page that is dropped now never learns whether it arrived.
    const before = unanswered.current;
    unanswered.current = [...before, ...batch.filter((e) => !before.some((u) => u.lineId === e.lineId && u.version === e.version && sameCount(u.typed, e.typed)))];
    store();
    try {
      const now = Date.now();
      const sentAt = toServer(now);
      const saved = await timed(() => api.saveStockCountLines(countId, {
        sentAt: new Date(sentAt).toISOString(),
        // A paper's time is a true one: taken from the time of sending that goes with it, it arrives to the minute.
        lines: batch.map(({ lineId, version, countedQty, typed }) => ({ lineId, version, countedQty, countedAgoMs: Math.max(0, (typed.onPaper ? sentAt : now) - typed.at) })),
      }, userId === undefined ? undefined : { expectUserId: userId }));
      unanswered.current = before.filter((e) => !batch.some((b) => b.lineId === e.lineId));
      remember(saved.lines);
      onLines(saved.lines);
      settled(batch);
      // Typed again while it was being saved: the newer one stays a draft, even at the same number, and replaces this one.
      const newer = saved.lines.filter((line) => line.id in typedNow.current);
      writeDrafts({ ...typedNow.current, ...Object.fromEntries(newer.map(({ id, version }) => [id, { ...typedNow.current[id]!, version }])) });
      return null;
    } catch (error) {
      if (error instanceof ApiError && error.status !== 0 && error.status < 500) {
        unanswered.current = before;
        store();
      }
      const current = isStaleWrite(error) ? (error as ApiError).details?.current : undefined;
      if (!Array.isArray(current) || current.length === 0) {
        const code = error instanceof ApiError ? error.code : null;
        if (code === ERROR_CODES.STOCK_COUNT_CLOSED || code === ERROR_CODES.PROJECT_ARCHIVED) onClosed(error);
        return error;
      }
      const theirs = new Map((current as StockCountLine[]).map((line) => [line.id, line]));
      remember([...theirs.values()]);
      onLines([...theirs.values()]);
      const clash = batch.filter((e) => theirs.has(e.lineId));
      // Not theirs at all: an earlier save of this sheet that landed though its answer was lost.
      const landed = (e: Entry) => unanswered.current.find((u) => isAsSent(u, theirs.get(e.lineId)!, userId));
      const itself = (e: Entry) => { const there = landed(e); return there !== undefined && sameCount(there.typed, e.typed); };
      const agreed = clash.filter((e) => itself(e) || (!landed(e) && same(theirs.get(e.lineId)!.countedQty, e.countedQty)));
      // The same number is there already. Counted no earlier than this one, there is nothing to save. Counted before it,
      // this is a recount: it is saved for its time.
      const again = clash.filter((e) => {
        if (landed(e)) return !itself(e);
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
  }, [api, countId, onClosed, onLines, store, userId, writeDrafts, writeMarks]);

  /**
   * Saves everything typed and not saved yet, so that a count that failed goes with the next one. The box being typed in
   * when the save's turn comes is left out, unless `all`, and one that a dropped page left half typed always is. `over` names a line to save over what someone else left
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
        if ((!all && half && lineId !== over) || line === undefined || marksNow.current[lineId] === 'stale' || marksNow.current[lineId] === 'half') continue;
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

  // The sheet could be read, so there is a signal: what a dropped page left is sent, once.
  const sentKept = useRef(false);
  /** The first of those that the person has to answer for. */
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    if (sentKept.current || !restored.drafts.some(([, draft]) => !draft.half)) return;
    sentKept.current = true;
    void save().then(() => setRefused([...known.current.keys()].find((id) => id in marksNow.current && marksNow.current[id] !== 'half') ?? null));
  }, [restored, save]);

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
    /**
     * Whether its box, given the focus, goes on where it was left: what is in it was interrupted, or the window alone was `away`
     * from it. Once the box itself was left, going into it begins a new number, as in any other.
     */
    goesOn: useCallback((id: string, away: boolean) => interruptedNow.current === id || (marksNow.current[id] === 'half' && !gone.current.has(id)) || (away && typing.current?.id === id), []),
    keep,
    interrupted,
    /** The line that a dropped page left half typed, in its box again. */
    half: restored.half,
    refused,
    /** The person says that the number a dropped page left in this line is whole. */
    whole: useCallback((id: string) => {
      writeMarks(without(marksNow.current, [id]));
      if (interruptedNow.current === id) interrupt(null);
      store();
      void save();
    }, [interrupt, save, store, writeMarks]),
    /** The person leaves the sheet and lets go of what is unsaved. */
    drop,
    /**
     * Its box is left: what was typed in it is saved. Passing through sends nothing, or a save that fails would be repeated
     * as fast as the focus moves; what failed has its own times to go again.
     */
    leave: useCallback((id: string) => {
      const at = typing.current;
      typing.current = null;
      gone.current.add(id);
      if (interruptedNow.current === id) interrupt(null);
      if (!at?.typed) return;
      store();
      void save();
    }, [interrupt, save, store]),
    /** The lines whose count waits for the person, read after an awaited `save`. */
    marked: useCallback(() => Object.keys(marksNow.current), []),
    /** Whether anything typed is still unsaved, read after an awaited `save`. */
    hasDrafts: useCallback(() => Object.keys(typedNow.current).length > 0, []),
  };
}
