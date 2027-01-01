import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocaleValue } from '@raseed/shared';
import { useApi, type ItemSummary, type ItemPage } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { itemFromCache, useCacheRead } from '../offline/cache';
import { searchItems } from '../offline/search';
import { displayName } from './itemName';
import { recentItems, type RecentItem } from './recentItems';
import { Alert } from './ui/Alert';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { useAnnounce } from './ui/LiveAnnouncer';

const SEARCH_DELAY_MS = 300;
const DEFAULT_INPUT_ID = 'movement-item';

interface ItemPickerProps {
  /** The search box's id (and its label's target). A form with several pickers gives each its own. */
  inputId?: string;
  selected: ItemSummary | null;
  onSelect: (item: ItemSummary) => void;
  onClear: () => void;
  error?: string;
  /** Marks the search box required (aria-required and a "(required)" text beside the label). */
  required?: boolean;
  /** The project the item is for: with it, an empty focused box lists this user's recent items there. */
  projectId?: string;
  /** The id of the field a pick leads to, its Quantity: that takes the focus. Without one, the picked item's Change button does. */
  nextId?: string;
}

/** One row of the list: a search result (a full item) or a recent item (resolved to one when picked). */
type Option = { kind: 'result'; item: ItemSummary } | { kind: 'recent'; item: RecentItem };

/**
 * Finds one item among hundreds by code, English name or Arabic name at once. Nothing is searched until
 * something is typed: a phone screen showing the first fifty of 647 codes helps nobody, and a typed
 * term narrows it faster than scrolling does. An empty box lists the items this user picked recently in
 * this project instead. The term goes to the server as typed, which escapes % and _. Offline (or when the
 * search fails with NETWORK) the cached catalogue is searched instead (D-046).
 *
 * An ARIA 1.2 combobox: the focus stays in the box, Down and Up move the active option (the same in
 * Arabic: the list runs top to bottom in both directions), Enter picks it, Escape closes the list and
 * keeps the text. Each result set's size is announced through the app's polite live region.
 */
export function ItemPicker({ selected, onSelect, onClear, error, required, projectId, nextId, inputId = DEFAULT_INPUT_ID }: ItemPickerProps) {
  const { t, i18n } = useTranslation('movements');
  const api = useApi();
  const userId = useAuth().session?.user.id;
  const { forError } = useErrorText();
  const announce = useAnnounce();
  const locale = i18n.language as LocaleValue;
  const { read } = useCacheRead();
  const ids = useId();
  const listId = `${ids}-list`;
  const recentHeadingId = `${ids}-recent`;
  const optionId = (index: number) => `${ids}-option-${index}`;

  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState<ItemPage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // Counts focus events: each one reads the recent items afresh.
  const [focusTick, setFocusTick] = useState(0);
  // Escape closed the list; typing, Down or focusing the box again reopens it.
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  // Which request may still write to state: a slow answer to "ce" must not replace the answer to "cement".
  const latest = useRef(0);
  /**
   * Which recent-item read may still pick: a late answer must never replace what the user did meanwhile (typed,
   * picked another item, pressed Change, switched project), or the wrong item is entered without anyone noticing.
   */
  const pickRun = useRef(0);
  // Where the focus goes once the parent has shown (or cleared) the pick: the box it was in unmounts.
  // 'arrived' is a recent item, picked only once it has been read.
  const focusAfter = useRef<'picked' | 'arrived' | 'box' | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    const run = ++latest.current;
    if (!term) {
      setPage(null);
      setLoadError(null);
      return;
    }
    void (async () => {
      try {
        const next = await read<ItemPage>(() => api.listItems({ q: term }), (reference) => {
          const found = searchItems(reference.data.items, term);
          // No cursor to follow: the flag only says that more matched than are listed.
          return { items: found.items.map(itemFromCache), nextCursor: found.more ? 'more' : null };
        });
        if (run !== latest.current) return;
        setPage(next);
        setLoadError(null);
      } catch (failure) {
        if (run === latest.current) setLoadError(forError(failure));
      }
    })();
  }, [api, forError, term, read]);

  // Said once per result set, after it is shown.
  useEffect(() => {
    if (page) announce(t('picker.count', { count: page.items.length }));
  }, [announce, page, t]);

  // Read each time the box gains the focus, so an entry saved a moment ago is already listed.
  const recents = useMemo(
    () => (focused && focusTick > 0 && userId && projectId ? recentItems.read(userId, projectId) : []),
    [focused, focusTick, userId, projectId],
  );

  const searching = text.trim() !== '';
  const options: Option[] = searching
    ? (page?.items ?? []).map((item) => ({ kind: 'result', item }))
    : recents.map((item) => ({ kind: 'recent', item }));
  const showingRecent = !searching && options.length > 0;
  const open = !dismissed && options.length > 0;

  // A new set of options starts with none active.
  useEffect(() => setActive(-1), [page, recents, searching]);

  // Before the browser paints, so a phone's keyboard stays up from the search box to the quantity.
  useLayoutEffect(() => {
    const target = focusAfter.current;
    if (target === null || (target !== 'box') !== Boolean(selected)) return;
    focusAfter.current = null;
    if (target === 'box') {
      inputRef.current?.focus();
      return;
    }
    const next = nextId ? document.getElementById(nextId) : null;
    if (!next) selectedRef.current?.querySelector('button')?.focus();
    // A recent item read slowly may arrive once the person is typing elsewhere: what they type stays where they type it.
    else if (target === 'picked' || document.activeElement === document.body) {
      next.focus();
      // As Tab does: a quantity already there is replaced by what is typed, not added to.
      if (next instanceof HTMLInputElement) next.select();
    }
  }, [selected, nextId]);

  // Another project's recent item, still being read, is no longer this form's to pick; nor is one after unmount.
  useEffect(() => {
    pickRun.current += 1;
    return () => { pickRun.current += 1; };
  }, [projectId]);

  // The focus stays in the box, so the active option is brought into view by hand on a long list.
  const activeOptionId = open && active >= 0 ? optionId(active) : undefined;
  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOptionId]);

  function pick(item: ItemSummary, as: 'picked' | 'arrived' = 'picked') {
    pickRun.current += 1;
    focusAfter.current = as;
    // The box unmounts with the focus in it, and an unmounted box fires no blur.
    setFocused(false);
    setText('');
    setTerm('');
    setActive(-1);
    onSelect(item);
  }

  async function choose(option: Option) {
    if (option.kind === 'result') {
      pick(option.item);
      return;
    }
    // A recent item carries only what the list shows; the entry needs the whole item, read fresh (or cached).
    const { id } = option.item;
    const run = ++pickRun.current;
    try {
      setLoadError(null);
      const item = await read<ItemSummary>(() => api.getItem(id), (reference) => {
        const cached = reference.data.items.find((i) => i.id === id);
        return cached ? itemFromCache(cached) : null;
      });
      if (run === pickRun.current) pick(item, 'arrived');
    } catch (failure) {
      if (run === pickRun.current) setLoadError(forError(failure));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) {
          setDismissed(false);
          return;
        }
        setActive((current) => (current + 1) % options.length);
        return;
      case 'ArrowUp':
        event.preventDefault();
        if (open) setActive((current) => (current <= 0 ? options.length - 1 : current - 1));
        return;
      case 'Enter':
        // An open list owns Enter: it picks, and never submits the form around it half-filled.
        if (!open) return;
        event.preventDefault();
        if (active >= 0 && options[active]) void choose(options[active]);
        return;
      case 'Escape':
        // Kept from the browser too, which would otherwise empty a search box on Escape.
        if (!open) return;
        event.preventDefault();
        setDismissed(true);
        setActive(-1);
        return;
      default:
    }
  }

  if (selected) {
    return (
      <div ref={selectedRef} className="space-y-1.5">
        <p className="text-sm font-semibold text-ink">{t('picker.selected')}</p>
        <div className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-slate-300 bg-card px-3 py-2">
          <div className="min-w-0">
            <span className="block font-mono text-sm font-semibold text-ink"><bdi>{selected.code}</bdi></span>
            <span className="block truncate text-ink"><bdi>{displayName(selected, locale)}</bdi></span>
          </div>
          <Button
            variant="ghost"
            className="min-h-11 shrink-0"
            onClick={() => { pickRun.current += 1; focusAfter.current = 'box'; onClear(); }}
          >
            {t('picker.change')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Field id={inputId} label={t('picker.label')} hint={t('picker.hint')} error={error} required={required}>
        <Input
          ref={inputRef}
          type="search"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeOptionId}
          className="min-h-11"
          value={text}
          onChange={(event) => { pickRun.current += 1; setText(event.target.value); setDismissed(false); }}
          onFocus={() => { setFocused(true); setFocusTick((n) => n + 1); setDismissed(false); }}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
        />
      </Field>
      {loadError && <Alert>{loadError}</Alert>}
      {searching && page && page.items.length === 0 && (
        <p className="text-sm text-ink-muted">{t('picker.none')}</p>
      )}
      {open && showingRecent && (
        <h2 id={recentHeadingId} className="text-sm font-semibold text-ink">{t('picker.recent')}</h2>
      )}
      <ul
        id={listId}
        role="listbox"
        hidden={!open}
        aria-label={showingRecent ? undefined : t('picker.results')}
        aria-labelledby={showingRecent ? recentHeadingId : undefined}
        className="divide-y divide-slate-200 rounded-card border border-slate-200 bg-card"
      >
        {open && options.map((option, index) => (
          // The keyboard picks from the search box (arrows and Enter move aria-activedescendant: the ARIA
          // combobox pattern), so an option has pointer handlers only.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <li
            key={`${option.kind}-${option.item.id}`}
            id={optionId(index)}
            role="option"
            aria-selected={index === active}
            // The focus stays in the box: a tap picks without blurring it first.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void choose(option)}
            className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-start hover:bg-surface ${
              index === active ? 'bg-brand-50 outline outline-2 -outline-offset-2 outline-brand-600' : ''}`}
          >
            <span className="min-w-0">
              <span className="block font-mono text-sm font-semibold text-ink"><bdi>{option.item.code}</bdi></span>
              <span className="block truncate text-ink"><bdi>{displayName(option.item, locale)}</bdi></span>
            </span>
            {option.kind === 'result' && !option.item.active && (
              <span className="shrink-0"><Badge tone="neutral">{t('picker.inactive')}</Badge></span>
            )}
          </li>
        ))}
      </ul>
      {open && !showingRecent && page?.nextCursor && <p className="text-xs text-ink-subtle">{t('picker.more')}</p>}
    </div>
  );
}
