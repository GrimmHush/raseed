import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Announce = (message: string) => void;

/** The region is emptied first and the message set this long after, so a repeat is a fresh change. */
export const ANNOUNCE_DELAY_MS = 100;
/** How long a message stays in the region: long enough to be read, then gone, so a virtual cursor never meets a stale one. */
export const ANNOUNCE_CLEAR_MS = 5000;

// Outside a LiveAnnouncer (a component rendered on its own in a test) an announcement goes nowhere.
// Exported so a test can count announcements with a spy in its place.
export const AnnounceContext = createContext<Announce>(() => undefined);
const ToastContext = createContext<Announce>(() => undefined);

/** How long a toast stays: long enough to read a short sentence, and nothing on it has to be pressed. */
export const TOAST_MS = 4000;

/**
 * One visually hidden polite live region, and the `useAnnounce` it backs. Mounted above the routes
 * (TenantApp, PlatformApp), not in AppShell: the shell remounts on every navigation and would drop a
 * message said just before one. Each announcement empties the region, sets the text a moment later and
 * empties it again after ANNOUNCE_CLEAR_MS; a newer announcement or unmounting cancels the pending timers.
 */
export function LiveAnnouncer({ children }: { children: ReactNode }) {
  const [text, setText] = useState('');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);

  const cancel = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  const announce = useCallback<Announce>((message) => {
    cancel();
    setText('');
    timers.current = [
      setTimeout(() => setText(message), ANNOUNCE_DELAY_MS),
      setTimeout(() => setText(''), ANNOUNCE_DELAY_MS + ANNOUNCE_CLEAR_MS),
    ];
  }, [cancel]);

  useEffect(() => cancel, [cancel]);

  const showToast = useCallback<Announce>((message) => {
    announce(message);
    setToast((before) => ({ id: (before?.id ?? 0) + 1, message }));
  }, [announce]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <AnnounceContext.Provider value={announce}>
      <ToastContext.Provider value={showToast}>{children}</ToastContext.Provider>
      <div aria-live="polite" aria-atomic="true" data-testid="live-announcer" className="sr-only">
        {text}
      </div>
      {/* For the eye only: the live region above says it. Clear of the bottom bar; a tap goes through it. */}
      {toast && (
        <div aria-hidden="true" data-testid="toast" className="toast pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4">
          <p key={toast.id} className="flex animate-rise items-center gap-2.5 rounded-full bg-brand-950 px-5 py-3 text-md font-semibold text-white shadow-raised">
            <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0 text-brand-300" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="m4 10.5 4 4 8-9" pathLength={1} strokeDasharray={1} className="animate-draw" />
            </svg>
            {toast.message}
          </p>
        </div>
      )}
    </AnnounceContext.Provider>
  );
}

/** Shows `message` for a moment as done, and says it: for a save whose form has gone, or that changed nothing else on screen. */
export function useToast(): Announce {
  return useContext(ToastContext);
}

/** Says `message` once, politely, through the screen's live region. */
export function useAnnounce(): Announce {
  return useContext(AnnounceContext);
}
