import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { GLOBAL_SEARCH_MAX, GLOBAL_SEARCH_MIN, type GlobalSearchResponse, type LocaleValue, type MovementTypeValue } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { useErrorText } from '../../auth/formErrors';
import { useOffline } from '../../offline/OfflineProvider';
import { displayName } from '../itemName';
import { isolateValues } from '../isolateName';
import { TransferStatusBadge } from '../TransferStatusBadge';
import { Alert } from '../ui/Alert';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { useAnnounce } from '../ui/LiveAnnouncer';
import { LoadingStatus } from '../ui/LoadingStatus';
import { MOVEMENT_TYPE_TONE, MovementTypeBadge } from '../ui/MovementTypeBadge';

const SEARCH_DELAY_MS = 300;
const INPUT_ID = 'global-search';

type Group = 'items' | 'transfers' | 'movements';

/** One row of the list, flattened across the groups so the keyboard walks them as one sequence. */
type Option =
  | { group: 'items'; to: string; row: GlobalSearchResponse['items'][number] }
  | { group: 'transfers'; to: string; row: GlobalSearchResponse['transfers'][number] }
  | { group: 'movements'; to: string; row: GlobalSearchResponse['movements'][number] };

function optionsOf(data: GlobalSearchResponse | null): Option[] {
  if (!data) return [];
  return [
    ...data.items.map((row): Option => ({ group: 'items', to: `/items/${row.id}/card`, row })),
    ...data.transfers.map((row): Option => ({ group: 'transfers', to: `/transfers/${row.id}`, row })),
    ...data.movements.map((row): Option => ({
      group: 'movements',
      to: `/items/${row.itemId}/card?projectId=${row.projectId}&from=${row.day}&to=${row.day}`,
      row,
    })),
  ];
}

const GROUP_ORDER: Group[] = ['items', 'transfers', 'movements'];

/**
 * M23-b: one search box over items, transfers and documents, for the company-wide roles (the top bar offers it to
 * them only; the server decides). An ARIA 1.2 combobox as ItemPicker is: the focus stays in the box, Down and Up walk
 * every option across the groups and wrap, Enter opens the active one, and Escape closes the list before the dialog.
 * Nothing is asked below two characters or offline; a slower earlier answer never replaces a later one. The term goes
 * to the server trimmed, and the dialog starts empty each time it opens.
 */
export function GlobalSearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation('common');
  const api = useApi();
  const navigate = useNavigate();
  const { forError } = useErrorText();
  const announce = useAnnounce();
  const online = useOffline()?.online ?? true;
  const locale = i18n.language as LocaleValue;
  const ids = useId();
  const listId = `${ids}-list`;
  const optionId = (index: number) => `${ids}-option-${index}`;
  const headingId = (group: Group) => `${ids}-group-${group}`;

  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [data, setData] = useState<GlobalSearchResponse | null>(null);
  // The term `data` answers: it is shown only while the box still holds that term.
  const [answeredTerm, setAnsweredTerm] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Escape closed the list; typing or Down opens it again.
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  // Which request may still write to state: a slow answer to "ce" must not replace the answer to "cem".
  const latest = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = text.trim();
  const searchable = trimmed.length >= GLOBAL_SEARCH_MIN;

  // A dialog that opens again starts empty.
  useEffect(() => {
    latest.current += 1;
    setText('');
    setTerm('');
    setData(null);
    setFailure(null);
    setLoading(false);
    setDismissed(false);
    setActive(-1);
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(trimmed), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);

  useEffect(() => {
    const run = ++latest.current;
    setFailure(null);
    if (!open || !online || term.length < GLOBAL_SEARCH_MIN) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      try {
        const next = await api.search(term);
        if (run !== latest.current) return;
        setData(next);
        setAnsweredTerm(term);
        setLoading(false);
      } catch (error) {
        if (run !== latest.current) return;
        setData(null);
        setLoading(false);
        setFailure(forError(error));
      }
    })();
  }, [api, forError, online, open, term]);

  // The shown answer is the one for the box's own text: below two characters, or while a different term is pending
  // (the pause or the request), nothing shows, so an old answer can be neither picked nor named as the new term's.
  const shown = searchable && online && answeredTerm === trimmed ? data : null;
  const options = optionsOf(shown);
  const listOpen = !dismissed && options.length > 0;

  // Said once per answer, after it is shown.
  useEffect(() => {
    if (data) announce(t('search.count', { count: optionsOf(data).length }));
  }, [announce, data, t]);

  // A new answer starts with no option active.
  useEffect(() => setActive(-1), [data]);

  // The focus stays in the box, so the active option is brought into view by hand.
  const activeOptionId = listOpen && active >= 0 ? optionId(active) : undefined;
  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOptionId]);

  function choose(option: Option) {
    onClose();
    void navigate(option.to);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!listOpen) {
          setDismissed(false);
          return;
        }
        setActive((current) => (current + 1) % options.length);
        return;
      case 'ArrowUp':
        event.preventDefault();
        if (listOpen) setActive((current) => (current <= 0 ? options.length - 1 : current - 1));
        return;
      case 'Enter':
        if (!listOpen) return;
        event.preventDefault();
        if (active >= 0 && options[active]) choose(options[active]);
        return;
      case 'Escape':
        // Two steps, exactly: with the list open the key is kept from the browser (no cancel, so the dialog stays) and
        // the list closes with the text kept; with it closed the key goes through and the dialog's own cancel closes
        // it. The box is type="text", not "search": Chromium's search box clears its text on Escape and eats that key,
        // which would make it three presses.
        if (!listOpen) return;
        event.preventDefault();
        setDismissed(true);
        setActive(-1);
        return;
      default:
    }
  }

  const hintId = `${INPUT_ID}-hint`;
  let index = 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('search.title')}
      describedBy={hintId}
      footer={<Button variant="ghost" onClick={onClose}>{t('search.close')}</Button>}
    >
      <Field id={INPUT_ID} label={t('search.label')} hint={t('search.hint')}>
        <Input
          ref={inputRef}
          type="text"
          inputMode="search"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-activedescendant={activeOptionId}
          maxLength={GLOBAL_SEARCH_MAX}
          className="min-h-11"
          value={text}
          onChange={(event) => { setText(event.target.value); setDismissed(false); }}
          onKeyDown={onKeyDown}
        />
      </Field>
      {!online && <p className="text-sm text-ink-muted">{t('search.offline')}</p>}
      {online && failure && <Alert>{failure}</Alert>}
      {online && !failure && searchable && loading && !shown && <LoadingStatus rows={2} />}
      {online && shown && options.length === 0 && (
        <p className="text-sm text-ink-muted">
          {isolateValues(t, 'search.none', { term: <bdi>{answeredTerm}</bdi> })}
        </p>
      )}
      <div
        id={listId}
        role="listbox"
        hidden={!listOpen}
        aria-label={t('search.results')}
        className="search-results divide-y divide-slate-200 overflow-y-auto rounded-card border border-slate-200 bg-card"
      >
        {listOpen && GROUP_ORDER.map((group) => {
          const rows = options.filter((option) => option.group === group);
          if (rows.length === 0) return null;
          return (
            <div key={group} role="group" aria-labelledby={headingId(group)}>
              <div id={headingId(group)} className="bg-surface px-3 py-1.5 text-xs font-semibold text-ink-muted">
                {t(`search.groups.${group}`)}
              </div>
              {rows.map((option) => {
                const position = index++;
                return (
                  // The keyboard picks from the search box (arrows and Enter move aria-activedescendant: the ARIA
                  // combobox pattern), so an option has pointer handlers only.
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                  <div
                    key={`${group}-${option.row.id}`}
                    id={optionId(position)}
                    role="option"
                    aria-selected={position === active}
                    // The focus stays in the box: a tap picks without blurring it first.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(option)}
                    className={`min-h-11 cursor-pointer px-3 py-2 text-start hover:bg-surface ${
                      position === active ? 'bg-brand-50 outline outline-2 -outline-offset-2 outline-brand-600' : ''}`}
                  >
                    <OptionBody option={option} locale={locale} />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}

/** What one row says. Everything wraps (no fixed widths): the dialog is under 20rem wide on a 320px phone. */
function OptionBody({ option, locale }: { option: Option; locale: LocaleValue }) {
  const { t } = useTranslation(['common', 'movements']);
  const line = 'flex flex-wrap items-center gap-x-2 gap-y-1';
  const mono = 'break-all font-mono text-sm font-semibold text-ink';
  /** What was entered as the document number, and the reference of the printed note (D-244) where that is what was typed. */
  const names = (row: { docNo: string | null; reference: string | null }): ReactNode => (
    <>
      {row.docNo && <bdi className={mono}>{row.docNo}</bdi>}
      {row.reference && <span className="text-sm text-ink">{t('movements:note.reference')}: <bdi className={mono}>{row.reference}</bdi></span>}
    </>
  );
  const day = (value: string): ReactNode => <bdi className="text-xs text-ink-muted">{value}</bdi>;

  if (option.group === 'items') {
    const { row } = option;
    return (
      <div className={line}>
        <bdi className={mono}>{row.code}</bdi>
        <bdi className="min-w-0 break-words text-ink">{displayName(row, locale)}</bdi>
        {!row.active && <Badge tone="neutral">{t('search.inactive')}</Badge>}
      </div>
    );
  }
  if (option.group === 'transfers') {
    const { row } = option;
    return (
      <div className="space-y-1">
        <div className={line}>
          {names(row)}
          <TransferStatusBadge status={row.status} />
          {day(row.day)}
        </div>
        <p className="break-words text-sm text-ink">
          {isolateValues(t, 'search.route', { from: <bdi>{row.fromProjectName}</bdi>, to: <bdi>{row.toProjectName}</bdi> })}
        </p>
      </div>
    );
  }
  const { row } = option;
  // A type this build does not know (a newer API) is shown as it came, in a plain badge.
  const known = Object.prototype.hasOwnProperty.call(MOVEMENT_TYPE_TONE, row.type);
  return (
    <div className="space-y-1">
      <div className={line}>
        {names(row)}
        {known
          ? <MovementTypeBadge type={row.type as MovementTypeValue} voided={row.voided} />
          : <Badge tone="neutral"><bdi>{row.type}</bdi></Badge>}
        {row.voided && <Badge tone="neutral">{t('movements:card.voided')}</Badge>}
        {day(row.day)}
      </div>
      <div className={line}>
        <bdi className={mono}>{row.itemCode}</bdi>
        <bdi className="min-w-0 break-words text-ink">{displayName({ nameEn: row.itemNameEn, nameAr: row.itemNameAr }, locale)}</bdi>
      </div>
      <p className="break-words text-sm text-ink"><bdi>{row.projectName}</bdi></p>
    </div>
  );
}
