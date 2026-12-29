// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCandidateAlternatives,
  probeUrlHealth,
  resolveSingleImageUrl,
  resolveWorkingWebUrl,
  sanitizeWebUrl,
  verifyOrResolveWebUrl,
} from '../webResolver';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('electron/webResolver (autonomous web error self-healing)', () => {
  it('detects HTTP 403 and bare error pages as unhealthy and HTTP 200 content as healthy', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 403, text: async () => '403' })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => '<html><body>403 Forbidden</body></html>',
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => '<html><body><h1>Market Data</h1><p>FTSE 100 live index...</p></body></html>',
        })
    );

    expect((await probeUrlHealth('https://www.investing.com/indices/')).ok).toBe(false);
    expect((await probeUrlHealth('https://blocked.example.com')).ok).toBe(false);
    expect((await probeUrlHealth('https://www.bbc.co.uk/news/business/market-data')).ok).toBe(true);
  });

  it('builds topic-appropriate alternatives excluding the failed host', () => {
    const alts = buildCandidateAlternatives({
      failedUrl: 'https://www.investing.com/indices/',
      title: 'Global Index Performance — MSN Money',
    });
    expect(alts.length).toBeGreaterThanOrEqual(2);
    expect(alts.some((u) => u.includes('bbc.co.uk/news/business/market-data'))).toBe(true);
    expect(alts.every((u) => !u.includes('investing.com'))).toBe(true);
  });

  it('autonomously probes alternatives and resolves the first HTTP 200 working site', async () => {
    const fetchSpy = vi
      .fn()
      // First candidate fails with 403
      .mockResolvedValueOnce({ ok: false, status: 403, text: async () => '403' })
      // Second candidate succeeds with 200
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => '<html><body><h1>Global Markets</h1><p>Live index performance...</p></body></html>',
      });
    vi.stubGlobal('fetch', fetchSpy);

    const resolved = await resolveWorkingWebUrl({
      failedUrl: 'https://www.investing.com/indices/',
      title: 'Global Index Performance',
      errorReason: 'HTTP 403',
    });

    expect(resolved.status).toBe(200);
    expect(resolved.resolvedUrl).not.toContain('investing.com');
    expect(resolved.reason).toContain('investing.com');
  });

  it('pre-flight replaces a 403 URL automatically before spawning the window', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        // Primary URL returns 403
        .mockResolvedValueOnce({ ok: false, status: 403, text: async () => '403' })
        // First alternative returns 200
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => '<html><body><h1>BBC Market Data</h1><p>FTSE 100 and global indices</p></body></html>',
        })
    );

    const res = await verifyOrResolveWebUrl(
      'https://www.investing.com/indices/',
      'Global Index Performance'
    );

    expect(res.url).toBe('https://www.bbc.co.uk/news/business/market-data');
    expect(res.autoResolvedReason).toContain('auto-switched');
  });

  it('strips raw JSON parameters from DuckDuckGo URLs and resolves a single high-res Wikimedia image', async () => {
    expect(
      sanitizeWebUrl(
        'https://duckduckgo.com/?q=Edinburgh+Castle&iax=images&ia=images&o=json'
      )
    ).toBe('https://duckduckgo.com/?q=Edinburgh+Castle&iax=images&ia=images');

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            query: { search: [{ title: 'Edinburgh Castle' }] },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            title: 'Edinburgh Castle',
            originalimage: {
              source:
                'https://upload.wikimedia.org/wikipedia/commons/9/97/Edinburgh_Castle.jpg?utm_source=en.wikipedia.org',
            },
          }),
        })
    );

    const resolved = await resolveSingleImageUrl('Edinburgh Castle');
    expect(resolved?.imageUrl).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/9/97/Edinburgh_Castle.jpg'
    );
    expect(resolved?.title).toBe('Edinburgh Castle');
  });

  it('skips small SVG-PNG logos from Wikipedia and falls through to a real Wikimedia Commons photo', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            query: { search: [{ title: 'Heart of Midlothian F.C.' }] },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            title: 'Heart of Midlothian F.C.',
            originalimage: {
              source:
                'https://thumb.wikimedia.org/wikipedia/en/thumb/6/61/Heart_of_Midlothian_FC_logo.svg/330px-Heart_of_Midlothian_FC_logo.svg.png',
              width: 330,
              height: 316,
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            query: {
              pages: {
                '1': {
                  title: 'File:Tynecastle_Park_2024.jpg',
                  imageinfo: [
                    {
                      mime: 'image/jpeg',
                      thumburl:
                        'https://upload.wikimedia.org/wikipedia/commons/Tynecastle_Park_2024.jpg',
                    },
                  ],
                },
              },
            },
          }),
        })
    );

    const resolved = await resolveSingleImageUrl('Tynecastle Stadium');
    expect(resolved?.imageUrl).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/Tynecastle_Park_2024.jpg'
    );
  });
});
