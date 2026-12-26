import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { roleHome } from '../roleHome';
import type { TourProps } from './Tour';
import { endTour, isScreenReady, isTourSeen, subscribeTour, tour, tourAsked, tourVersion } from './tourStore';

/**
 * Starts the walkthrough on the user's home screen: by itself the first time they are signed in on this browser, and when
 * they ask for it in Help & support. It then goes from screen to screen, so it is mounted once beside the routes, not in the
 * shell, which remounts on each. The tour is a chunk of its own; if it cannot be fetched, the app is as usable without it.
 */
export function TourHost() {
  const { session, offline } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useSyncExternalStore(subscribeTour, tourVersion);
  const [Tour, setTour] = useState<ComponentType<TourProps> | null>(null);
  /** Who is being shown around: another user starts from the beginning. */
  const [walking, setWalking] = useState<string | null>(null);
  const userId = session?.user.id ?? null;
  const role = session?.user.role ?? null;
  const due = isScreenReady() && userId !== null && role !== null && pathname === roleHome(role)
    && (tourAsked() || (tour.startsByItself && !offline && !isTourSeen(userId)));

  useEffect(() => {
    if (due) setWalking(userId);
    else if (userId === null) setWalking(null);
  }, [due, userId]);
  useEffect(() => {
    if (!due || Tour) return undefined;
    let live = true;
    import('./Tour').then((chunk) => { if (live) setTour(() => chunk.Tour); }, () => undefined);
    return () => { live = false; };
  }, [due, Tour]);

  if (userId === null || role === null || walking !== userId || !Tour) return null;
  const end = () => {
    setWalking(null);
    endTour(userId);
    if (pathname !== roleHome(role)) void navigate(roleHome(role), { replace: true });
  };
  return <Tour key={userId} role={role} offline={offline} onEnd={end} />;
}
