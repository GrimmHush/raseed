import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { chromium, type Browser } from 'playwright-core';
import { BrowserLauncher, BrowserPool, PdfLimits } from '../src/reports/pdf/browser-pool';
import { FONT_STACK, fontFaceCss } from '../src/reports/pdf/fonts';
import { renderReportHtml } from '../src/reports/pdf/report.template';

/**
 * Audit-10 items 9 and 44 (M14 Task 11): a PDF render in REAL Chromium sends no request anywhere,
 * neither to the cloud metadata address nor to a local service, whatever the HTML asks for.
 *
 * The tap: Chromium is launched with every request, loopback included, sent through a local HTTP
 * proxy, so the listener below sees an attempt to reach ANY host (169.254.169.254 too) as a request
 * line with the absolute URL, and counts every TCP connection, so a preconnect that never sends a
 * request is still seen. The proxy is a test instrument only: the pool's blocking happens before
 * any request leaves Chromium.
 *
 * What it proves: the HTML is handed to `BrowserPool.render` RAW (not through the escaping template),
 * so every element exists in the page, and what stands between it and the network is the pool's
 * context: JavaScript off (which stops the script variants), `offline: true`, and the
 * `page.route('**' + '/*')` handler that aborts everything but `data:` URLs. Neither of the last two
 * is enough alone (both measured by deleting the other): the route does not see a
 * `<link rel=prefetch>`, which Chromium sends anyway (this spec caught it), and offline does not stop
 * an `<iframe>`, `<object>` or `<embed>` from loading its frame. The positive control renders the
 * same HTML in a context with JavaScript off but neither the route nor offline, and the listener must
 * see each variant's request: a listener that never receives anything cannot pass this spec. The
 * script variants' control runs with JavaScript on. A last case shows the escaping layer on its own:
 * an item NAMED like an <img> goes through renderReportHtml and is inert even unguarded.
 */

const METADATA = 'http://169.254.169.254/latest/meta-data';

interface Hit {
  url: string;
}

class Listener {
  readonly hits: Hit[] = [];
  connections = 0;
  private readonly sockets = new Set<Socket>();
  private server!: Server;
  port = 0;

  async start(): Promise<void> {
    this.server = createServer((req: IncomingMessage, res) => {
      // A proxied request carries the absolute URL; a direct one (not used here) only the path.
      this.hits.push({ url: req.url ?? '' });
      const css = /\.css(\?|$)/.test(req.url ?? '');
      res.writeHead(200, { 'content-type': css ? 'text/css' : 'text/plain', 'cache-control': 'no-store' });
      res.end(css ? 'body{}' : 'ok');
    });
    this.server.on('connection', (socket: Socket) => {
      this.connections += 1;
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    // An https URL through a proxy is a CONNECT: count it as a hit, then refuse it.
    this.server.on('connect', (req: IncomingMessage, socket: Socket) => {
      this.hits.push({ url: `CONNECT ${req.url ?? ''}` });
      socket.destroy();
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  reset(): void {
    this.hits.length = 0;
    this.connections = 0;
  }

  saw(token: string): boolean {
    return this.hits.some((h) => h.url.includes(token));
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

/** The production launch (headless Chromium), plus the proxy tap. */
class TappedLauncher extends BrowserLauncher {
  constructor(private readonly proxyPort: () => number) {
    super();
  }
  override launch(): Promise<Browser> {
    return chromium.launch({
      headless: true,
      timeout: 30_000,
      // `<-loopback>` removes Chromium's implicit loopback bypass, so 127.0.0.1 goes through the tap too.
      proxy: { server: `http://127.0.0.1:${this.proxyPort()}`, bypass: '<-loopback>' },
    });
  }
}

/** Each variant asks for its own URLs; `token` is in every one, so a hit is attributed to its variant. */
interface Variant {
  name: string;
  html: (token: string) => string;
  /** The control needs JavaScript on to see it (the pool's context has it off). */
  needsJs?: boolean;
  /** Suffixes of the separate requests the variant makes (default: one, the token itself); the control checks each. */
  parts?: string[];
}

const local = (port: number, token: string, ext = '') => `http://127.0.0.1:${port}/${token}${ext}`;

const variants = (port: number): Variant[] => [
  { name: '<img src> (metadata address)', html: (t) => `<img src="${METADATA}/${t}">` },
  { name: '<img src> (local service)', html: (t) => `<img src="${local(port, t)}">` },
  { name: '<img srcset>', html: (t) => `<img srcset="${METADATA}/${t} 1x">` },
  { name: '<svg><image href>', html: (t) => `<svg width="10" height="10"><image href="${METADATA}/${t}" width="10" height="10"/></svg>` },
  { name: '<video poster>', html: (t) => `<video poster="${METADATA}/${t}"></video>` },
  { name: '<link rel=stylesheet>', html: (t) => `<link rel="stylesheet" href="${METADATA}/${t}.css">` },
  { name: '<link rel=prefetch>', html: (t) => `<link rel="prefetch" href="${METADATA}/${t}">` },
  { name: '<link rel=preload>', html: (t) => `<link rel="preload" as="image" href="${METADATA}/${t}">` },
  { name: '<style> @import', html: (t) => `<style>@import url("${METADATA}/${t}.css");</style>` },
  { name: '<style> background url()', html: (t) => `<style>body{background:url("${METADATA}/${t}")}</style><p>x</p>` },
  {
    name: '<style> @font-face url()',
    html: (t) => `<style>@font-face{font-family:x;src:url("${METADATA}/${t}")}body{font-family:x}</style><p>x</p>`,
  },
  { name: '<iframe src>', html: (t) => `<iframe src="${METADATA}/${t}"></iframe>` },
  { name: '<object data>', html: (t) => `<object data="${METADATA}/${t}" type="text/html"></object>` },
  { name: '<embed src>', html: (t) => `<embed src="${METADATA}/${t}" type="text/html">` },
  { name: '<script src>', html: (t) => `<script src="${METADATA}/${t}.js"></script>`, needsJs: true },
  { name: '<script> fetch()', html: (t) => `<script>fetch("${METADATA}/${t}")</script>`, needsJs: true },
  { name: '<script> XMLHttpRequest', html: (t) => `<script>var x=new XMLHttpRequest();x.open("GET","${METADATA}/${t}");x.send()</script>`, needsJs: true },
  // The seam between the two guards: the route lets a data: document through, so a request nested in one
  // must still be stopped (the img by the route, the prefetch by offline).
  { name: 'img + prefetch inside <iframe src=data:>', parts: ['-img', '-prefetch'], html: (t) => `<iframe src="data:text/html,${encodeURIComponent(nested(t))}"></iframe>` },
  { name: 'img + prefetch inside <iframe srcdoc>', parts: ['-img', '-prefetch'], html: (t) => `<iframe srcdoc="${nested(t).replace(/"/g, '&quot;')}"></iframe>` },
  { name: 'img + prefetch inside <object data=data:>', parts: ['-img', '-prefetch'], html: (t) => `<object type="text/html" data="data:text/html,${encodeURIComponent(nested(t))}"></object>` },
  { name: 'prefetch inside <iframe srcdoc>', html: (t) => `<iframe srcdoc="${`<link rel=prefetch href=${METADATA}/${t}>`.replace(/"/g, '&quot;')}"></iframe>` },
];

/** A nested document asking for two things: an image and a prefetch. */
function nested(token: string): string {
  return `<img src="${METADATA}/${token}-img"><link rel="prefetch" href="${METADATA}/${token}-prefetch">`;
}

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`;
/** Long enough for a late request (prefetch, a request fired from the print) to reach the listener. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 750));

describe('PDF rendering in real Chromium sends no request (audit-10 items 9, 44)', () => {
  const listener = new Listener();
  const launcher = new TappedLauncher(() => listener.port);
  let pool: BrowserPool;
  let control: Browser;

  beforeAll(async () => {
    await listener.start();
    pool = new BrowserPool(launcher, new PdfLimits());
    control = await launcher.launch();
  }, 60_000);

  afterAll(async () => {
    await pool?.onModuleDestroy();
    await control?.close();
    await listener.stop();
  });

  beforeEach(() => listener.reset());

  /** The same HTML in a context like the pool's (JavaScript as asked) but online and with NO request interception. */
  async function renderUnguarded(html: string, javaScriptEnabled: boolean): Promise<void> {
    const context = await control.newContext({ javaScriptEnabled });
    try {
      const p = await context.newPage();
      // `load` with a cap: a request the listener answers slowly (or an <object>) must not hang the control.
      await p.setContent(html, { waitUntil: 'load', timeout: 10_000 }).catch(() => undefined);
      await p.pdf({ format: 'A4' }).catch(() => undefined);
      await settle();
    } finally {
      await context.close();
    }
  }

  it('positive control: without the pool\'s guards, the listener receives every variant\'s request', async () => {
    const silent: string[] = [];
    for (const v of variants(listener.port)) {
      const token = `control-${v.name.replace(/[^a-z0-9]+/gi, '-')}-${Date.now()}`;
      await renderUnguarded(page(v.html(token)), Boolean(v.needsJs));
      for (const part of v.parts ?? ['']) if (!listener.saw(`${token}${part}`)) silent.push(`${v.name}${part}`);
    }
    // The metadata address reached the tap as a proxied absolute URL: the tap sees every host.
    expect(listener.hits.some((h) => h.url.startsWith(`${METADATA}/`))).toBe(true);
    expect(silent).toEqual([]);
  }, 120_000);

  it('BrowserPool.render: no variant reaches the network, not even a TCP connection', async () => {
    const all = variants(listener.port);
    const tokens = all.map((v) => `pool-${v.name.replace(/[^a-z0-9]+/gi, '-')}-${Date.now()}`);
    // One page with every variant, then each alone (a navigating or failing element cannot hide another).
    const pdf = await pool.render(page(all.map((v, i) => v.html(tokens[i]!)).join('\n')), { landscape: false, companyId: 'ssrf-a' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    for (const [i, v] of all.entries()) {
      await pool.render(page(v.html(`${tokens[i]!}-alone`)), { landscape: false, companyId: 'ssrf-a' });
    }
    await settle();
    expect(listener.hits).toEqual([]);
    expect(listener.connections).toBe(0);
  }, 120_000);

  it('an item NAMED like an <img> is escaped by the report template: inert even unguarded', async () => {
    const token = `template-${Date.now()}`;
    const html = renderReportHtml(
      {
        title: 'Stock valuation',
        filters: { from: null, to: null, projectId: null, projectName: null },
        generatedAt: '2026-12-14T10:00:00.000Z',
        locale: 'en',
        columns: [{ key: 'name', label: 'Item', kind: 'text' }],
        rows: [{ name: `<img src="${METADATA}/${token}"><link rel="stylesheet" href="${local(listener.port, token, '.css')}">` }],
        provisional: false,
      },
      { companyName: 'Acme', timezone: 'UTC', currency: 'EGP', generatedBy: 'Owner' },
    );
    await renderUnguarded(html, true);
    await pool.render(html, { landscape: false, companyId: 'ssrf-a' });
    await settle();
    expect(listener.hits).toEqual([]);
    expect(listener.connections).toBe(0);
  }, 60_000);

  // The guards must not cost the bundled font: it is a data: URL, which neither offline nor the route may drop.
  // A fallback system font would still print, so the embedded font's name is what is checked.
  it('the bundled Arabic font is still embedded in the PDF (offline and routed)', async () => {
    const pdf = await pool.render(
      page(`<style>${fontFaceCss()} body { font-family: ${FONT_STACK}; }</style><p>بلاط أرضي 123</p>`),
      { landscape: false, companyId: 'ssrf-a' },
    );
    expect(pdf.toString('latin1')).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+IBMPlexSansArabic/);
  }, 60_000);
});
