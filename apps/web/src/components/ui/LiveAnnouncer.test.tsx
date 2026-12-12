import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LiveAnnouncer, useAnnounce } from './LiveAnnouncer';

let say: (message: string) => void = () => undefined;
function Speaker() {
  say = useAnnounce();
  return null;
}

describe('LiveAnnouncer', () => {
  it('is one visually hidden polite region, empty until something is announced', () => {
    render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    const region = screen.getByTestId('live-announcer');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveAttribute('aria-atomic', 'true');
    expect(region).toHaveClass('sr-only');
    expect(region).toBeEmptyDOMElement();
  });

  it('puts the announced message in the region', () => {
    render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    act(() => say('3 alerts need attention'));
    expect(screen.getByTestId('live-announcer')).toHaveTextContent(/^3 alerts need attention$/);
  });

  it('the same message twice is a new node, so it is read again', () => {
    render(<LiveAnnouncer><Speaker /></LiveAnnouncer>);
    act(() => say('Offline'));
    const first = screen.getByTestId('live-announcer').firstElementChild;
    act(() => say('Offline'));
    const second = screen.getByTestId('live-announcer').firstElementChild;
    expect(second).toHaveTextContent('Offline');
    expect(second).not.toBe(first);
  });

  it('outside a LiveAnnouncer an announcement is a no-op, not an error', () => {
    render(<Speaker />);
    expect(() => act(() => say('nothing'))).not.toThrow();
  });
});
