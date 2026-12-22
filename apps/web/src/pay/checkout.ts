import { MESSAGES, type PayState } from './messages';

/** Paddle asks for its script to be loaded from this address, never copied or pinned by hash. */
export const PADDLE_SCRIPT = 'https://cdn.paddle.com/paddle/v2/paddle.js';
/** How long the window may take to appear before the page says it failed. */
export const OPEN_TIMEOUT_MS = 20_000;

interface PaddleJs {
  Environment: { set(name: 'sandbox'): void };
  Initialize(options: {
    token: string;
    checkout: { settings: { displayMode: 'overlay'; locale: string; successUrl: string; allowLogout: boolean } };
    eventCallback: (event: { name?: string }) => void;
  }): void;
}

declare global {
  interface Window {
    Paddle?: PaddleJs;
  }
}

/** Paddle's public settings from the API: the client token is meant to be seen by browsers. */
async function readConfig(): Promise<{ environment: 'sandbox' | 'live'; clientToken: string }> {
  const res = await fetch('/api/billing/paddle/config');
  if (!res.ok) throw new Error(`config ${res.status}`);
  const body = (await res.json()) as { environment?: unknown; clientToken?: unknown };
  if ((body.environment !== 'sandbox' && body.environment !== 'live') || typeof body.clientToken !== 'string') throw new Error('config');
  return { environment: body.environment, clientToken: body.clientToken };
}

function loadPaddle(): Promise<PaddleJs> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PADDLE_SCRIPT;
    script.onload = () => (window.Paddle ? resolve(window.Paddle) : reject(new Error('Paddle')));
    script.onerror = () => reject(new Error('Paddle'));
    document.head.append(script);
  });
}

function show(state: PayState): void {
  const words = MESSAGES[document.documentElement.lang === 'ar' ? 'ar' : 'en'];
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  document.title = words.title;
  byId('title').textContent = words.title;
  byId('message').textContent = words[state];
  byId('back').textContent = words.back;
  byId('retry').textContent = words.retry;
  byId('retry').hidden = state !== 'closed' && state !== 'failed';
}

/**
 * Opens the transaction named in the address (`_ptxn`), which Paddle.js reads itself: our own checkout's, or a link from
 * Paddle's emails to change a card. After a payment Paddle goes to Billing; access comes from the webhook, never from here.
 */
export async function startCheckout(reload: () => void = () => window.location.reload()): Promise<void> {
  document.getElementById('retry')?.addEventListener('click', reload);
  if (!new URLSearchParams(window.location.search).get('_ptxn')) return show('missing');
  show('loading');
  const timer = setTimeout(() => show('failed'), OPEN_TIMEOUT_MS);
  const settle = (state: PayState) => {
    clearTimeout(timer);
    show(state);
  };
  try {
    const [config, paddle] = await Promise.all([readConfig(), loadPaddle()]);
    if (config.environment === 'sandbox') paddle.Environment.set('sandbox');
    paddle.Initialize({
      token: config.clientToken,
      checkout: {
        settings: {
          displayMode: 'overlay',
          locale: document.documentElement.lang === 'ar' ? 'ar' : 'en',
          successUrl: `${window.location.origin}/settings/billing`,
          allowLogout: false,
        },
      },
      eventCallback: ({ name }) => {
        if (name === 'checkout.loaded') settle('open');
        else if (name === 'checkout.closed') settle('closed');
        else if (name === 'checkout.error') settle('failed');
      },
    });
  } catch {
    settle('failed');
  }
}
