import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type Announce = (message: string) => void;

// Outside a LiveAnnouncer (a component rendered on its own in a test) an announcement goes nowhere.
// Exported so a test can count announcements with a spy in its place.
export const AnnounceContext = createContext<Announce>(() => undefined);

/**
 * One visually hidden polite live region for the screen, and the `useAnnounce` it backs. Each message
 * is a new node (keyed by a counter), so the same words said twice in a row are still read twice.
 */
export function LiveAnnouncer({ children }: { children: ReactNode }) {
  const [said, setSaid] = useState({ text: '', n: 0 });
  const announce = useCallback<Announce>((text) => setSaid((last) => ({ text, n: last.n + 1 })), []);
  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <div aria-live="polite" aria-atomic="true" data-testid="live-announcer" className="sr-only">
        {said.text && <span key={said.n}>{said.text}</span>}
      </div>
    </AnnounceContext.Provider>
  );
}

/** Says `message` once, politely, through the screen's live region. */
export function useAnnounce(): Announce {
  return useContext(AnnounceContext);
}
