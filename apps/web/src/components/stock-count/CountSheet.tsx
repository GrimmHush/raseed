import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { dayInZone, formatInt, formatQtyUnit, searchFold, timeInZone, type LocaleValue, type StockCountLine, type StockCountView } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi, type ItemSummary } from '../../api/queries';
import { useAuth, useCompanyTimeZone } from '../../auth/AuthProvider';
import { useErrorText } from '../../auth/formErrors';
import { useCanWrite } from '../../auth/useSubscription';
import { keptCounts, type OwnCounts } from '../../offline/keptCounts';
import { useUnsavedChanges } from '../../pwa/unsavedChanges';
import { ItemPicker } from '../ItemPicker';
import { displayName } from '../itemName';
import { ReadOnlyReason } from '../ReadOnlyReason';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field } from '../ui/Field';
import { FieldError } from '../ui/FieldError';
import { Quantity } from '../ui/Figures';
import { Input } from '../ui/Input';
import { LoadingStatus } from '../ui/LoadingStatus';
import { westernDigits } from '../westernDigits';
import { fromLocal, toLocal, type PaperSheet } from './paper';
import { toServer } from './serverClock';
import { useCountDrafts, type DraftMark } from './useCountDrafts';

/** Rows drawn at once: a phone with a thousand boxes on it types slowly. The search finds the rest. */
const PAGE = 100;
/** How often counts that failed to save are sent again, beside the moment the connection returns. */
const RESEND_MS = 15_000;
/** Keys that move the caret: the number in the box is being changed, not typed anew. */
const CARET_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
/** How long after a press or the focus the browser may still put its own caret down (Safari does, after the click). */
const SETTLED_MS = 700;
/** A press on a button must not take the focus from the box first: leaving it saves, and what that moves swallows the press. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

const allSelected = (box: HTMLInputElement) => box.selectionStart === 0 && box.selectionEnd === box.value.length;

/** No answer, too many at once, or the server could not: the same save may go through later. Anything else is for the person. */
const mayPass = (failure: unknown) =>
  failure !== null && !(failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 429);

/**
 * Shows the whole line of a box, with what it says and its buttons. The focus alone does not: one that the box has already
 * scrolls nothing, and in Safari the selection made as it arrives calls its scrolling off.
 */
const bring = (box: HTMLElement, block: ScrollLogicalPosition) => box.closest('li')?.scrollIntoView?.({ block });

interface CountSheetProps {
  view: StockCountView;
  /** Typing in a paper sheet; null while counting on the screen (usePaper). */
  paper: PaperSheet | null;
  onPaper: (time: string | null, again?: boolean) => void;
  onLines: (lines: StockCountLine[]) => void;
  onClosed: (error: unknown) => void;
  /** Offered to the stores manager, once everything typed is saved. */
  onReview?: () => void;
}

/** Opens the sheet with the counts that a page dropped by the phone left on this device (D-246). Mounted anew for another user or count. */
export function CountSheet(props: CountSheetProps) {
  const { view } = props;
  const userId = useAuth().session?.user.id;
  const editable = useCanWrite() && view.canCount && userId !== undefined;
  const [own, setOwn] = useState<OwnCounts | null>(() => (editable ? keptCounts.start(userId, view.id) : null));
  const claiming = editable && own === null;
  useEffect(() => {
    if (!claiming) return undefined;
    let wanted = true;
    void keptCounts.claim(userId, view.id, () => wanted).then((mine) => {
      if (wanted) setOwn(mine);
      // Nobody is here to keep them any more: they stay where they are, for the next sheet.
      else mine?.held?.letGo();
    });
    return () => { wanted = false; };
  }, [claiming, userId, view.id]);
  return claiming ? <LoadingStatus shape="record" /> : <Sheet key={own?.key} {...props} own={own} />;
}

/** The items to count, one line each. Nobody sees the book quantity here; a reader who may not count sees the counts only. */
function Sheet({ view, own, paper: sheet, onPaper, onLines, onClosed, onReview }: CountSheetProps & { own: OwnCounts | null }) {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { forError } = useErrorText();
  const editable = useCanWrite() && view.canCount;
  const zone = useCompanyTimeZone();
  const { drafts, marks, failure, saving, slow, setDraft, discard, save, enter, goesOn, keep, interrupted, half, refused, whole, leave, drop, marked, hasDrafts } = useCountDrafts({ countId: view.id, own, canCount: view.canCount, lines: view.lines, onLines, onClosed });
  const { guard } = useUnsavedChanges(editable && Object.keys(drafts).length > 0, saving && !slow, hasDrafts, drop);
  const [search, setSearch] = useState('');
  const [onlyUncounted, setOnlyUncounted] = useState(false);
  // Counted while only the uncounted show: such a line stays until the filter is set again, so nothing moves under the finger.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = useState(() => Math.max(1, Math.ceil((view.lines.findIndex((line) => line.id === half) + 1) / PAGE)) * PAGE);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // A line to bring into view and focus: an added item, or the one that held the review back (said beside the button).
  // While the time of a paper is asked for, no box can be typed in: the question stays in view.
  const [target, setTarget] = useState<{ lineId: string } | null>(half === undefined || sheet?.time === '' ? null : { lineId: half });
  useEffect(() => {
    if (!target) return undefined;
    const focus = () => {
      const box = document.getElementById(`count-${target.lineId}`);
      box?.focus();
      // To the top: a phone's keyboard may cover the lower half.
      if (box) bring(box, 'start');
      return !box?.closest('[hidden]');
    };
    if (focus()) return undefined;
    // The page's first load is held hidden for a moment (useShellSettled), and nothing in it takes the focus until it shows.
    const shown = new MutationObserver(() => { if (focus()) shown.disconnect(); });
    shown.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    return () => shown.disconnect();
  }, [target]);
  const [held, setHeld] = useState(false);
  /** The button whose saving is awaited. */
  const [busy, setBusy] = useState<'retry' | 'review' | null>(null);
  const paper = sheet?.time ?? null;
  const paperAt = paper === null ? null : fromLocal(paper, zone);
  const paperOk = paperAt === null || (paperAt >= fromLocal(toLocal(view.createdAt, zone), zone) && paperAt <= toServer(Date.now()));

  const keys = useMemo(
    () => new Map(view.lines.map(({ id, item }) => [id, searchFold([item.code, item.nameEn, item.nameAr].join('\n'))])),
    [view.lines],
  );
  const wanted = searchFold(search);
  const matching = view.lines.filter((line) =>
    keys.get(line.id)!.includes(wanted) && (!onlyUncounted || line.countedQty === null || line.id in drafts || kept.has(line.id)));
  const unsaved = Object.keys(drafts).length;
  const drawn = matching.slice(0, limit);
  /** Lines that wait for the person where nobody sees them: beyond the end of the page, or not found by the search. */
  const unseen = view.lines.filter((line) => line.id in marks && !drawn.includes(line));

  // What failed is sent again by itself.
  const waiting = view.canCount && mayPass(failure) && unsaved > Object.keys(marks).length;
  useEffect(() => {
    if (!waiting) return undefined;
    const resend = () => void save();
    window.addEventListener('online', resend);
    const timer = setInterval(resend, RESEND_MS);
    return () => { window.removeEventListener('online', resend); clearInterval(timer); };
  }, [waiting, save]);

  /** Enter saves and goes on to the next box. */
  function next(event: KeyboardEvent<HTMLInputElement>, lineId: string) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (marks[lineId] === 'half') whole(lineId);
    const boxes = [...(list.current?.querySelectorAll('input') ?? [])];
    const after = boxes[boxes.indexOf(event.currentTarget) + 1];
    if (after) {
      after.focus();
      bring(after, 'nearest');
    } else event.currentTarget.blur();
  }

  async function add(item: ItemSummary) {
    setAddError(null);
    try {
      const line = await api.addStockCountItem(view.id, { itemId: item.id });
      onLines([line]);
      setAdding(false);
      setOnlyUncounted(false);
      setSearch(item.code);
      setTarget({ lineId: line.id });
    } catch (error) {
      setAddError(forError(error));
    }
  }

  /** Brings a line into view and to the person, whatever hides it: the search, the filter or the end of the page. */
  const show = useCallback((lineId: string) => {
    setSearch('');
    setOnlyUncounted(false);
    setLimit((now) => Math.max(now, Math.ceil((view.lines.findIndex((line) => line.id === lineId) + 1) / PAGE) * PAGE));
    setTarget({ lineId });
  }, [view.lines]);
  // Of what was sent as the sheet opened, one waits for an answer: shown to a person who has done nothing here yet. Where the
  // focus is does not tell: scrolling leaves it, and in Safari so does a press on a tick box.
  const acted = useRef(false);
  useEffect(() => {
    const act = () => { acted.current = true; };
    const ways = ['pointerdown', 'wheel', 'keydown'] as const;
    ways.forEach((way) => document.addEventListener(way, act, true));
    return () => ways.forEach((way) => document.removeEventListener(way, act, true));
  }, []);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (refused === null || shown.current === refused) return;
    shown.current = refused;
    if (!acted.current && !(document.activeElement instanceof HTMLInputElement)) show(refused);
  }, [refused, show]);

  async function retry() {
    setBusy('retry');
    await save({ all: true });
    setBusy(null);
  }

  async function review() {
    setBusy('review');
    await save({ all: true });
    setBusy(null);
    if (!hasDrafts()) {
      onReview?.();
      return;
    }
    const first = view.lines.find((line) => marked().includes(line.id));
    if (!first) return;
    setHeld(true);
    show(first.id);
  }

  return (
    <Card title={t('sheet.title')}>
      <div className="space-y-4">
        {view.canCount && <p className="text-sm text-ink-muted">{t('sheet.hint')}</p>}
        {view.canCount && <ReadOnlyReason />}
        <Field id="count-search" label={t('sheet.search')}>
          <Input type="search" autoComplete="off" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(PAGE); }} />
        </Field>
        <label className="flex min-h-11 w-fit items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-5 accent-brand-700"
            checked={onlyUncounted}
            onChange={(event) => { setOnlyUncounted(event.target.checked); setKept(new Set()); setLimit(PAGE); }}
          />
          {t('sheet.uncounted')}
        </label>
        {editable && (
          <label className="flex min-h-11 w-fit items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              className="size-5 accent-brand-700"
              checked={paper !== null}
              onChange={(event) => onPaper(event.target.checked ? '' : null)}
            />
            {t('sheet.paper')}
          </label>
        )}
        {editable && sheet?.again && (
          <Alert tone="warning">
            <p>{t(paper === '' ? 'sheet.paperAgainAt' : 'sheet.paperAgain')}</p>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => onPaper(null)}>{t('sheet.onScreen')}</Button>
          </Alert>
        )}
        {editable && paper !== null && (
          <Field id="count-paper-at" label={t('sheet.paperAt')} hint={t('sheet.paperHint')} error={paper !== '' && !paperOk ? t('sheet.paperInvalid') : undefined}>
            <Input type="datetime-local" ltr value={paper} min={toLocal(view.createdAt, zone)} max={toLocal(toServer(Date.now()), zone)} onChange={(event) => onPaper(event.target.value)} />
          </Field>
        )}

        {view.canCount && unseen.length > 0 && (
          <Alert tone="warning">
            <p>{t('sheet.unseen', { n: formatInt(unseen.length, locale) })}</p>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => show(unseen[0]!.id)}>{t('sheet.show')}</Button>
          </Alert>
        )}
        {matching.length === 0 && (
          <p className="text-sm text-ink-muted">{t(onlyUncounted && !wanted && view.total > 0 ? 'sheet.allCounted' : 'sheet.none')}</p>
        )}
        <ul ref={list} className="divide-y divide-slate-100">
          {drawn.map((line) => (
            <CountLine
              key={line.id}
              line={line}
              locale={locale}
              editable={editable}
              zone={zone}
              draft={view.canCount ? drafts[line.id]?.text : undefined}
              mark={view.canCount ? marks[line.id] : undefined}
              unsaved={view.canCount && (failure !== null || slow) && line.id in drafts}
              disabled={!paperOk}
              onType={(text) => {
                setDraft(line.id, text, { at: paperAt ?? Date.now(), onPaper: paperAt !== null });
                // Said again with each count: it is then the sheet last typed in from paper, also of two tabs, and of this day.
                if (sheet) onPaper(sheet.time, sheet.again);
                if (onlyUncounted) setKept((ids) => new Set(ids).add(line.id));
              }}
              interrupted={interrupted === line.id}
              onEnter={() => enter(line.id)}
              goesOn={(away) => goesOn(line.id, away)}
              onAway={keep}
              onLeave={() => leave(line.id)}
              onKeyDown={(event) => next(event, line.id)}
              onMine={() => void save({ over: line.id })}
              onTheirs={() => discard(line.id)}
              onWhole={() => whole(line.id)}
            />
          ))}
        </ul>
        {matching.length > limit && (
          <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)}>{t('sheet.more')}</Button>
        )}

        {editable && (
          <div className="space-y-3">
            {addError && <Alert>{addError}</Alert>}
            {adding
              ? <ItemPicker inputId="count-add" selected={null} onSelect={(item) => void add(item)} onClear={() => undefined} />
              : <Button variant="ghost" onClick={() => setAdding(true)}>{t('sheet.add')}</Button>}
          </div>
        )}
        {view.canCount && failure !== null && unsaved > 0 && (
          <Alert>
            <p>{forError(failure)}</p>
            <Button variant="secondary" className="mt-2" loading={busy === 'retry'} onMouseDown={keepFocus} onClick={() => void retry()}>
              {t('sheet.retry', { count: unsaved, n: formatInt(unsaved, locale) })}
            </Button>
          </Alert>
        )}
        {view.canCount && held && Object.keys(marks).length > 0 && <Alert>{t('sheet.held')}</Alert>}
        {onReview && (
          <Button loading={busy === 'review'} onMouseDown={keepFocus} disabled={view.counted === 0 && unsaved === 0} onClick={() => void review()}>{t('review.open')}</Button>
        )}
      </div>
      {guard}
    </Card>
  );
}

function CountLine({ line, locale, zone, editable, disabled, draft, mark, unsaved, interrupted, onType, onEnter, goesOn, onAway, onLeave, onKeyDown, onMine, onTheirs, onWhole }: {
  line: StockCountLine;
  locale: LocaleValue;
  zone: string;
  editable: boolean;
  /** No time of counting yet for a paper sheet. */
  disabled: boolean;
  draft: string | undefined;
  mark: DraftMark | undefined;
  /** It was typed while counts could not be saved, or its save takes long. */
  unsaved: boolean;
  /** Another app took over while it was typed: it waits until its box is left. */
  interrupted: boolean;
  onType: (text: string) => void;
  onEnter: () => void;
  /** Its box goes on where it was left; `away`: only the window had lost the focus. */
  goesOn: (away: boolean) => boolean;
  /** Another app took the focus, and the box may hold half a number. */
  onAway: () => void;
  onLeave: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onMine: () => void;
  onTheirs: () => void;
  onWhole: () => void;
}) {
  const { t } = useTranslation('counts');
  const { item, countedQty, countedAt, countedBy } = line;
  const box = `count-${line.id}`;
  const note = `${box}-note`;
  const input = useRef<HTMLInputElement>(null);
  // Going into a box selects its number, and the first digit typed there begins a new one. The selection only shows it:
  // Safari puts the caret down after the click is over, and the other browsers drop a selection that is pressed on. The
  // press that brought the person here leaves the box 'entered'; the next one places the caret, to change the number in it.
  const entered = useRef<'entered' | 'pressed' | null>(null);
  // Once a press has settled, all of the number is selected again, whatever caret the browser put down meanwhile. One that
  // moves after that was moved by the person, with a phone's handles for one: the number in the box is changed then.
  const settled = useRef<{ from: number | null; to: number | null } | null>(null);
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined);
  function hold() {
    clearTimeout(settling.current);
    settled.current = null;
  }
  function settle() {
    hold();
    settling.current = setTimeout(() => {
      const box = input.current;
      if (entered.current === null || !box || document.activeElement !== box) return;
      if (!allSelected(box)) box.select();
      settled.current = { from: box.selectionStart, to: box.selectionEnd };
    }, SETTLED_MS);
  }
  useEffect(() => {
    const box = input.current;
    if (!box) return undefined;
    const look = () => {
      const was = settled.current;
      if (was && document.activeElement === box && !allSelected(box) && (box.selectionStart !== was.from || box.selectionEnd !== was.to)) entered.current = null;
    };
    // Some browsers send it to the box, others to the document; and it may come after the digit it came before.
    document.addEventListener('selectionchange', look, true);
    box.addEventListener('beforeinput', look);
    return () => {
      clearTimeout(settling.current);
      document.removeEventListener('selectionchange', look, true);
      box.removeEventListener('beforeinput', look);
    };
  }, [editable]);
  // The window lost the focus, not the box (another app, a locked phone): coming back goes on where it was left. What is in
  // the box may be half a number, so it is not saved until the box itself is left; the line says so.
  const away = useRef(false);
  const shown = draft ?? countedQty ?? '';
  // The answer to a save may write the number in a shorter form under the person who came back to it.
  useLayoutEffect(() => {
    if (entered.current !== null && document.activeElement === input.current) input.current?.select();
  }, [shown]);
  function typed(event: FormEvent<HTMLInputElement>) {
    const box = event.currentTarget;
    const { data } = event.nativeEvent as InputEvent;
    if (entered.current !== null && data) box.value = data;
    entered.current = null;
    // Written into the box here: were it left to React, the caret would go to the end of the number at each Arabic digit.
    const text = westernDigits(box.value);
    if (text !== box.value) {
      const { selectionStart, selectionEnd } = box;
      box.value = text;
      box.setSelectionRange(selectionStart, selectionEnd);
    }
    onType(text);
  }
  /** Part of the number was selected by hand: that part is what will be replaced. */
  const partSelected = (box: HTMLInputElement) => box.selectionStart !== box.selectionEnd && !allSelected(box);
  /** The mouse button is down, or the finger: nothing settles before it is let go, which may be outside the box. */
  const held = useRef(false);
  function down() {
    hold();
    held.current = true;
    const up = () => {
      held.current = false;
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const box = input.current;
      if (!box || document.activeElement !== box) return;
      if (partSelected(box)) entered.current = null;
      settle();
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  function pressed() {
    settle();
    entered.current = entered.current === 'entered' ? 'pressed' : null;
    setTimeout(() => {
      const box = input.current;
      if (entered.current === null || !box || document.activeElement !== box) return;
      if (partSelected(box)) entered.current = null;
      else box.select();
    });
  }
  const name = (
    <>
      <span className="block font-mono text-xs font-semibold text-ink"><bdi>{item.code}</bdi></span>
      <span className="block text-md text-ink"><bdi>{displayName(item, locale)}</bdi></span>
      <span className="block text-xs text-ink-muted"><bdi>{item.unit}</bdi></span>
    </>
  );
  return (
    <li className="scroll-mb-20 scroll-mt-24 space-y-1 py-3">
      <div className="flex items-center justify-between gap-3">
        {editable ? <label htmlFor={box} className="min-w-0 flex-1">{name}</label> : <div className="min-w-0 flex-1">{name}</div>}
        {editable ? (
          <div className="w-28 shrink-0">
            <Input
              id={box}
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="next"
              invalid={mark !== undefined && mark !== 'half'}
              aria-describedby={note}
              ref={input}
              value={shown}
              disabled={disabled}
              // onInput too: the same digit typed over the selected one is a recount, and React has no change to report.
              onInput={typed}
              onChange={(event) => onType(westernDigits(event.target.value))}
              onFocus={(event) => {
                if (!held.current) settle();
                if (goesOn(away.current)) {
                  // The press that comes back is not the second one.
                  if (entered.current !== null) entered.current = 'entered';
                } else {
                  entered.current = 'entered';
                  event.currentTarget.select();
                  onEnter();
                }
                away.current = false;
              }}
              onPointerDown={down}
              onClick={pressed}
              onBlur={(event) => {
                hold();
                away.current = document.activeElement === event.currentTarget;
                if (away.current) onAway();
                else onLeave();
              }}
              onKeyDown={(event) => {
                if (CARET_KEYS.has(event.key)) entered.current = null;
                onKeyDown(event);
              }}
            />
          </div>
        ) : (
          <span className="shrink-0 text-md text-ink">
            {countedQty === null ? <span className="text-ink-muted">{t('sheet.notCounted')}</span> : <Quantity value={countedQty} unit={item.unit} />}
          </span>
        )}
      </div>
      <div id={note}>
        {mark === 'invalid' && <FieldError id={`${box}-error`}>{t('sheet.invalid')}</FieldError>}
        {mark === 'stale' && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-warning-700">
            <span>
              {countedQty === null
                ? t('sheet.staleCleared')
                : t('sheet.stale', { name: `⁨${countedBy?.name ?? ''}⁩`, qty: formatQtyUnit(countedQty, item.unit, locale) })}
            </span>
            <Button variant="secondary" size="sm" onClick={onMine}>{t('sheet.mine')}</Button>
            <Button variant="ghost" size="sm" onClick={onTheirs}>{t('sheet.theirs')}</Button>
          </div>
        )}
        {mark === 'half' && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-warning-700">
            <span>{t('sheet.half')}</span>
            <Button variant="secondary" size="sm" onClick={onWhole}>{t('sheet.whole')}</Button>
          </div>
        )}
        {mark === undefined && (unsaved || (interrupted && draft !== undefined)) && <p className="text-sm text-warning-700">{t('sheet.unsaved')}</p>}
        {mark === undefined && draft === undefined && countedBy && countedAt && (
          <p className="text-xs text-ink-muted">
            {t('sheet.by', { name: `⁨${countedBy.name}⁩`, when: `⁦${dayInZone(countedAt, zone)} ${timeInZone(countedAt, zone)}⁩` })}
          </p>
        )}
      </div>
    </li>
  );
}
