export const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const WIKIMEDIA_UA =
  'BragaDesktopAI/1.0 (https://github.com/s7evie/braga-desktop-ai)';

export interface SingleImageResolution {
  imageUrl: string;
  title: string;
  source: string;
}

/**
 * Cleans up web URLs before rendering — strips raw JSON API params (e.g. DuckDuckGo `&o=json`)
 * and converts blocked Google search URLs to DuckDuckGo.
 */
export function sanitizeWebUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'https://www.bbc.co.uk';
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (/(^|\.)duckduckgo\.com$/i.test(parsed.hostname)) {
      parsed.searchParams.delete('o');
      parsed.searchParams.delete('format');
      return parsed.toString();
    }
    if (/(^|\.)google\./i.test(parsed.hostname) && parsed.pathname === '/search') {
      const q = parsed.searchParams.get('q');
      if (q) {
        const isImages =
          parsed.searchParams.get('tbm') === 'isch' ||
          parsed.searchParams.get('udm') === '2';
        return isImages
          ? `https://duckduckgo.com/?q=${encodeURIComponent(q)}&iax=images&ia=images`
          : `https://duckduckgo.com/?q=${encodeURIComponent(q)}`;
      }
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

/**
 * Resolves a single verified high-resolution photo URL for a topic using
 * Wikipedia's REST page summary API with Wikimedia Commons search fallback.
 */
export async function resolveSingleImageUrl(
  query: string,
  timeoutMs = 4500
): Promise<SingleImageResolution | null> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // 1. Wikipedia article search -> high-res originalimage from REST summary
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      cleanQuery
    )}&srlimit=2&format=json`;
    const searchRes = await fetch(searchUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': WIKIMEDIA_UA },
    });
    if (searchRes.ok) {
      const searchJson = (await searchRes.json()) as {
        query?: { search?: Array<{ title?: string }> };
      };
      const titles = (searchJson.query?.search || [])
        .map((item) => item.title?.trim())
        .filter((t): t is string => Boolean(t));

      for (const pageTitle of titles) {
        const sumRes = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
            pageTitle.replace(/ /g, '_')
          )}`,
          {
            signal: controller.signal,
            headers: { 'User-Agent': WIKIMEDIA_UA },
          }
        );
        if (!sumRes.ok) continue;
        const sumJson = (await sumRes.json()) as {
          title?: string;
          originalimage?: { source?: string; width?: number; height?: number };
          thumbnail?: { source?: string; width?: number; height?: number };
        };
        const chosen = sumJson.originalimage || sumJson.thumbnail;
        const rawImg = chosen?.source;
        const isSmallOrGraphic =
          !rawImg ||
          /\.svg\b/i.test(rawImg) ||
          /(?:^|[/_-])(logo|crest|coat_of_arms|flag|emblem|icon|map|locator)/i.test(
            rawImg
          ) ||
          (typeof chosen?.width === 'number' && chosen.width < 500);
        if (!isSmallOrGraphic && rawImg) {
          const cleanImg = rawImg.split('?')[0];
          return {
            imageUrl: cleanImg,
            title: sumJson.title || cleanQuery,
            source: 'Wikimedia Commons',
          };
        }
      }
    }

    // 2. Fallback: Wikimedia Commons direct file search (namespace 6)
    const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
      cleanQuery
    )}&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=1920&format=json`;
    const commonsRes = await fetch(commonsUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': WIKIMEDIA_UA },
    });
    if (commonsRes.ok) {
      const commonsJson = (await commonsRes.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              imageinfo?: Array<{
                thumburl?: string;
                url?: string;
                mime?: string;
              }>;
            }
          >;
        };
      };
      const pages = Object.values(commonsJson.query?.pages || {});
      for (const page of pages) {
        const info = page.imageinfo?.[0];
        if (!info?.mime || !/^image\/(jpeg|png|webp)$/i.test(info.mime)) continue;
        const imgUrl = info.thumburl || info.url;
        if (
          imgUrl &&
          !/(?:^|[/_-])(logo|crest|coat_of_arms|flag|emblem|icon)/i.test(imgUrl)
        ) {
          return {
            imageUrl: imgUrl,
            title: cleanQuery,
            source: 'Wikimedia Commons',
          };
        }
      }
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }

  return null;
}

export interface WebProbeResult {
  ok: boolean;
  status: number;
  reason?: string;
}

export interface WebFallbackRequest {
  failedUrl: string;
  title?: string;
  description?: string;
  errorReason?: string;
  attemptedUrls?: string[];
}

export interface WebFallbackResolution {
  resolvedUrl: string;
  reason: string;
  status: number;
}

const BLOCKED_BODY_PATTERN =
  /^(?:\s*(?:403|404|451|500|502|503)\b|\s*access\s+denied\b|\s*forbidden\b|\s*error\s+403\b)/i;

/**
 * Probes an HTTP(S) URL with a standard desktop User-Agent to check whether it loads
 * cleanly (HTTP 2xx/3xx and not a bare 403/Access Denied/anti-bot block page).
 */
export async function probeUrlHealth(
  url: string,
  timeoutMs = 3500
): Promise<WebProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-GB,en;q=0.9',
      },
    });

    if (!res.ok) {
      return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
    }

    const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      return { ok: true, status: res.status };
    }
    if (contentType.includes('application/json')) {
      return {
        ok: false,
        status: 406,
        reason: 'URL returned raw JSON instead of a web page',
      };
    }

    // Read only a small prefix to detect soft-block/error pages quickly
    const text = (await res.text()).slice(0, 2000);
    const stripped = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (
      (stripped.length > 0 && stripped.length < 180 && BLOCKED_BODY_PATTERN.test(stripped)) ||
      /just a moment\.\.\.|attention required! \| cloudflare|verify you are human|pardon our interruption/i.test(
        stripped
      )
    ) {
      return {
        ok: false,
        status: 403,
        reason: 'Site returned an access restriction page',
      };
    }

    return { ok: true, status: res.status };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      reason: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds topic-appropriate open alternative URLs when a primary site returns 403/404/error.
 */
export function buildCandidateAlternatives(req: WebFallbackRequest): string[] {
  const context = `${req.title || ''} ${req.description || ''} ${req.failedUrl}`.toLowerCase();
  const queryTopic = (req.title || req.description || '')
    .replace(/\b(web|msn money|investing\.com|google|images?)\b/gi, '')
    .replace(/[—–|:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const candidates: string[] = [];

  if (
    /\b(index|indices|stocks?|markets?|ftse|s&p|dow|nasdaq|finance|money|shares?|equities|crypto|forex)\b/.test(
      context
    )
  ) {
    candidates.push(
      'https://www.bbc.co.uk/news/business/market-data',
      'https://www.google.com/finance/markets/indexes',
      'https://www.msn.com/en-gb/money/markets',
      'https://finance.yahoo.com/markets/world-indices/'
    );
  } else if (/\b(weather|forecast|met office|temperature|rain)\b/.test(context)) {
    candidates.push(
      'https://www.bbc.co.uk/weather',
      'https://www.metoffice.gov.uk/weather/forecast/uk'
    );
  } else if (/\b(football|hearts|scottish|premiership|sport|fixtures|scores|bbc sport)\b/.test(context)) {
    candidates.push(
      'https://www.bbc.co.uk/sport/football/scottish-premiership',
      'https://www.bbc.co.uk/sport'
    );
  } else if (/\b(news|headlines|world|uk)\b/.test(context)) {
    candidates.push('https://www.bbc.co.uk/news', 'https://news.sky.com/uk');
  } else if (/\b(image|images|photo|photos|pictures?)\b/.test(context) && queryTopic) {
    candidates.push(
      `https://duckduckgo.com/?q=${encodeURIComponent(queryTopic)}&iax=images&ia=images`,
      `https://www.bing.com/images/search?q=${encodeURIComponent(queryTopic)}`
    );
  }

  // Universal open search fallback so the user always gets live, relevant results
  const searchQuery =
    queryTopic ||
    req.failedUrl
      .replace(/^https?:\/\/(www\.)?/i, '')
      .replace(/[/?&=_-]+/g, ' ')
      .trim();
  if (searchQuery) {
    candidates.push(`https://duckduckgo.com/?q=${encodeURIComponent(searchQuery)}`);
  }

  const excluded = new Set<string>(
    [req.failedUrl, ...(req.attemptedUrls || [])].map((u) => u.trim().toLowerCase())
  );

  let failedHost = '';
  try {
    failedHost = new URL(req.failedUrl).hostname.toLowerCase();
  } catch {
    // Ignore malformed failedUrl
  }

  return candidates.filter((url) => {
    const low = url.toLowerCase();
    if (excluded.has(low)) return false;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (failedHost && host === failedHost) return false;
    } catch {
      return false;
    }
    return true;
  });
}

/**
 * Autonomously investigates a failed URL, probes open alternatives live, and returns
 * the first verified HTTP 200 working URL with zero user interaction.
 */
export async function resolveWorkingWebUrl(
  req: WebFallbackRequest
): Promise<WebFallbackResolution> {
  const candidates = buildCandidateAlternatives(req);

  for (const candidate of candidates) {
    const probe = await probeUrlHealth(candidate, 3000);
    if (probe.ok) {
      let fromHost = req.failedUrl;
      let toHost = candidate;
      try {
        fromHost = new URL(req.failedUrl).hostname.replace(/^www\./, '');
        toHost = new URL(candidate).hostname.replace(/^www\./, '');
      } catch {
        // Keep raw strings
      }
      return {
        resolvedUrl: candidate,
        reason: `${req.errorReason || 'Site blocked'} on ${fromHost} — auto-switched to ${toHost}`,
        status: probe.status,
      };
    }
  }

  // Last-resort guaranteed DuckDuckGo search URL
  const fallbackTopic = (req.title || req.description || req.failedUrl)
    .replace(/^https?:\/\//i, '')
    .trim();
  const ddg = `https://duckduckgo.com/?q=${encodeURIComponent(fallbackTopic)}`;
  return {
    resolvedUrl: ddg,
    reason: `${req.errorReason || 'Site unavailable'} — opened DuckDuckGo results instead`,
    status: 200,
  };
}

/**
 * Pre-flight verifies a web window URL before spawning; if the primary URL fails
 * (e.g. 403 on investing.com), silently resolves a working alternative before display.
 */
export async function verifyOrResolveWebUrl(
  url: string,
  title?: string,
  description?: string
): Promise<{ url: string; autoResolvedReason?: string }> {
  const sanitized = sanitizeWebUrl(url);
  const hadRawApiParam = /[?&](?:o|format)=json\b/i.test(url);
  const probe = await probeUrlHealth(sanitized, 2600);
  if (probe.ok) {
    return {
      url: sanitized,
      autoResolvedReason: hadRawApiParam
        ? 'Cleaned raw API query parameters so the page renders cleanly'
        : undefined,
    };
  }
  const resolved = await resolveWorkingWebUrl({
    failedUrl: sanitized,
    title,
    description,
    errorReason: probe.reason || `HTTP ${probe.status}`,
  });
  return {
    url: resolved.resolvedUrl,
    autoResolvedReason: resolved.reason,
  };
}
