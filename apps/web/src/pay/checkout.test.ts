import payHtml from '../../pay.html?raw';
import { OPEN_TIMEOUT_MS, PADDLE_SCRIPT, startCheckout } from './checkout';
import { MESSAGES } from './messages';

type Options = Parameters<NonNullable<Window['Paddle']>['Initialize']>[0];

/** Stands in for Paddle's script: `loads` false is a blocked or failed download. */
function stubPaddle(loads = true) {
  const paddle = { Environment: { set: vi.fn() }, Initialize: vi.fn<(options: Options) => void>() };
  vi.spyOn(document.head, 'append').mockImplementation((node) => {
    const script = node as HTMLScriptElement;
    expect(script.src).toBe(PADDLE_SCRIPT);
    if (loads) window.Paddle = paddle;
    queueMicrotask(() => (loads ? script.onload : (script.onerror as () => void))?.call(script, new Event('load')));
  });
  return paddle;
}
const stubConfig = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
const message = () => document.getElementById('message')!.textContent;
const retry = () => document.getElementById('retry')!;

describe('the checkout page (M31, D-201)', () => {
  beforeEach(() => {
    document.body.innerHTML = /<body>([\s\S]*)<script/.exec(payHtml)![1]!;
    document.documentElement.lang = 'en';
    window.history.replaceState(null, '', '/pay?_ptxn=txn_1');
    stubConfig(200, { environment: 'sandbox', clientToken: 'test_1', returnUrl: 'https://app.test/settings/billing' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete window.Paddle;
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr'; /* logical-css-ignore: resets the document direction */
  });

  it('opens Paddle in sandbox, says so once the window is there, and offers a retry when it is closed', async () => {
    const paddle = stubPaddle();
    const reload = vi.fn();
    await startCheckout(reload);
    expect(paddle.Environment.set).toHaveBeenCalledWith('sandbox');
    const options = paddle.Initialize.mock.calls[0]![0];
    expect(options).toMatchObject({ token: 'test_1', checkout: { settings: { locale: 'en', allowLogout: false, successUrl: 'https://app.test/settings/billing?paid=1' } } });
    expect(message()).toBe(MESSAGES.en.loading);
    expect(document.getElementById('back')!.getAttribute('href')).toBe('https://app.test/settings/billing');
    options.eventCallback({ name: 'checkout.loaded' });
    expect(message()).toBe(MESSAGES.en.open);
    expect(retry().hidden).toBe(true);
    options.eventCallback({ name: 'checkout.closed' });
    expect(message()).toBe(MESSAGES.en.closed);
    retry().click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('live never selects the sandbox, and an Arabic reader gets an Arabic page and window', async () => {
    window.history.replaceState(null, '', '/pay?_ptxn=txn_1&lang=ar');
    stubConfig(200, { environment: 'live', clientToken: 'live_1', returnUrl: 'https://app.test/settings/billing' });
    const paddle = stubPaddle();
    await startCheckout();
    expect(paddle.Environment.set).not.toHaveBeenCalled();
    expect(paddle.Initialize.mock.calls[0]![0].checkout.settings.locale).toBe('ar');
    expect(message()).toBe(MESSAGES.ar.loading);
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('says the window could not open when the script is blocked or the API has no Paddle', async () => {
    stubPaddle(false);
    await startCheckout();
    expect(message()).toBe(MESSAGES.en.failed);
    expect(retry().hidden).toBe(false);

    vi.restoreAllMocks();
    stubConfig(503, {});
    const paddle = stubPaddle();
    await startCheckout();
    expect(message()).toBe(MESSAGES.en.failed);
    expect(paddle.Initialize).not.toHaveBeenCalled();
  });

  it('says so when the window never appears', async () => {
    vi.useFakeTimers();
    stubPaddle();
    await startCheckout();
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS);
    expect(message()).toBe(MESSAGES.en.failed);
  });

  it('without a transaction it loads nothing and points to Billing', async () => {
    window.history.replaceState(null, '', '/pay');
    const append = vi.spyOn(document.head, 'append');
    await startCheckout();
    expect(message()).toBe(MESSAGES.en.missing);
    expect(append).not.toHaveBeenCalled();
    expect(document.getElementById('back')!.getAttribute('href')).toBe('/settings/billing');
  });
});
