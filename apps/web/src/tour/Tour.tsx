import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { formatInt, type LocaleValue } from '@raseed/shared';
import { focusMainHeading } from '../components/RouteFocus';
import { Button } from '../components/ui/Button';
import { linkTo, stepsFor, targetOnScreen, type TourStep } from './steps';

/** Air between the thing pointed at and its frame, the frame and the card, and the card and the window's edge. */
const FRAME = 6;
const GAP = 12;
const EDGE = 16;
/** How long a step waits for the very thing it points at, and then for anything of its screen at all. */
const PATIENCE_MS = 1200;
const GIVE_UP_MS = 4000;

export type TourProps = { role: string; offline: boolean; onEnd: () => void };

interface Place {
  spot: { x: number; y: number; width: number; height: number };
  card: { x: number; y: number };
}

const between = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

/** The card goes below what it is about, above it where there is no room, or over the foot of something tall; always inside the window. */
export function placeCard(target: DOMRect | null, card: { width: number; height: number }, view: { width: number; height: number }): Place {
  if (!target) {
    const middle = { x: view.width / 2, y: view.height / 2 };
    return { spot: { ...middle, width: 0, height: 0 }, card: { x: middle.x - card.width / 2, y: middle.y - card.height / 2 } };
  }
  const spot = { x: target.left - FRAME, y: target.top - FRAME, width: target.width + 2 * FRAME, height: target.height + 2 * FRAME };
  const below = spot.y + spot.height + GAP;
  const above = spot.y - GAP - card.height;
  const y = below + card.height + EDGE <= view.height || above < EDGE ? below : above;
  return {
    spot,
    card: {
      x: between(target.left + target.width / 2 - card.width / 2, EDGE, view.width - card.width - EDGE),
      y: between(y, EDGE, view.height - card.height - EDGE),
    },
  };
}

/**
 * A look around the user's own screens (D-225, D-228): a modal dialog over the whole window, a frame round the thing each step
 * is about, and a card with the words. The page behind is inert, so nothing is pressed by accident, and each step opens its
 * screen there. The words change only once that screen is ready, so they never describe the one before. Without a connection
 * it opens nothing and points at the links instead. Escape or Skip ends it.
 */
export function Tour({ role, offline, onEnd }: TourProps) {
  const { t, i18n } = useTranslation('common');
  const locale = i18n.language as LocaleValue;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const steps = stepsFor(role);
  const [index, setIndex] = useState(0);
  /** The step asked for, while its screen opens. */
  const [opening, setOpening] = useState<number | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const step = steps[index]!;
  const last = index === steps.length - 1;

  const targetsOf = useCallback((of: TourStep) => (offline && of.path && of.path !== pathname ? linkTo(of.path) : of.targets), [offline, pathname]);

  const go = (to: number) => {
    const { path } = steps[to]!;
    if (!path || path === pathname || offline) {
      setIndex(to);
      return;
    }
    setOpening(to);
    // Replaced, not added: Back after the tour leads to where the user was before it.
    void navigate(path, { replace: true });
  };

  useEffect(() => {
    if (opening === null) return undefined;
    const { path, targets } = steps[opening]!;
    const since = Date.now();
    const look = () => {
      const waited = Date.now() - since;
      const there = path === pathname && (targetOnScreen(targets.slice(0, 1)) !== null || (waited > PATIENCE_MS && targetOnScreen(targets) !== null));
      if (!there && waited < GIVE_UP_MS) return;
      setIndex(opening);
      setOpening(null);
    };
    const timer = setInterval(look, 50);
    look();
    return () => clearInterval(timer);
  }, [opening, pathname, steps]);

  const measure = useCallback(() => {
    // The screen of this step is going; the frame waits where it is for the next one.
    if (!card.current || opening !== null) return;
    const target = targetOnScreen(targetsOf(step));
    setPlace(placeCard(
      target?.getBoundingClientRect() ?? null,
      { width: card.current.offsetWidth, height: card.current.offsetHeight },
      { width: document.documentElement.clientWidth, height: window.innerHeight },
    ));
  }, [step, opening, targetsOf]);

  // Opened before anything is measured: a closed dialog has no size.
  useLayoutEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  useEffect(() => {
    const element = dialog.current;
    return () => {
      // Unmounted for good (StrictMode's rehearsal leaves it connected): the reader starts at the top of the screen.
      if (element && !element.isConnected) focusMainHeading();
    };
  }, []);

  // Before the paint, so the card is never seen in the wrong place.
  useLayoutEffect(() => {
    if (opening !== null) return;
    const target = targetOnScreen(targetsOf(step));
    // Something tall starts at the top, so its beginning is in view.
    if (target?.closest('main')) target.scrollIntoView?.({ block: target.offsetHeight > window.innerHeight / 2 ? 'start' : 'center' });
    measure();
  }, [measure, step, opening, targetsOf]);
  useEffect(() => { title.current?.focus(); }, [index]);
  useEffect(() => {
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    // A new screen slides in: where things are is known once it has stopped.
    document.addEventListener('animationend', measure, true);
    // The page behind may still be filling in, which moves what is pointed at.
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    watch?.observe(document.body);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      document.removeEventListener('animationend', measure, true);
      watch?.disconnect();
    };
  }, [measure]);

  return (
    <dialog
      ref={dialog}
      data-testid="tour"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => { event.preventDefault(); onEnd(); }}
      onClose={onEnd}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-start backdrop:bg-transparent"
    >
      <div
        aria-hidden="true"
        data-testid="tour-spot"
        className="tour-moves absolute rounded-control shadow-spotlight"
        style={place ? { width: place.spot.width, height: place.spot.height, transform: `translate(${place.spot.x}px, ${place.spot.y}px)` } : undefined}
      />
      <div
        ref={card}
        className="tour-moves absolute w-[min(22rem,calc(100%-2rem))] space-y-4 rounded-card bg-card p-5 shadow-raised"
        style={place ? { transform: `translate(${place.card.x}px, ${place.card.y}px)` } : undefined}
      >
        <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-slate-200">
          <div data-testid="tour-bar" className="h-full rounded-full bg-brand-700 transition-[width] duration-300" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm text-ink-muted">{t('tour.progress', { n: formatInt(index + 1, locale), total: formatInt(steps.length, locale) })}</p>
          <h2 ref={title} id={titleId} tabIndex={-1} className="text-lg font-semibold text-ink focus-visible:outline-none">{t(`tour.${step.key}.title`)}</h2>
          <p id={bodyId} className="text-md text-ink">{t(`tour.${step.key}.body`)}</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {last ? <span /> : <button type="button" onClick={onEnd} className="min-h-11 text-md text-ink-muted underline-offset-4 hover:underline">{t('tour.skip')}</button>}
          <div className="flex gap-2">
            {index > 0 && <Button variant="secondary" disabled={opening !== null} onClick={() => go(index - 1)}>{t('tour.back')}</Button>}
            <Button loading={opening !== null && opening > index} onClick={() => (last ? onEnd() : go(index + 1))}>{t(last ? 'tour.done' : index === 0 ? 'tour.start' : 'tour.next')}</Button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
