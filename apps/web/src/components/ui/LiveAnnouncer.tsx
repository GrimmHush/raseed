import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Announce = (message: string) => void;

/** The region is emptied first and the message set this long after, so a repeat is a fresh change. */
export const ANNOUNCE_DELAY_MS = 100;
/** How long a message stays in the region: long enough to be read, then gone, so a virtual cursor never meets a stale one. */
export const ANNOUNCE_CLEAR_MS = 5000;

// Outside a LiveAnnouncer (a component rendered on its own in a test) an announcement goes nowhere.
// Exported so a test can count announcements with a spy in its place.
export const AnnounceContext = createContext<Announce>(() => undefined);

/**
 * One visually hidden polite live region, and the `useAnnounce` it backs. Mounted above the routes
 * (TenantApp, PlatformApp), not in AppShell: the shell remounts on every navigation and would drop a
 * message said just before one. Each announcement empties the region, sets the text a moment later and
 * empties it again after ANNOUNCE_CLEAR_MS; a newer announcement or unmounting cancels the pending timers.
 */
export function LiveAnnouncer({ children }: { children: ReactNode }) {
  const [text, setText] = useState('');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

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

  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <div aria-live="polite" aria-atomic="true" data-testid="live-announcer" className="sr-only">
        {text}
      </div>
    </AnnounceContext.Provider>
  );
}

/** Says `message` once, politely, through the screen's live region. */
export function useAnnounce(): Announce {
  return useContext(AnnounceContext);
}
