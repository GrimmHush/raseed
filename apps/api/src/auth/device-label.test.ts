import { deviceLabel } from './device-label';

describe('deviceLabel (O2: a coarse "Browser · OS" label for the audit row and the Users screen)', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.130 Safari/537.36', 'Chrome 120 · Windows'],
    ['Mozilla/5.0 (Linux; Android 13; SM-A515F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36', 'Chrome 119 · Android'],
    ['Mozilla/5.0 (Linux; Android 13; SM-A515F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36', 'Samsung Internet 23 · Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1', 'Safari 16 · iOS'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1', 'Chrome 120 · iOS'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15', 'Safari 17 · macOS'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91', 'Edge 120 · Windows'],
    ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0', 'Firefox 121 · Linux'],
    ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Chrome 120 · ChromeOS'],
  ])('%s', (ua, label) => {
    expect(deviceLabel(ua)).toBe(label);
  });

  it('names only what it recognises, and nothing when it recognises nothing', () => {
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) SomethingNew/3')).toBe('Windows');
    expect(deviceLabel('curl/8.4.0')).toBeNull();
    expect(deviceLabel('')).toBeNull();
    expect(deviceLabel(undefined)).toBeNull();
  });

  it('never stores the raw header: injected text and an oversized version come out as fixed words and at most four digits', () => {
    const label = deviceLabel(`<script>alert(1)</script> Chrome/1234567890 (Windows NT 10.0) ${'x'.repeat(5000)}`);
    expect(label).toBe('Chrome 1234 · Windows');
    expect(label!.length).toBeLessThanOrEqual(200);
  });
});
