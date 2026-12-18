import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDirtyForm } from './dirtyForm';
import { HANDSHAKE_WAIT_MS, askOtherTabs, reportSignedOut, resetUpdateHandshake, startUpdateResponder } from './updateHandshake';

/** Another tab's question, as it arrives on the channel: resolves 'hold' or 'silent'. */
function probe(): Promise<'hold' | 'silent'> {
  const channel = new BroadcastChannel('raseed-update');
  const id = 'probe-' + Math.random();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { channel.close(); resolve('silent'); }, 200);
    channel.onmessage = (event: MessageEvent<{ type: string; id: string }>) => {
      if (event.data.type === 'hold' && event.data.id === id) { clearTimeout(timer); channel.close(); resolve('hold'); }
    };
    channel.postMessage({ type: 'may-apply', id, from: 'another-tab' });
  });
}

/** M21 Task 8 fix round 1: the cross-tab "may I apply?" check. */
describe('this tab answering another tab', () => {
  let banner = false;
  beforeEach(() => {
    banner = false;
    resetUpdateHandshake();
    startUpdateResponder(() => banner);
  });
  afterEach(() => {
    resetUpdateHandshake();
    vi.unstubAllGlobals();
  });

  it('a settled signed-out tab with nothing typed and no banner stays silent', async () => {
    reportSignedOut(true);
    expect(await probe()).toBe('silent');
  });

  it('a tab that is or may be signed in holds (the default until TenantApp says otherwise: platform tabs too)', async () => {
    expect(await probe()).toBe('hold');
    reportSignedOut(true);
    reportSignedOut(false);
    expect(await probe()).toBe('hold');
  });

  it('a tab showing the update banner holds', async () => {
    reportSignedOut(true);
    banner = true;
    expect(await probe()).toBe('hold');
  });

  it('a tab with a dirty form holds', async () => {
    reportSignedOut(true);
    const { unmount } = renderHook(() => useDirtyForm(true));
    expect(await probe()).toBe('hold');
    unmount();
    expect(await probe()).toBe('silent');
  });

  it('ignores its own question', async () => {
    // Signed in, so it would hold another tab's apply; its own question gets no answer and times out as "apply".
    expect(await askOtherTabs()).toBe(true);
  });
});

describe('asking the other tabs', () => {
  const peers: BroadcastChannel[] = [];
  afterEach(() => {
    peers.splice(0).forEach((p) => p.close());
    resetUpdateHandshake();
    vi.unstubAllGlobals();
  });

  it('a "hold" from any tab means no', async () => {
    const peer = new BroadcastChannel('raseed-update');
    peers.push(peer);
    peer.onmessage = (event: MessageEvent<{ type: string; id: string }>) => {
      if (event.data.type === 'may-apply') peer.postMessage({ type: 'hold', id: event.data.id });
    };
    const started = Date.now();
    expect(await askOtherTabs()).toBe(false);
    expect(Date.now() - started).toBeLessThan(HANDSHAKE_WAIT_MS);
  });

  it('no answer in time means yes', async () => {
    expect(await askOtherTabs()).toBe(true);
  });

  it('without BroadcastChannel, never yes', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    expect(await askOtherTabs()).toBe(false);
  });
});
