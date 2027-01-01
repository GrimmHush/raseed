import { useCallback, useEffect, useRef, useState } from 'react';
import { countedQtySchema, dec, ERROR_CODES, STOCK_COUNT_SAVE_MAX, type StockCountLine } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { isStaleWrite } from '../StaleWriteAlert';

/** Why a typed count is still unsaved: it is not a number, or someone else saved the line meanwhile. */
export type DraftMark = 'invalid' | 'stale';
/** `at` is this device's time when it was typed, or when the paper it is typed from was counted. */
interface Draft { text: string; at: number }
interface Entry { lineId: string; version: number; countedQty: string | null; typed: Draft }

const without = <T,>(all: Record<string, T>, ids: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(id)));
const same = (a: string | null, b: string | null) => (a === null || b === null ? a === b : dec(a).equals(dec(b)));

/**
 * What is typed on a count sheet and not saved yet. Saves run one after another, each with the line's version as the one
 * before it left it, and say how long ago the count was made, so that one sent late is compared with the books of its own
 * moment. A save that fails keeps what was typed, and the next save sends it along. A line someone else saved meanwhile (STALE_WRITE) is shown as
 * they left it and waits for the person's choice: nothing of theirs is overwritten unasked.
 */
export function useCountDrafts({ countId, lines, onLines, onClosed }: {
  countId: string;
  lines: readonly StockCountLine[];
  /** Lines as the server now has them. */
  onLines: (lines: StockCountLine[]) => void;
  /** The count was closed, or its project archived, meanwhile. */
  onClosed: (error: unknown) => void;
}) {
  const api = useApi();
  const [drafts, setDraftState] = useState<Record<string, Draft>>({});
  const [marks, setMarks] = useState<Record<string, DraftMark>>({});
  const [failure, setFailure] = useState<unknown>(null);
  // Read by the queued saves, which run after the render they were asked for in.
  const typedNow = useRef(drafts);
  const marksNow = useRef(marks);
  const known = useRef(new Map<string, StockCountLine>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** The line whose box has the focus: what is in it may be half a number. */
  const typing = useRef<string | null>(null);

  const remember = (next: readonly StockCountLine[]) => {
    for (const line of next) if (line.version >= (known.current.get(line.id)?.version ?? 0)) known.current.set(line.id, line);
  };
  useEffect(() => remember(lines), [lines]);

  const writeDrafts = useCallback((next: Record<string, Draft>) => { typedNow.current = next; setDraftState(next); }, []);
  const writeMarks = useCallback((next: Record<string, DraftMark>) => { marksNow.current = next; setMarks(next); }, []);

  const setDraft = useCallback((id: string, text: string, at: number) => {
    writeDrafts({ ...typedNow.current, [id]: { text, at } });
    writeMarks(without(marksNow.current, [id]));
  }, [writeDrafts, writeMarks]);
  const discard = useCallback((id: string) => {
    writeDrafts(without(typedNow.current, [id]));
    writeMarks(without(marksNow.current, [id]));
  }, [writeDrafts, writeMarks]);

  /** What went wrong, or null: a clash is not a failure, its line is marked. */
  const send = useCallback(async (batch: Entry[]): Promise<unknown> => {
    if (batch.length === 0) return null;
    // Typed again while it was being saved: the newer one stays a draft, even at the same number.
    const settled = (entries: Entry[]) =>
      writeDrafts(without(typedNow.current, entries.filter((e) => typedNow.current[e.lineId] === e.typed).map((e) => e.lineId)));
    try {
      const saved = await api.saveStockCountLines(countId, {
        lines: batch.map(({ lineId, version, countedQty, typed }) => ({ lineId, version, countedQty, countedAgoMs: Math.max(0, Date.now() - typed.at) })),
      });
      remember(saved.lines);
      onLines(saved.lines);
      settled(batch);
      return null;
    } catch (error) {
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
      // The same number is there already. Counted no earlier than this one, there is nothing to save: most often an
      // earlier save that landed though its answer was lost. Counted before it, this is a recount: it is saved for its time.
      const agreed = clash.filter((e) => same(theirs.get(e.lineId)!.countedQty, e.countedQty));
      const again = agreed.filter((e) => {
        const { version, countedAt } = theirs.get(e.lineId)!;
        return version > e.version && countedAt !== null && Date.parse(countedAt) < e.typed.at;
      });
      settled(agreed.filter((e) => !again.includes(e)));
      const open = clash.filter((e) => !agreed.includes(e) && typedNow.current[e.lineId] !== undefined);
      writeMarks({ ...marksNow.current, ...Object.fromEntries(open.map((e) => [e.lineId, 'stale' as const])) });
      // One stale line refuses the whole batch; the others are sent again without it.
      return send([
        ...batch.filter((e) => !theirs.has(e.lineId)),
        ...again.map((e) => ({ ...e, version: theirs.get(e.lineId)!.version })),
      ]);
    }
  }, [api, countId, onClosed, onLines, writeDrafts, writeMarks]);

  /**
   * Saves everything typed and not saved yet, so that a count that failed goes with the next one. The box that has the
   * focus when the save's turn comes is left out, unless `all`. `over` names a line to save over what someone else left
   * there.
   */
  const save = useCallback(({ over, all = false }: { over?: string; all?: boolean } = {}): Promise<void> => {
    const job = async () => {
      const batch: Entry[] = [];
      for (const [lineId, typed] of Object.entries(typedNow.current)) {
        const line = known.current.get(lineId);
        if ((!all && lineId === typing.current && lineId !== over) || line === undefined || (marksNow.current[lineId] === 'stale' && lineId !== over)) continue;
        const value = typed.text.trim();
        if (value !== '' && !countedQtySchema.safeParse(value).success) {
          writeMarks({ ...marksNow.current, [lineId]: 'invalid' });
        } else if (value === '' && line.countedQty === null) {
          discard(lineId);
        } else {
          writeMarks(without(marksNow.current, [lineId]));
          batch.push({ lineId, version: line.version, countedQty: value === '' ? null : value, typed });
        }
      }
      let failed: unknown = null;
      for (let i = 0; i < batch.length && failed === null; i += STOCK_COUNT_SAVE_MAX) failed = await send(batch.slice(i, i + STOCK_COUNT_SAVE_MAX));
      // A box still being typed in was left out: what failed before may be in it.
      const left = Object.keys(typedNow.current).some((id) => marksNow.current[id] === undefined);
      setFailure((before: unknown) => failed ?? (left ? before : null));
    };
    queue.current = queue.current.then(job);
    return queue.current;
  }, [discard, send, writeMarks]);

  return {
    drafts,
    marks,
    failure,
    setDraft,
    discard,
    save,
    /** The line whose box has the focus, or null once it is left. */
    setTyping: useCallback((id: string | null) => { typing.current = id; }, []),
    /** The lines whose count waits for the person, read after an awaited `save`. */
    marked: useCallback(() => Object.keys(marksNow.current), []),
    /** Whether anything typed is still unsaved, read after an awaited `save`. */
    hasDrafts: useCallback(() => Object.keys(typedNow.current).length > 0, []),
  };
}
