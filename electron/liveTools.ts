import fs from 'node:fs';
import type {
  AssistantConfig,
  ToolActionInstruction,
} from '../src/types/assistant';
import { collectSystemTelemetry } from './systemTelemetry';

export interface LiveWeatherResult {
  location: string;
  tempC: number;
  feelsLikeC: number;
  windMph: number;
  condition: string;
  highC?: number;
  lowC?: number;
  spokenSummary: string;
}

export interface LiveMarketQuoteResult {
  name: string;
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  currency: string;
  spokenSummary: string;
}

export interface CalendarEventItem {
  summary: string;
  startTime: string;
  endTime?: string;
  location?: string;
  allDay?: boolean;
}

const WMO_WEATHER_LABELS: Record<number, string> = {
  0: 'clear skies',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'foggy',
  48: 'freezing fog',
  51: 'light drizzle',
  53: 'moderate drizzle',
  55: 'dense drizzle',
  61: 'light rain',
  63: 'moderate rain',
  65: 'heavy rain',
  66: 'light freezing rain',
  67: 'heavy freezing rain',
  71: 'light snow',
  73: 'moderate snow',
  75: 'heavy snow',
  77: 'snow grains',
  80: 'light rain showers',
  81: 'moderate rain showers',
  82: 'heavy rain showers',
  85: 'light snow showers',
  86: 'heavy snow showers',
  95: 'thunderstorms',
  96: 'thunderstorms with hail',
  99: 'heavy thunderstorms with hail',
};

/**
 * Fetches live local weather via free, zero-key Open-Meteo APIs (UK units: °C, mph).
 */
export async function fetchLiveWeather(
  locationQuery = 'Edinburgh',
  timeoutMs = 4500
): Promise<LiveWeatherResult | null> {
  const cleanCity = locationQuery.trim() || 'Edinburgh';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        cleanCity
      )}&count=1&language=en&format=json`,
      { signal: controller.signal }
    );
    if (!geoRes.ok) return null;
    const geoJson = (await geoRes.json()) as {
      results?: Array<{
        name: string;
        country?: string;
        latitude: number;
        longitude: number;
      }>;
    };
    const place = geoJson.results?.[0];
    if (!place) return null;

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&wind_speed_unit=mph&timezone=auto&forecast_days=1`,
      { signal: controller.signal }
    );
    if (!wxRes.ok) return null;
    const wxJson = (await wxRes.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
      };
    };
    const cur = wxJson.current;
    if (typeof cur?.temperature_2m !== 'number') return null;

    const tempC = Math.round(cur.temperature_2m);
    const feelsLikeC = Math.round(cur.apparent_temperature ?? cur.temperature_2m);
    const windMph = Math.round(cur.wind_speed_10m ?? 0);
    const condition = WMO_WEATHER_LABELS[cur.weather_code ?? 0] || 'mixed conditions';
    const highC =
      typeof wxJson.daily?.temperature_2m_max?.[0] === 'number'
        ? Math.round(wxJson.daily.temperature_2m_max[0])
        : undefined;
    const lowC =
      typeof wxJson.daily?.temperature_2m_min?.[0] === 'number'
        ? Math.round(wxJson.daily.temperature_2m_min[0])
        : undefined;

    const rangePart =
      typeof highC === 'number' && typeof lowC === 'number'
        ? ` Today's high is ${highC}°C with a low of ${lowC}°C.`
        : '';

    return {
      location: place.name,
      tempC,
      feelsLikeC,
      windMph,
      condition,
      highC,
      lowC,
      spokenSummary: `It's currently ${tempC}°C with ${condition} in ${place.name} (feels like ${feelsLikeC}°C, winds ${windMph} mph).${rangePart}`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const MARKET_SYMBOL_MAP: Array<{ pattern: RegExp; symbol: string; name: string }> = [
  { pattern: /\bftse\s*250\b/i, symbol: '^FTMC', name: 'FTSE 250' },
  { pattern: /\bftse(?:\s*100)?\b/i, symbol: '^FTSE', name: 'FTSE 100' },
  { pattern: /\bs&p(?:\s*500)?\b/i, symbol: '^GSPC', name: 'S&P 500' },
  { pattern: /\bnasdaq\b/i, symbol: '^IXIC', name: 'Nasdaq Composite' },
  { pattern: /\bdow(?:\s+jones)?\b/i, symbol: '^DJI', name: 'Dow Jones' },
  { pattern: /\b(gbp|pound).*(usd|dollar)\b/i, symbol: 'GBPUSD=X', name: 'GBP/USD' },
  { pattern: /\bbitcoin|btc\b/i, symbol: 'BTC-USD', name: 'Bitcoin' },
  { pattern: /\bnvidia|nvda\b/i, symbol: 'NVDA', name: 'NVIDIA' },
  { pattern: /\bapple|aapl\b/i, symbol: 'AAPL', name: 'Apple' },
  { pattern: /\btesla|tsla\b/i, symbol: 'TSLA', name: 'Tesla' },
  { pattern: /\bgold\b/i, symbol: 'GC=F', name: 'Gold' },
];

/**
 * Fetches a live market index or stock quote cleanly via Yahoo Finance v8 chart endpoint (no key).
 */
export async function fetchLiveMarketQuote(
  query: string,
  timeoutMs = 4500
): Promise<LiveMarketQuoteResult | null> {
  const matched = MARKET_SYMBOL_MAP.find((entry) => entry.pattern.test(query));
  if (!matched) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        matched.symbol
      )}?interval=1d&range=2d`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
        },
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            previousClose?: number;
            currency?: string;
          };
        }>;
      };
    };
    const meta = json.chart?.result?.[0]?.meta;
    const price = meta?.regularMarketPrice;
    if (typeof price !== 'number' || !Number.isFinite(price)) return null;

    const prev = meta?.previousClose ?? meta?.chartPreviousClose ?? price;
    const change = price - prev;
    const changePercent = prev > 0 ? (change / prev) * 100 : 0;
    const dir = change >= 0 ? 'up' : 'down';
    const formattedPrice =
      price >= 100
        ? price.toLocaleString('en-GB', { maximumFractionDigits: 1 })
        : price.toFixed(2);
    const pctStr = Math.abs(changePercent).toFixed(2);

    return {
      name: matched.name,
      symbol: matched.symbol,
      price,
      change,
      changePercent,
      currency: meta?.currency || '',
      spokenSummary: `${matched.name} is currently at ${formattedPrice}, ${dir} ${pctStr}% on the day.`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseIcsDate(rawVal: string): { date: Date; allDay: boolean } | null {
  const clean = rawVal.trim();
  // All-day YYYYMMDD
  const dateOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return {
      date: new Date(
        Number(dateOnly[1]),
        Number(dateOnly[2]) - 1,
        Number(dateOnly[3]),
        0,
        0,
        0
      ),
      allDay: true,
    };
  }
  // Date-time YYYYMMDDTHHMMSS(Z?)
  const dt = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!dt) return null;
  const [, y, mo, d, h, mi, s, z] = dt;
  const parsed = z
    ? new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)))
    : new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return { date: parsed, allDay: false };
}

/**
 * Parses RFC 5545 `.ics` calendar text and returns events occurring on `targetDate`.
 */
export function parseIcsEventsForDate(
  icsText: string,
  targetDate = new Date()
): CalendarEventItem[] {
  // Unfold RFC 5545 folded lines (CRLF + space/tab)
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
  const targetY = targetDate.getFullYear();
  const targetM = targetDate.getMonth();
  const targetD = targetDate.getDate();

  const matches: Array<{ sortMs: number; item: CalendarEventItem }> = [];

  for (const block of blocks) {
    const endIdx = block.indexOf('END:VEVENT');
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const lines = body.split(/\r?\n/);

    let summary = '';
    let dtStartRaw = '';
    let dtEndRaw = '';
    let location = '';

    for (const line of lines) {
      if (line.startsWith('SUMMARY')) {
        summary = line.slice(line.indexOf(':') + 1).replace(/\\,/g, ',').replace(/\\n/g, ' ').trim();
      } else if (line.startsWith('DTSTART')) {
        dtStartRaw = line.slice(line.indexOf(':') + 1).trim();
      } else if (line.startsWith('DTEND')) {
        dtEndRaw = line.slice(line.indexOf(':') + 1).trim();
      } else if (line.startsWith('LOCATION')) {
        location = line.slice(line.indexOf(':') + 1).replace(/\\,/g, ',').trim();
      }
    }

    if (!summary || !dtStartRaw) continue;
    const start = parseIcsDate(dtStartRaw);
    if (!start) continue;

    if (
      start.date.getFullYear() === targetY &&
      start.date.getMonth() === targetM &&
      start.date.getDate() === targetD
    ) {
      const end = dtEndRaw ? parseIcsDate(dtEndRaw) : null;
      const fmt = (d: Date) =>
        d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
      matches.push({
        sortMs: start.date.getTime(),
        item: {
          summary,
          startTime: start.allDay ? 'All day' : fmt(start.date),
          endTime: end && !end.allDay ? fmt(end.date) : undefined,
          location: location || undefined,
          allDay: start.allDay,
        },
      });
    }
  }

  return matches.sort((a, b) => a.sortMs - b.sortMs).map((m) => m.item);
}

/**
 * Fetches today's calendar events from a configured private `.ics` URL or local `.ics` file.
 */
export async function fetchTodaysCalendarEvents(
  icsSource: string,
  targetDate = new Date()
): Promise<CalendarEventItem[] | null> {
  const trimmed = icsSource.trim();
  if (!trimmed) return null;

  try {
    let raw = '';
    if (/^https:\/\//i.test(trimmed)) {
      const res = await fetch(trimmed, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      raw = await res.text();
    } else if (/\.ics$/i.test(trimmed) && fs.existsSync(trimmed)) {
      raw = await fs.promises.readFile(trimmed, 'utf-8');
    } else {
      return null;
    }
    return parseIcsEventsForDate(raw, targetDate);
  } catch {
    return null;
  }
}

export interface LiveToolQueryResult {
  transcript: string;
  spokenReply: string;
  actions: ToolActionInstruction[];
}

/**
 * Handles live hardware telemetry (GPU / Top RAM), real-time weather (Open-Meteo),
 * live market quotes (Yahoo Finance), and Calendar/Email queries directly in Electron main
 * so 100% local LM Studio runs get real-time data with zero cloud API keys.
 */
export async function tryHandleLiveToolQuery(
  rawText: string,
  config: AssistantConfig
): Promise<LiveToolQueryResult | null> {
  const transcript = rawText.trim();
  const q = transcript
    .toLowerCase()
    .replace(/[.?!]+$/g, '')
    .trim();
  if (!q) return null;

  // 1. Live RTX / GPU temperature, VRAM, utilisation & power draw (BL-06)
  if (
    /\b(4090|rtx|gpu|vram|graphics\s+card)\b/i.test(q) &&
    /\b(hot|temp|temperature|vram|memory|usage|load|power|draw|how|much|status|stats|used|using)\b/i.test(
      q
    ) &&
    !/\b(compare|comparison|chart|margin|revenue|stock|share|amd|intel|code|script|python)\b/i.test(
      q
    )
  ) {
    const snap = collectSystemTelemetry();
    const spokenReply = snap.gpu
      ? `Your ${snap.gpu.name} is at ${snap.gpu.tempC}°C with ${snap.gpu.memUsedGb} GB of ${snap.gpu.memTotalGb} GB VRAM used (${snap.gpu.utilPercent}% GPU load${
          typeof snap.gpu.powerW === 'number' ? `, ${snap.gpu.powerW} W` : ''
        }).`
      : `Live NVIDIA GPU metrics are unavailable right now; CPU is at ${snap.cpuUsagePercent}% and RAM is ${snap.memUsedGb} of ${snap.memTotalGb} GB.`;
    return {
      transcript,
      spokenReply,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'telemetry',
          title: 'Live PC Telemetry',
          payload: { kind: 'telemetry', focus: 'overview', refreshIntervalMs: 2000 },
        },
      ],
    };
  }

  // 2. Top RAM / Memory consuming Windows processes (BL-06)
  if (
    /\b(?:what|which)\s+(?:apps?|applications?|programs?|processes?)\s+(?:are\s+)?(?:using|taking|consuming)\s+(?:the\s+)?(?:most|top)\s+(?:ram|memory)\b/i.test(
      q
    ) ||
    /\btop\s+(?:ram|memory)\s+(?:apps?|processes?)\b/i.test(q)
  ) {
    const snap = collectSystemTelemetry();
    const top = (snap.topProcesses || []).slice(0, 3);
    const spokenReply =
      top.length > 0
        ? `Top memory users right now: ${top
            .map((p) =>
              p.memMb >= 1024
                ? `${p.name} (${(p.memMb / 1024).toFixed(1)} GB)`
                : `${p.name} (${p.memMb} MB)`
            )
            .join(', ')}. Overall RAM is at ${snap.memUsagePercent}%.`
        : `Overall RAM usage is ${snap.memUsedGb} of ${snap.memTotalGb} GB (${snap.memUsagePercent}%). Opening telemetry now.`;
    return {
      transcript,
      spokenReply,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'telemetry',
          title: 'Live PC Telemetry',
          payload: { kind: 'telemetry', focus: 'memory', refreshIntervalMs: 2000 },
        },
      ],
    };
  }

  // 3. Live Weather Readout via keyless Open-Meteo (BL-08)
  if (
    !/\bin\s+a\s+(?:new|another|second|separate)\s+window\b/i.test(q) &&
    !/\b(open|show\s+me|load)\s+(?:the\s+)?(?:met\s+office|weather\s+forecast|edinburgh\s+weather)\b/i.test(
      q
    ) &&
    /\b(?:what(?:'s|\s+is)\s+the\s+weather|how(?:'s|\s+is)\s+the\s+weather|weather\s+(?:in|for|like\s+in))\b/i.test(
      q
    )
  ) {
    const cityMatch = q.match(
      /\bweather\s+(?:like\s+)?(?:in|for)\s+([a-z\s'-]{2,32}?)(?:\s+(?:right\s+now|today|currently|now|at\s+the\s+moment))?$/i
    );
    const city = cityMatch?.[1]?.trim() || 'Edinburgh';
    const wx = await fetchLiveWeather(city);
    if (wx) {
      return {
        transcript,
        spokenReply: wx.spokenSummary,
        actions: [],
      };
    }
    return {
      transcript,
      spokenReply: `I could not reach the live weather feed, so I'm opening the forecast for ${city}.`,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'web',
          title: `${city} Weather`,
          payload: {
            kind: 'web',
            url: `https://duckduckgo.com/?q=${encodeURIComponent(`${city} weather forecast`)}`,
            description: `Weather forecast for ${city}`,
          },
        },
      ],
    };
  }

  // 4. Live Market Index / Stock Quote via Yahoo Finance (BL-08)
  if (
    /\b(?:what(?:'s|\s+is)\s+(?:the\s+)?|how(?:'s|\s+is)\s+(?:the\s+)?|price\s+of\s+)(?:ftse(?:\s*100|\s*250)?|s&p(?:\s*500)?|nasdaq|dow(?:\s+jones)?|bitcoin|btc|nvidia|nvda|apple|aapl|tesla|tsla|gold|gbp(?:\/|\s*to\s*)usd)\b/i.test(
      q
    ) ||
    /\b(?:ftse(?:\s*100|\s*250)?|s&p(?:\s*500)?|nasdaq|dow(?:\s+jones)?|bitcoin|btc|nvidia|apple|tesla)\b.*\b(?:trading\s+at|price|worth|at\s+right\s+now|doing\s+today)\b/i.test(
      q
    )
  ) {
    const quote = await fetchLiveMarketQuote(transcript);
    if (quote) {
      return {
        transcript,
        spokenReply: quote.spokenSummary,
        actions: [],
      };
    }
    return {
      transcript,
      spokenReply: 'Opening live global market data.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'web',
          title: 'Global Market Data',
          payload: {
            kind: 'web',
            url: 'https://www.google.com/finance/markets/indexes',
            description: 'Global Market Data',
          },
        },
      ],
    };
  }

  // 5. Calendar Agenda (ICS feed or web calendar fallback) (BL-17)
  if (
    /\b(?:what\s+(?:meetings?|events?|appointments?)|check\s+(?:my\s+)?calendar|my\s+calendar\s+today|my\s+schedule\s+today|what(?:'s|\s+is)\s+on\s+my\s+calendar)\b/i.test(
      q
    )
  ) {
    if (config.calendarIcsUrl?.trim()) {
      const events = await fetchTodaysCalendarEvents(config.calendarIcsUrl);
      if (events && events.length > 0) {
        const spokenList = events
          .slice(0, 3)
          .map((ev) => `${ev.startTime} ${ev.summary}`)
          .join('; ');
        return {
          transcript,
          spokenReply: `You have ${events.length} event${events.length === 1 ? '' : 's'} today: ${spokenList}.`,
          actions: [
            {
              action: 'spawn_window',
              windowType: 'notes',
              title: "Today's Calendar Agenda",
              payload: {
                kind: 'notes',
                summary: `${events.length} scheduled item${events.length === 1 ? '' : 's'} for today`,
                markdownBody: events
                  .map(
                    (ev) =>
                      `• ${ev.startTime}${ev.endTime ? `–${ev.endTime}` : ''}: ${ev.summary}${
                        ev.location ? ` (${ev.location})` : ''
                      }`
                  )
                  .join('\n'),
                items: events.map((ev, idx) => ({
                  id: `cal-${idx + 1}`,
                  text: `${ev.startTime} — ${ev.summary}`,
                  checked: false,
                  isTask: true,
                })),
              },
            },
          ],
        };
      }
      if (events && events.length === 0) {
        return {
          transcript,
          spokenReply: 'Your calendar is clear for today — no meetings scheduled.',
          actions: [],
        };
      }
    }

    const calUrl =
      config.mailProvider === 'outlook'
        ? 'https://outlook.live.com/calendar'
        : 'https://calendar.google.com';
    const calName =
      config.mailProvider === 'outlook' ? 'Outlook Calendar' : 'Google Calendar';
    return {
      transcript,
      spokenReply: `Opening ${calName} in your desktop browser. You can also paste a private ICS calendar link in Settings for spoken daily briefings.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: {
            command: 'open_url',
            target: calUrl,
            label: calName,
          },
        },
      ],
    };
  }

  // 6. Email Inbox (Gmail / Outlook Webmail -> signed-in desktop browser) (BL-17)
  if (
    /^(?:can\s+you\s+)?(?:please\s+)?(?:check|open|show(?:\s+me)?|read)\s+(?:my\s+)?(?:unread\s+)?(?:emails?|inbox|gmail|outlook|mail)(?:\s+please)?$/i.test(
      q
    )
  ) {
    const useOutlook =
      /\boutlook\b/i.test(q) ||
      (!/\bgmail\b/i.test(q) && config.mailProvider === 'outlook');
    const url = useOutlook
      ? 'https://outlook.live.com/mail'
      : 'https://mail.google.com';
    const title = useOutlook ? 'Outlook Mail' : 'Gmail Inbox';
    return {
      transcript,
      spokenReply: `Opening your ${title} in your desktop browser.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: {
            command: 'open_url',
            target: url,
            label: title,
          },
        },
      ],
    };
  }

  return null;
}
