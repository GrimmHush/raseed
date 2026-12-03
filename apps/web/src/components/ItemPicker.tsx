import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocaleValue } from '@raseed/shared';
import { useApi, type Item, type ItemPage } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { itemFromCache, useCacheRead } from '../offline/cache';
import { searchItems } from '../offline/search';
import { displayName } from './itemName';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';

const SEARCH_DELAY_MS = 300;

interface ItemPickerProps {
  selected: Item | null;
  onSelect: (item: Item) => void;
  onClear: () => void;
  error?: string;
}

/**
 * Finds one item among hundreds by code, English name or Arabic name at once. Nothing is listed until
 * something is typed: a phone screen showing the first fifty of 647 codes helps nobody, and a typed
 * term narrows it faster than scrolling does. The term goes to the server as typed, which escapes % and _.
 * Offline (or when the search fails with NETWORK) the cached catalogue is searched instead (D-046).
 */
export function ItemPicker({ selected, onSelect, onClear, error }: ItemPickerProps) {
  const { t, i18n } = useTranslation('movements');
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const { read } = useCacheRead();

  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState<ItemPage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Which request may still write to state: a slow answer to "ce" must not replace the answer to "cement".
  const latest = useRef(0);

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

  if (selected) {
    return (
      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-slate-700">{t('picker.selected')}</p>
        <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white px-3 py-2">
          <div className="min-w-0">
            <bdi className="block font-mono text-sm font-semibold text-slate-900">{selected.code}</bdi>
            <bdi className="block truncate text-slate-700">{displayName(selected, locale)}</bdi>
          </div>
          <Button variant="ghost" className="min-h-11 shrink-0" onClick={onClear}>{t('picker.change')}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Field id="movement-item" label={t('picker.label')} hint={t('picker.hint')} error={error}>
        <Input type="search" className="min-h-11" value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
      {loadError && <Alert>{loadError}</Alert>}
      {page && (page.items.length === 0 ? (
        <p className="text-sm text-slate-600">{t('picker.none')}</p>
      ) : (
        <>
          <ul aria-label={t('picker.results')} className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {page.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelect(item)}
                  className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-start hover:bg-slate-50"
                >
                  <span className="min-w-0">
                    <bdi className="block font-mono text-sm font-semibold text-slate-900">{item.code}</bdi>
                    <bdi className="block truncate text-slate-700">{displayName(item, locale)}</bdi>
                  </span>
                  {!item.active && (
                    <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                      {t('picker.inactive')}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {page.nextCursor && <p className="text-xs text-slate-500">{t('picker.more')}</p>}
        </>
      ))}
    </div>
  );
}
