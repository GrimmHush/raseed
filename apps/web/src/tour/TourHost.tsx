import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { roleHome } from '../roleHome';
import { endTour, isTourSeen, subscribeTour, tour, tourAsked, tourVersion } from './tourStore';

type TourProps = { role: string; onEnd: () => void };

/**
 * Starts the walkthrough on the user's home screen: by itself the first time they are signed in on this browser, and when
 * they ask for it in Help & support. The tour is a chunk of its own; if it cannot be fetched, the app is as usable without it.
 */
export function TourHost({ ready }: { ready: boolean }) {
  const { session, offline } = useAuth();
  const { pathname } = useLocation();
  useSyncExternalStore(subscribeTour, tourVersion);
  const [Tour, setTour] = useState<ComponentType<TourProps> | null>(null);
  const userId = session?.user.id ?? null;
  const role = session?.user.role ?? null;
  const due = ready && userId !== null && role !== null && pathname === roleHome(role)
    && (tourAsked() || (tour.startsByItself && !offline && !isTourSeen(userId)));

  useEffect(() => {
    if (!due || Tour) return undefined;
    let live = true;
    import('./Tour').then((chunk) => { if (live) setTour(() => chunk.Tour); }, () => undefined);
    return () => { live = false; };
  }, [due, Tour]);

  if (!due || !Tour) return null;
  return <Tour role={role} onEnd={() => endTour(userId)} />;
}
