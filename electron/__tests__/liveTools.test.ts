// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssistantConfig } from '../../src/types/assistant';
import {
  fetchLiveMarketQuote,
  fetchLiveWeather,
  parseIcsEventsForDate,
  tryHandleLiveToolQuery,
} from '../liveTools';

const BASE_CONFIG: AssistantConfig = {
  provider: 'lmstudio',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  lmStudioBaseUrl: 'http://localhost:1234/v1',
  lmStudioModel: 'mistral-small-3.1-24b-instruct-2503',
  voiceOutputEnabled: true,
  voiceProfile: 'scottish-local',
  handsFreeVad: true,
  confirmBeforeEnact: false,
  webSearchEnabled: false,
  wakeWordEnabled: true,
  alwaysListeningMode: false,
  speechRate: 1.25,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: false,
  calendarIcsUrl: '',
  mailProvider: 'gmail',
};

describe('electron/liveTools', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('fetches live weather via Open-Meteo and formats UK units (°C, mph)', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          results: [{ name: 'Edinburgh', country: 'United Kingdom', latitude: 55.95, longitude: -3.19 }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          current: {
            temperature_2m: 8.4,
            apparent_temperature: 5.9,
            weather_code: 2,
            wind_speed_10m: 14.2,
          },
          daily: {
            temperature_2m_max: [10.1],
            temperature_2m_min: [4.2],
          },
        }),
      });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await fetchLiveWeather('Edinburgh');
    expect(res).not.toBeNull();
    expect(res?.location).toBe('Edinburgh');
    expect(res?.tempC).toBe(8);
    expect(res?.windMph).toBe(14);
    expect(res?.spokenSummary).toContain('8°C');
    expect(res?.spokenSummary).toContain('Edinburgh');
  });

  it('fetches live market quotes via Yahoo Finance chart JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: 8245.5,
                  previousClose: 8190.0,
                  currency: 'GBP',
                },
              },
            ],
          },
        }),
      })
    );

    const quote = await fetchLiveMarketQuote('What is the FTSE 100 trading at right now?');
    expect(quote).not.toBeNull();
    expect(quote?.name).toBe('FTSE 100');
    expect(quote?.symbol).toBe('^FTSE');
    expect(quote?.spokenSummary).toContain('FTSE 100');
    expect(quote?.spokenSummary).toContain('up');
  });

  it('parses RFC 5545 .ics calendar events for the target date cleanly', () => {
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'SUMMARY:Architecture Stand-Up',
      'DTSTART:20261229T093000',
      'DTEND:20261229T100000',
      'LOCATION:Teams',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:Hearts Match Night',
      'DTSTART:20261229T194500',
      'DTEND:20261229T214500',
      'LOCATION:Tynecastle Park',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:Next Day Meeting',
      'DTSTART:20261230T110000',
      'DTEND:20261230T120000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const target = new Date(2026, 11, 29, 8, 0, 0);
    const events = parseIcsEventsForDate(sampleIcs, target);
    expect(events).toHaveLength(2);
    expect(events[0].summary).toBe('Architecture Stand-Up');
    expect(events[0].startTime).toBe('09:30');
    expect(events[1].summary).toBe('Hearts Match Night');
    expect(events[1].location).toBe('Tynecastle Park');
  });

  it('routes calendar and unread email requests to desktop browser based on Settings config', async () => {
    const cal = await tryHandleLiveToolQuery(
      'What meetings do I have on my calendar today?',
      BASE_CONFIG
    );
    expect(cal?.actions[0].systemCommand?.command).toBe('open_url');
    expect(cal?.actions[0].systemCommand?.target).toBe('https://calendar.google.com');

    const mail = await tryHandleLiveToolQuery('Check my unread emails.', {
      ...BASE_CONFIG,
      mailProvider: 'outlook',
    });
    expect(mail?.actions[0].systemCommand?.command).toBe('open_url');
    expect(mail?.actions[0].systemCommand?.target).toBe('https://outlook.live.com/mail');

    // Should NOT hijack drafting an email
    const draft = await tryHandleLiveToolQuery(
      'Draft a quick polite email to my team saying I will be 10 minutes late to stand-up.',
      BASE_CONFIG
    );
    expect(draft).toBeNull();
  });
});
