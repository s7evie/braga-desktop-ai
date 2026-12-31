// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCandidateAlternatives,
  probeUrlHealth,
  resolveIplayerEpisodeUrl,
  resolveIplayerShowUrl,
  resolveSingleImageUrl,
  resolveWorkingWebUrl,
  sanitizeWebUrl,
  shouldOpenInDesktopBrowser,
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
    expect(alts.some((u) => u.includes('google.com/finance/markets/indexes'))).toBe(true);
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

    expect(res.url).toBe('https://www.google.com/finance/markets/indexes');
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

  it('routes signed-in and DRM portals to the desktop browser while keeping news/search inside HUD', () => {
    expect(shouldOpenInDesktopBrowser('https://www.bbc.co.uk/iplayer')).toBe(true);
    expect(shouldOpenInDesktopBrowser('https://www.bbc.co.uk/iplayer/episode/m002nzws/elvis')).toBe(true);
    expect(shouldOpenInDesktopBrowser('https://www.netflix.com/browse')).toBe(true);
    expect(shouldOpenInDesktopBrowser('https://mail.google.com/mail/u/0/')).toBe(true);
    expect(shouldOpenInDesktopBrowser('https://www.bbc.co.uk/news/scotland')).toBe(false);
    expect(shouldOpenInDesktopBrowser('https://www.bbc.co.uk/sport')).toBe(false);
    expect(shouldOpenInDesktopBrowser('https://duckduckgo.com/?q=Edinburgh')).toBe(false);
  });

  it('resolves exact BBC iPlayer show slug over unrelated news clips mentioning the same word', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          [
            '<a href="/iplayer/episode/l005993p/miliband-says-uk-cant-support-us-strikes-on-cuba">News</a>',
            '<a href="/iplayer/episodes/b093ypxy/strike">Strike</a>',
            '<a href="/iplayer/episode/m001wm1x/miners-strike-a-frontline-story">Miners</a>',
          ].join(''),
      })
    );

    const res = await resolveIplayerShowUrl('Strike');
    expect(res.url).toBe('https://www.bbc.co.uk/iplayer/episodes/b093ypxy/strike');
    expect(res.matchedSlug).toBe('strike');
  });

  it('does not falsely match generic phrases to unrelated shows and resolves series episode links cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          '<a href="/iplayer/episodes/b006mj59/top-gear">Top Gear</a>',
      })
    );
    const noFalseHit = await resolveIplayerShowUrl('See You At The Top');
    expect(noFalseHit.url).toBe(
      'https://www.bbc.co.uk/iplayer/search?q=See%20You%20At%20The%20Top'
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          [
            '<a href="/iplayer/episode/b093vftv/strike-the-cuckoos-calling-episode-1">Ep 1</a>',
            '<a href="/iplayer/episode/b093vg07/strike-the-cuckoos-calling-episode-2">Ep 2</a>',
          ].join(''),
      })
    );
    const ep1 = await resolveIplayerEpisodeUrl(
      'https://www.bbc.co.uk/iplayer/episodes/b093ypxy/strike',
      1
    );
    expect(ep1).toBe(
      'https://www.bbc.co.uk/iplayer/episode/b093vftv/strike-the-cuckoos-calling-episode-1'
    );
  });

  it('resolves compound Whisper splits like "Amanda Land" to Amandaland and rejects generic phrases like "the first episode"', async () => {
    // 1. "Amanda Land" search only returns "amanda-alans-italian-job", so compound retry queries "amandaland"
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          text: async () =>
            '<a href="/iplayer/episodes/m001abc1/amanda-alans-italian-job">Amanda & Alan</a>',
        })
        .mockResolvedValueOnce({
          ok: true,
          text: async () =>
            '<a href="/iplayer/episodes/m0024pyy/amandaland">Amandaland</a>',
        })
    );
    const amanda = await resolveIplayerShowUrl('Amanda Land');
    expect(amanda.url).toBe('https://www.bbc.co.uk/iplayer/episodes/m0024pyy/amandaland');
    expect(amanda.matchedSlug).toBe('amandaland');

    // 2. Generic phrase "the first episode" must NEVER match "first-ministers-questions"
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          '<a href="/iplayer/episodes/b006n27d/first-ministers-questions">FMQs</a>',
      })
    );
    const firstEp = await resolveIplayerShowUrl('the first episode');
    expect(firstEp.matchedSlug).toBeUndefined();
    expect(firstEp.url).toBe(
      'https://www.bbc.co.uk/iplayer/search?q=the%20first%20episode'
    );

    // 3. Series-N-M episode slug format (e.g. amandaland-series-1-1-house-party, amandaland-series-1-2-...)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          [
            '<a href="/iplayer/episode/m0024pyz/amandaland-series-1-2-school-run">Ep 2</a>',
            '<a href="/iplayer/episode/m0024pyx/amandaland-series-1-1-house-party">Ep 1</a>',
          ].join(''),
      })
    );
    const ep1 = await resolveIplayerEpisodeUrl(
      'https://www.bbc.co.uk/iplayer/episodes/m0024pyy/amandaland',
      1
    );
    expect(ep1).toBe(
      'https://www.bbc.co.uk/iplayer/episode/m0024pyx/amandaland-series-1-1-house-party'
    );
  });
});
