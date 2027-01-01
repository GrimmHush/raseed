import { useCallback, useEffect, useRef, useState } from 'react';
import { countedQtySchema, dec, ERROR_CODES, STOCK_COUNT_SAVE_MAX, type StockCountLine } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { isStaleWrite } from '../StaleWriteAlert';

/** Why a typed count is still unsaved: it is not a number, or someone else saved the line meanwhile. */
export type DraftMark = 'invalid' | 'stale';
interface Entry { lineId: string; version: number; countedQty: string | null; typed: string }

const without = <T,>(all: Record<string, T>, ids: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(id)));
const same = (a: string | null, b: string | null) => (a === null || b === null ? a === b : dec(a).equals(dec(b)));

/**
 * What is typed on a count sheet and not saved yet. Saves run one after another, each with the line's version as the one
 * before it left it. A save that fails keeps what was typed. A line someone else saved meanwhile (STALE_WRITE) is shown as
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
  const [drafts, setDraftState] = useState<Record<string, string>>({});
  const [marks, setMarks] = useState<Record<string, DraftMark>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [running, setRunning] = useState(0);
  // Read by the queued saves, which run after the render they were asked for in.
  const typedNow = useRef(drafts);
  const marksNow = useRef(marks);
  const known = useRef(new Map<string, StockCountLine>());
  const queue = useRef<Promise<void>>(Promise.resolve());

  const remember = (next: readonly StockCountLine[]) => {
    for (const line of next) if (line.version >= (known.current.get(line.id)?.version ?? 0)) known.current.set(line.id, line);
  };
  useEffect(() => remember(lines), [lines]);

  const writeDrafts = useCallback((next: Record<string, string>) => { typedNow.current = next; setDraftState(next); }, []);
  const writeMarks = useCallback((next: Record<string, DraftMark>) => { marksNow.current = next; setMarks(next); }, []);

  const setDraft = useCallback((id: string, text: string) => {
    writeDrafts({ ...typedNow.current, [id]: text });
    writeMarks(without(marksNow.current, [id]));
  }, [writeDrafts, writeMarks]);
  const discard = useCallback((id: string) => {
    writeDrafts(without(typedNow.current, [id]));
    writeMarks(without(marksNow.current, [id]));
  }, [writeDrafts, writeMarks]);

  const send = useCallback(async (batch: Entry[]): Promise<void> => {
    if (batch.length === 0) return;
    // Typed again while it was being saved: the newer text stays a draft.
    const settled = (entries: Entry[]) =>
      writeDrafts(without(typedNow.current, entries.filter((e) => typedNow.current[e.lineId] === e.typed).map((e) => e.lineId)));
    try {
      const saved = await api.saveStockCountLines(countId, {
        lines: batch.map(({ lineId, version, countedQty }) => ({ lineId, version, countedQty })),
      });
      remember(saved.lines);
      onLines(saved.lines);
      settled(batch);
      setFailure(null);
    } catch (error) {
      const current = isStaleWrite(error) ? (error as ApiError).details?.current : undefined;
      if (!Array.isArray(current) || current.length === 0) {
        setFailure(error);
        const code = error instanceof ApiError ? error.code : null;
        if (code === ERROR_CODES.STOCK_COUNT_CLOSED || code === ERROR_CODES.PROJECT_ARCHIVED) onClosed(error);
        return;
      }
      const theirs = new Map((current as StockCountLine[]).map((line) => [line.id, line]));
      remember([...theirs.values()]);
      onLines([...theirs.values()]);
      const clash = batch.filter((e) => theirs.has(e.lineId));
      // The same count is there already: an earlier save that landed though its answer was lost.
      const agreed = clash.filter((e) => same(theirs.get(e.lineId)!.countedQty, e.countedQty));
      settled(agreed);
      const open = clash.filter((e) => !agreed.includes(e) && typedNow.current[e.lineId] !== undefined);
      writeMarks({ ...marksNow.current, ...Object.fromEntries(open.map((e) => [e.lineId, 'stale' as const])) });
      // One stale line refuses the whole batch; the others are sent again without it.
      await send(batch.filter((e) => !theirs.has(e.lineId)));
    }
  }, [api, countId, onClosed, onLines, writeDrafts, writeMarks]);

  /** Saves what is typed for these lines, all of them by default. `over` also saves over what someone else left. */
  const save = useCallback((ids?: readonly string[], over = false): Promise<void> => {
    const job = async () => {
      const batch: Entry[] = [];
      for (const lineId of ids ?? Object.keys(typedNow.current)) {
        const typed = typedNow.current[lineId];
        const line = known.current.get(lineId);
        if (typed === undefined || line === undefined || (marksNow.current[lineId] === 'stale' && !over)) continue;
        const value = typed.trim();
        if (value !== '' && !countedQtySchema.safeParse(value).success) {
          writeMarks({ ...marksNow.current, [lineId]: 'invalid' });
        } else if (value === '' && line.countedQty === null) {
          discard(lineId);
        } else {
          writeMarks(without(marksNow.current, [lineId]));
          batch.push({ lineId, version: line.version, countedQty: value === '' ? null : value, typed });
        }
      }
      for (let i = 0; i < batch.length; i += STOCK_COUNT_SAVE_MAX) await send(batch.slice(i, i + STOCK_COUNT_SAVE_MAX));
    };
    setRunning((n) => n + 1);
    queue.current = queue.current.then(job).finally(() => setRunning((n) => n - 1));
    return queue.current;
  }, [discard, send, writeMarks]);

  return {
    drafts,
    marks,
    failure,
    saving: running > 0,
    setDraft,
    discard,
    save,
    /** The lines whose count waits for the person, read after an awaited `save`. */
    marked: useCallback(() => Object.keys(marksNow.current), []),
    /** Whether anything typed is still unsaved, read after an awaited `save`. */
    hasDrafts: useCallback(() => Object.keys(typedNow.current).length > 0, []),
  };
}
