import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOUNCE_CLEAR_MS, ANNOUNCE_DELAY_MS, LiveAnnouncer, useAnnounce } from './LiveAnnouncer';

let say: (message: string) => void = () => undefined;
function Speaker() {
  say = useAnnounce();
  return null;
}
const region = () => screen.getByTestId('live-announcer');

describe('LiveAnnouncer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('is one visually hidden polite region, empty until something is announced', () => {
    render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    expect(region()).toHaveAttribute('aria-live', 'polite');
    expect(region()).toHaveAttribute('aria-atomic', 'true');
    expect(region()).toHaveClass('sr-only');
    expect(region()).toBeEmptyDOMElement();
  });

  it('sets the message a moment after the call, and empties the region again after the timeout', () => {
    render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    act(() => say('3 alerts need attention'));
    expect(region()).toBeEmptyDOMElement();
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS); });
    expect(region()).toHaveTextContent(/^3 alerts need attention$/);
    act(() => { vi.advanceTimersByTime(ANNOUNCE_CLEAR_MS - 1); });
    expect(region()).toHaveTextContent(/^3 alerts need attention$/);
    act(() => { vi.advanceTimersByTime(1); });
    expect(region()).toBeEmptyDOMElement();
  });

  it('a repeated identical message empties the region first, then says it again with a fresh clear timer', () => {
    render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    act(() => say('Offline'));
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS + 3000); });
    expect(region()).toHaveTextContent(/^Offline$/);

    act(() => say('Offline'));
    // Cleared at once: the next text is a change a screen reader reads, not the same text left in place.
    expect(region()).toBeEmptyDOMElement();
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS); });
    expect(region()).toHaveTextContent(/^Offline$/);
    // The first message's clear timer was cancelled: past its due time the repeat is still there.
    act(() => { vi.advanceTimersByTime(ANNOUNCE_CLEAR_MS - 1000); });
    expect(region()).toHaveTextContent(/^Offline$/);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(region()).toBeEmptyDOMElement();
  });

  it('a newer message replaces a pending one', () => {
    render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    act(() => say('first'));
    act(() => say('second'));
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS); });
    expect(region()).toHaveTextContent(/^second$/);
  });

  it('leaves no timer behind when it unmounts', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    act(() => say('3 alerts need attention'));
    expect(vi.getTimerCount()).toBe(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.runAllTimers(); });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('outside a LiveAnnouncer an announcement is a no-op, not an error', () => {
    render(<Speaker />);
    expect(() => act(() => say('nothing'))).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('above the routes, a message said just before a navigation is still in the region after it', () => {
    // Each route renders its own shell, as every screen's AppShell does, so the screen remounts on navigation.
    function Screen({ to }: { to: string }) {
      const navigate = useNavigate();
      const announce = useAnnounce();
      return <button onClick={() => { announce('You are offline.'); void navigate(to); }}>go</button>;
    }
    render(
      <MemoryRouter initialEntries={['/a']}>
        <LiveAnnouncer>
          <Routes>
            <Route path="/a" element={<Screen to="/b" />} />
            <Route path="/b" element={<p>screen b</p>} />
          </Routes>
        </LiveAnnouncer>
      </MemoryRouter>,
    );
    const before = region();
    act(() => { screen.getByRole('button', { name: 'go' }).click(); });
    expect(screen.getByText('screen b')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS); });
    expect(region()).toBe(before);
    expect(region()).toHaveTextContent(/^You are offline\.$/);
  });
});
