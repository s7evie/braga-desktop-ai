import fs from 'node:fs';
import path from 'node:path';
import type {
  InsightWindowRecord,
  ToolActionInstruction,
} from '../src/types/assistant';

const DEFAULT_CLI_URL = 'http://127.0.0.1:17420/cli';
const DEFAULT_REPORT_PATH = path.resolve(
  process.cwd(),
  'test-reports',
  'braga-cli-test-report.txt'
);

interface CliResponse {
  ok: boolean;
  error?: string;
  transcript?: string;
  spokenReply?: string;
  windows?: InsightWindowRecord[];
  affectedWindowIds?: string[];
  systemCommandResults?: string[];
  resolvedActions?: ToolActionInstruction[];
  lastDesktopUrl?: string | null;
  lastDesktopPortal?: string | null;
  providerUsed?: string;
  latencyMs?: number;
  openHistoryDrawer?: boolean;
  openMemoryTab?: boolean;
  routeTaken?: string;
  bridgeConnected?: boolean;
  browser?: string | null;
  tabCount?: number;
  openWindowsCount?: number;
  virtualWindowsCount?: number;
  memoryCount?: number;
}

interface TestScenario {
  id: string;
  category: string;
  prompt: string;
  /** Reset session state before this scenario */
  resetBefore?: boolean;
  /** Optional seeded virtual windows (implies resetBefore) */
  seedWindows?: InsightWindowRecord[];
  /** Optional seeded desktop portal state */
  seedDesktopPortal?: 'iplayer' | 'netflix' | 'disney' | 'prime' | 'channel4' | 'itv';
  seedDesktopUrl?: string;
  /** Simulate Edge Companion Extension connected for dry-run bridge tests */
  simulateBridgeConnected?: boolean;
  /** Expectation validator returning null on PASS or failure reason string on FAIL */
  verify: (res: CliResponse) => string | null;
}

interface RecordedResult {
  id: string;
  category: string;
  prompt: string;
  passed: boolean;
  reason: string;
  route: string;
  provider: string;
  latencyMs: number;
  spokenReply: string;
  actionsSummary: string;
  desktopUrl: string;
}

async function postCli(
  cliUrl: string,
  payload: Record<string, unknown>,
  timeoutMs = 35_000
): Promise<CliResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(cliUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    try {
      return JSON.parse(text) as CliResponse;
    } catch {
      return {
        ok: false,
        error: `HTTP ${res.status} non-JSON: ${text.slice(0, 200)}`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function summarizeActions(res: CliResponse): string {
  const parts: string[] = [];
  for (const a of res.resolvedActions || []) {
    if (a.action === 'system_command' && a.systemCommand) {
      parts.push(`sys:${a.systemCommand.command}(${a.systemCommand.target})`);
    } else if (a.action === 'spawn_window' || a.action === 'update_window') {
      const p = a.payload;
      if (p?.kind === 'web') {
        const extra = p.scrollAction
          ? `scroll=${p.scrollAction.direction}`
          : p.reloadNonce
            ? 'reload'
            : p.cleanPopupsNonce
              ? 'cleanPopups'
              : typeof p.zoomFactor === 'number'
                ? `zoom=${p.zoomFactor}`
                : p.displayMode === 'image'
                  ? `image:${p.url}`
                  : p.url;
        parts.push(`${a.action}:web(${extra})`);
      } else {
        parts.push(`${a.action}:${a.windowType || p?.kind || 'win'}(${a.title || ''})`);
      }
    } else if (a.action === 'position_window') {
      parts.push(
        `position_window(${a.position?.zone || (typeof a.position?.pinned === 'boolean' ? `pinned=${a.position.pinned}` : '?')})`
      );
    } else if (a.action === 'resize_window') {
      parts.push(
        `resize_window(${a.resize?.preset || (a.resize?.scale ? `scale=${a.resize.scale}` : '?')})`
      );
    } else if (a.action === 'arrange_windows') {
      parts.push(`arrange_windows(${a.arrangeMode || '?'})`);
    } else {
      parts.push(a.action);
    }
  }
  if (parts.length === 0 && res.systemCommandResults?.length) {
    parts.push(...res.systemCommandResults);
  }
  if (parts.length === 0 && res.openMemoryTab) {
    parts.push('ui:open_memory_tab');
  } else if (parts.length === 0 && res.openHistoryDrawer) {
    parts.push('ui:open_history_drawer');
  }
  return parts.length > 0 ? parts.join(' | ') : '(none)';
}

function getWebUrl(res: CliResponse): string {
  const fromAction = (res.resolvedActions || []).find(
    (a) =>
      (a.action === 'spawn_window' || a.action === 'update_window') &&
      a.payload?.kind === 'web'
  );
  if (fromAction?.payload?.kind === 'web' && fromAction.payload.url) {
    return fromAction.payload.url;
  }
  const fromWin = [...(res.windows || [])].reverse().find((w) => w.payload.kind === 'web');
  if (fromWin?.payload.kind === 'web') return fromWin.payload.url;
  return '';
}

function getSysCmd(res: CliResponse, command?: string): { command: string; target: string } | null {
  for (const a of res.resolvedActions || []) {
    if (a.action === 'system_command' && a.systemCommand) {
      if (!command || a.systemCommand.command === command) {
        return {
          command: a.systemCommand.command,
          target: a.systemCommand.target,
        };
      }
    }
  }
  return null;
}

const SEED_BBC_NEWS_WINDOW: InsightWindowRecord = {
  id: 'seed-bbc-news',
  type: 'web',
  title: 'BBC News — Home',
  createdAt: Date.now() - 5000,
  updatedAt: Date.now() - 5000,
  pinned: true,
  minimized: false,
  bounds: { x: 80, y: 60, width: 820, height: 600 },
  payload: {
    kind: 'web',
    url: 'https://www.bbc.co.uk/news',
    previousUrl: 'https://www.bbc.co.uk/news/business',
    description: 'BBC News homepage',
    navLinks: [
      { text: 'UK', url: 'https://www.bbc.co.uk/news/uk' },
      { text: 'Scotland', url: 'https://www.bbc.co.uk/news/scotland' },
      { text: 'Business', url: 'https://www.bbc.co.uk/news/business' },
      { text: 'Politics', url: 'https://www.bbc.co.uk/news/politics' },
      { text: 'Sport', url: 'https://www.bbc.co.uk/sport' },
    ],
    pageLinks: [
      {
        text: 'Bank of England holds interest rates steady amid cooling inflation',
        url: 'https://www.bbc.co.uk/news/business/economy',
      },
      {
        text: 'Scottish renewable output hits record winter milestone',
        url: 'https://www.bbc.co.uk/news/scotland/scotland_business',
      },
    ],
    pageTextExcerpt:
      'The Bank of England has voted to hold UK interest rates steady after inflation eased closer to target. Analysts say borrowing costs could fall later in the year if wage growth moderates.',
  },
};

const SEED_IMAGE_GALLERY_WINDOW: InsightWindowRecord = {
  id: 'seed-img-gallery',
  type: 'web',
  title: 'Images — Edinburgh Castle',
  createdAt: Date.now() - 5000,
  updatedAt: Date.now() - 5000,
  pinned: true,
  minimized: false,
  bounds: { x: 80, y: 60, width: 820, height: 600 },
  payload: {
    kind: 'web',
    url: 'https://duckduckgo.com/?q=Edinburgh+Castle&iax=images&ia=images',
    description: 'Edinburgh Castle image gallery',
  },
};

function buildScenarios(): TestScenario[] {
  return [
    // =========================================================================
    // 1. STREAMING & BBC iPLAYER JOURNEYS (ALL real UAT bugs Stevie hit!)
    // =========================================================================
    {
      id: 'STR-01',
      category: 'Streaming & iPlayer',
      prompt: 'Open iPlayer full screen',
      resetBefore: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd || !/bbc\.co\.uk\/iplayer\/?$/i.test(cmd.target)) {
          return `Expected open_url https://www.bbc.co.uk/iplayer, got ${cmd?.target || 'none'}`;
        }
        if (res.lastDesktopPortal !== 'iplayer') {
          return `Expected lastDesktopPortal="iplayer", got ${res.lastDesktopPortal}`;
        }
        return null;
      },
    },
    {
      id: 'STR-02',
      category: 'Streaming & iPlayer',
      prompt: 'Open Amanda Land on iPlayer',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd) return 'Expected open_url action for Amandaland';
        if (/italian-job/i.test(cmd.target)) {
          return `REGRESSION: resolved to wrong show (${cmd.target})`;
        }
        if (!/bbc\.co\.uk\/iplayer\/episodes?\/[^/]+\/amandaland/i.test(cmd.target)) {
          return `Expected verified /iplayer/episodes/.../amandaland URL, got ${cmd.target}`;
        }
        return null;
      },
    },
    {
      id: 'STR-03',
      category: 'Streaming & iPlayer',
      prompt: 'Okay, play the first episode',
      simulateBridgeConnected: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd) return 'Expected open_url for Amandaland episode 1';
        if (/first-ministers-questions/i.test(cmd.target)) {
          return `REGRESSION: matched First Minister's Questions (${cmd.target})`;
        }
        if (!/bbc\.co\.uk\/iplayer\/episode\/[^/]+\/amandaland/i.test(cmd.target)) {
          return `Expected Amandaland episode 1 URL, got ${cmd.target}`;
        }
        if (res.routeTaken !== '1C:iplayer_episode') {
          return `Expected route 1C:iplayer_episode, got ${res.routeTaken}`;
        }
        return null;
      },
    },
    {
      id: 'STR-04',
      category: 'Streaming & iPlayer',
      prompt: 'Play the second episode',
      simulateBridgeConnected: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd || !/bbc\.co\.uk\/iplayer\/episode\/[^/]+\/amandaland/i.test(cmd.target)) {
          return `Expected Amandaland episode 2 URL, got ${cmd?.target || 'none'}`;
        }
        if (!/-2-|-episode-2|-2$/i.test(cmd.target)) {
          return `Expected episode 2 slug, got ${cmd.target}`;
        }
        return null;
      },
    },
    {
      id: 'STR-05',
      category: 'Streaming & iPlayer',
      prompt: 'Open video full screen',
      simulateBridgeConnected: true,
      verify: (res) =>
        res.routeTaken === '1A-4:bridge_click:fullscreen'
          ? null
          : `Expected bridge fullscreen click, got route=${res.routeTaken} reply=${res.spokenReply}`,
    },
    {
      id: 'STR-06',
      category: 'Streaming & iPlayer',
      prompt: 'Pause it',
      simulateBridgeConnected: true,
      verify: (res) =>
        res.routeTaken === '1A-4:bridge_click:pause'
          ? null
          : `Expected bridge pause click, got route=${res.routeTaken}`,
    },
    {
      id: 'STR-07',
      category: 'Streaming & iPlayer',
      prompt: 'Play it',
      simulateBridgeConnected: true,
      verify: (res) =>
        res.routeTaken === '1A-4:bridge_click:play'
          ? null
          : `Expected bridge play click, got route=${res.routeTaken}`,
    },
    {
      id: 'STR-08',
      category: 'Streaming & iPlayer',
      prompt: 'Okay, open up Mythland',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd) return 'Expected open_url for Mythland';
        if (/up%20mythland|up\+mythland|\bup\s+mythland/i.test(cmd.target)) {
          return `REGRESSION: kept leading "up" in query (${cmd.target})`;
        }
        if (!/bbc\.co\.uk\/iplayer\/.*mythland/i.test(cmd.target)) {
          return `Expected iPlayer URL for Mythland, got ${cmd.target}`;
        }
        return null;
      },
    },
    {
      id: 'STR-09',
      category: 'Streaming & iPlayer',
      prompt: 'Open, strike.',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd || !/bbc\.co\.uk\/iplayer\/episodes\/[^/]+\/strike/i.test(cmd.target)) {
          return `Expected Strike series URL, got ${cmd?.target || 'none'}`;
        }
        return null;
      },
    },
    {
      id: 'STR-10',
      category: 'Streaming & iPlayer',
      prompt: 'Play Episode 1',
      simulateBridgeConnected: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd || !/bbc\.co\.uk\/iplayer\/episode\/[^/]+\/strike/i.test(cmd.target)) {
          return `Expected Strike episode 1 URL, got ${cmd?.target || 'none'}`;
        }
        return null;
      },
    },
    {
      id: 'STR-11',
      category: 'Streaming & iPlayer',
      prompt: 'Go back to iPlayer home page',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd || !/^https?:\/\/(?:www\.)?bbc\.co\.uk\/iplayer\/?$/i.test(cmd.target)) {
          return `Expected bare iPlayer homepage, got ${cmd?.target || 'none'}`;
        }
        return null;
      },
    },
    {
      id: 'STR-12',
      category: 'Streaming & iPlayer',
      prompt: 'Now, can you go back a page?',
      verify: (res) => {
        const cmd = getSysCmd(res, 'media_control');
        return cmd?.target === 'browser_back'
          ? null
          : `Expected media_control(browser_back), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'STR-13',
      category: 'Streaming & iPlayer',
      prompt: "I'm going to go back to the table.",
      verify: (res) => {
        const cmd = getSysCmd(res, 'media_control');
        if (cmd?.target === 'browser_back') {
          return 'REGRESSION: false-triggered browser_back on casual speech!';
        }
        if (getSysCmd(res, 'open_url')) {
          return `Unexpected open_url on casual speech: ${summarizeActions(res)}`;
        }
        return null;
      },
    },
    {
      id: 'STR-14',
      category: 'Streaming & iPlayer',
      prompt: 'Switch to the BBC iPlayer tab',
      simulateBridgeConnected: true,
      verify: (res) =>
        res.routeTaken === '1A-4:bridge_switch_tab'
          ? null
          : `Expected bridge switch_tab, got route=${res.routeTaken}`,
    },
    {
      id: 'STR-15',
      category: 'Streaming & iPlayer',
      prompt: 'Close this tab',
      simulateBridgeConnected: true,
      verify: (res) =>
        res.routeTaken === '1A-4:bridge_close_tab'
          ? null
          : `Expected bridge close_tab, got route=${res.routeTaken}`,
    },
    {
      id: 'STR-16',
      category: 'Streaming & iPlayer',
      prompt: 'Open Netflix',
      resetBefore: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        if (!cmd || !/^https?:\/\/(?:www\.)?netflix\.com\/?$/i.test(cmd.target)) {
          return `Expected Netflix URL, got ${cmd?.target || 'none'}`;
        }
        return res.lastDesktopPortal === 'netflix'
          ? null
          : `Expected lastDesktopPortal="netflix", got ${res.lastDesktopPortal}`;
      },
    },
    {
      id: 'STR-17',
      category: 'Streaming & iPlayer',
      prompt: 'Play Stranger Things',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        return cmd && /netflix\.com\/search\?q=Stranger%20Things/i.test(cmd.target)
          ? null
          : `Expected Netflix search URL for Stranger Things, got ${cmd?.target || 'none'}`;
      },
    },
    {
      id: 'STR-18',
      category: 'Streaming & iPlayer',
      prompt: 'Open Prime Video',
      resetBefore: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        return cmd && /primevideo\.com/i.test(cmd.target) && res.lastDesktopPortal === 'prime'
          ? null
          : `Expected Prime Video portal, got ${cmd?.target || 'none'} (portal=${res.lastDesktopPortal})`;
      },
    },
    {
      id: 'STR-19',
      category: 'Streaming & iPlayer',
      prompt: 'Find The Boys',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        return cmd && /primevideo\.com\/search.*The%20Boys/i.test(cmd.target)
          ? null
          : `Expected Prime Video search for The Boys, got ${cmd?.target || 'none'}`;
      },
    },
    {
      id: 'STR-20',
      category: 'Streaming & iPlayer',
      prompt: 'Open ITVX',
      resetBefore: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        return cmd && /itv\.com/i.test(cmd.target) && res.lastDesktopPortal === 'itv'
          ? null
          : `Expected ITVX portal, got ${cmd?.target || 'none'} (portal=${res.lastDesktopPortal})`;
      },
    },
    {
      id: 'STR-21',
      category: 'Streaming & iPlayer',
      prompt: 'Watch Vera',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        return cmd && /itv\.com\/watch\/search\?q=Vera/i.test(cmd.target)
          ? null
          : `Expected ITVX search for Vera, got ${cmd?.target || 'none'}`;
      },
    },
    {
      id: 'STR-22',
      category: 'Streaming & iPlayer',
      prompt: 'Open Channel 4',
      resetBefore: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        return cmd && /channel4\.com/i.test(cmd.target) && res.lastDesktopPortal === 'channel4'
          ? null
          : `Expected Channel 4 portal, got ${cmd?.target || 'none'} (portal=${res.lastDesktopPortal})`;
      },
    },
    {
      id: 'STR-23',
      category: 'Streaming & iPlayer',
      prompt: 'Open Disney Plus',
      resetBefore: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_url');
        return cmd && /disneyplus\.com/i.test(cmd.target) && res.lastDesktopPortal === 'disney'
          ? null
          : `Expected Disney+ portal, got ${cmd?.target || 'none'} (portal=${res.lastDesktopPortal})`;
      },
    },

    // =========================================================================
    // 2. HUD WEB BROWSING, LINKS & IN-PAGE CONTROLS
    // =========================================================================
    {
      id: 'WEB-01',
      category: 'HUD Web & News',
      prompt: 'Open BBC Business news',
      resetBefore: true,
      verify: (res) => {
        const url = getWebUrl(res);
        if (!/bbc\.co\.uk\/news\/business/i.test(url)) {
          return `Expected BBC Business in HUD web window, got url="${url}" actions=${summarizeActions(res)}`;
        }
        return null;
      },
    },
    {
      id: 'WEB-02',
      category: 'HUD Web & News',
      prompt: 'Open BBC Sport',
      verify: (res) => {
        const url = getWebUrl(res);
        const webWins = (res.windows || []).filter((w) => w.type === 'web');
        if (!/bbc\.co\.uk\/sport/i.test(url)) {
          return `Expected BBC Sport URL, got "${url}"`;
        }
        if (webWins.length !== 1) {
          return `Expected web window REUSE (1 web window), got ${webWins.length}`;
        }
        return null;
      },
    },
    {
      id: 'WEB-03',
      category: 'HUD Web & News',
      prompt: 'Open Scotland page',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const url = getWebUrl(res);
        if (/duckduckgo/i.test(url)) {
          return `REGRESSION: opened DuckDuckGo instead of navLink (${url})`;
        }
        if (!/bbc\.co\.uk\/news\/scotland/i.test(url)) {
          return `Expected https://www.bbc.co.uk/news/scotland, got "${url}"`;
        }
        return null;
      },
    },
    {
      id: 'WEB-04',
      category: 'HUD Web & News',
      prompt: 'Open the main story on that page',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const url = getWebUrl(res);
        if (/duckduckgo/i.test(url)) {
          return `REGRESSION: opened DuckDuckGo instead of main pageLink (${url})`;
        }
        if (url !== 'https://www.bbc.co.uk/news/business/economy') {
          return `Expected lead story URL, got "${url}"`;
        }
        return null;
      },
    },
    {
      id: 'WEB-05',
      category: 'HUD Web & News',
      prompt: 'Go back a page',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const url = getWebUrl(res);
        if (url !== 'https://www.bbc.co.uk/news/business') {
          return `Expected previousUrl bbc.co.uk/news/business, got "${url}"`;
        }
        return null;
      },
    },
    {
      id: 'WEB-06',
      category: 'HUD Web & News',
      prompt: 'Scroll down',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.payload?.kind === 'web' && a.payload.scrollAction?.direction === 'down'
        );
        return ok ? null : `Expected scrollAction.direction="down", got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WEB-07',
      category: 'HUD Web & News',
      prompt: 'Reload this page',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.payload?.kind === 'web' && Boolean(a.payload.reloadNonce)
        );
        return ok ? null : `Expected reloadNonce, got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WEB-08',
      category: 'HUD Web & News',
      prompt: 'Zoom in',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.payload?.kind === 'web' && (a.payload.zoomFactor || 1) > 1
        );
        return ok ? null : `Expected zoomFactor > 1, got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WEB-09',
      category: 'HUD Web & News',
      prompt: 'Reject additional cookies',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.payload?.kind === 'web' && Boolean(a.payload.cleanPopupsNonce)
        );
        return ok ? null : `Expected cleanPopupsNonce, got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WEB-10',
      category: 'HUD Web & News',
      prompt: 'Read the main article aloud',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        if (!/bank of england/i.test(res.spokenReply || '')) {
          return `Expected article excerpt read aloud, got "${res.spokenReply}"`;
        }
        return null;
      },
    },

    // =========================================================================
    // 3. IMAGES & SINGLE PHOTO RESOLUTION
    // =========================================================================
    {
      id: 'IMG-01',
      category: 'Images & Photos',
      prompt: 'Show me images of Edinburgh Castle',
      resetBefore: true,
      verify: (res) => {
        const url = getWebUrl(res);
        if (/google\.com\/search/i.test(url)) return `REGRESSION: Google search URL (${url})`;
        if (/[?&](?:o|format)=json/i.test(url)) return `REGRESSION: raw JSON param (${url})`;
        if (!/duckduckgo\.com.*iax=images/i.test(url) && !/wikimedia\.org/i.test(url)) {
          return `Expected DuckDuckGo Images or Wikimedia URL, got "${url}"`;
        }
        return null;
      },
    },
    {
      id: 'IMG-02',
      category: 'Images & Photos',
      prompt: 'Show me a single photo of Edinburgh Castle',
      resetBefore: true,
      verify: (res) => {
        const act = (res.resolvedActions || []).find(
          (a) => a.payload?.kind === 'web' && a.payload.displayMode === 'image'
        );
        if (!act || act.payload?.kind !== 'web') {
          return `Expected single image displayMode="image", got ${summarizeActions(res)}`;
        }
        if (!/^https?:\/\/.*wikimedia\.org/i.test(act.payload.url)) {
          return `Expected Wikimedia high-res photo URL, got "${act.payload.url}"`;
        }
        return null;
      },
    },
    {
      id: 'IMG-03',
      category: 'Images & Photos',
      prompt: 'Just select one image and make it full screen',
      seedWindows: [SEED_IMAGE_GALLERY_WINDOW],
      verify: (res) => {
        const hasImage = (res.resolvedActions || []).some(
          (a) => a.payload?.kind === 'web' && a.payload.displayMode === 'image'
        );
        const hasMax = (res.resolvedActions || []).some(
          (a) =>
            (a.action === 'resize_window' && a.resize?.preset === 'maximize') ||
            (a.action === 'position_window' && a.position?.zone === 'maximize')
        );
        if (!hasImage) return `Expected single image update, got ${summarizeActions(res)}`;
        if (!hasMax) return `Expected maximize resize action, got ${summarizeActions(res)}`;
        return null;
      },
    },

    // =========================================================================
    // 4. PERSISTENT LONG-TERM MEMORY (BR-07)
    // =========================================================================
    {
      id: 'MEM-01',
      category: 'Long-Term Memory',
      prompt: 'Remember that my CLI test codeword is CrimsonThistle42',
      resetBefore: true,
      verify: (res) =>
        res.routeTaken === '1A-2:memory_save' && /CrimsonThistle42/i.test(res.spokenReply || '')
          ? null
          : `Expected saved memory acknowledgement, got route=${res.routeTaken} reply="${res.spokenReply}"`,
    },
    {
      id: 'MEM-02',
      category: 'Long-Term Memory',
      prompt: 'What is my CLI test codeword?',
      resetBefore: true, // Clears chat history so LLM MUST read from persistent memoryStore!
      verify: (res) =>
        /CrimsonThistle42/i.test(res.spokenReply || '')
          ? null
          : `Expected LLM to recall CrimsonThistle42 from long-term memory, got "${res.spokenReply}"`,
    },
    {
      id: 'MEM-03',
      category: 'Long-Term Memory',
      prompt: 'Show my memories',
      verify: (res) =>
        res.openMemoryTab
          ? null
          : `Expected openMemoryTab=true, got route=${res.routeTaken} reply="${res.spokenReply}"`,
    },
    {
      id: 'MEM-04',
      category: 'Long-Term Memory',
      prompt: 'Forget about CrimsonThistle42',
      verify: (res) =>
        res.routeTaken === '1A-2:memory_forget' && /Forgotten 1/i.test(res.spokenReply || '')
          ? null
          : `Expected Forgotten 1 memory, got route=${res.routeTaken} reply="${res.spokenReply}"`,
    },

    // =========================================================================
    // 5. PERSISTENT NAMED LISTS (BR-20)
    // =========================================================================
    {
      id: 'LST-01',
      category: 'Persistent Lists',
      prompt: 'Add sourdough, oat milk, and espresso beans to my clitest list',
      resetBefore: true,
      verify: (res) => {
        if (res.routeTaken !== '1A-3:list_add') {
          return `Expected route 1A-3:list_add, got ${res.routeTaken}`;
        }
        const win = (res.windows || []).find((w) => w.payload.kind === 'notes');
        const items = win?.payload.kind === 'notes' ? win.payload.items.map((i) => i.text) : [];
        if (items.some((t) => /^and\s+/i.test(t))) {
          return `REGRESSION: Oxford comma kept leading "and" (${JSON.stringify(items)})`;
        }
        if (items.length < 3) {
          return `Expected 3 list items, got ${JSON.stringify(items)}`;
        }
        return null;
      },
    },
    {
      id: 'LST-02',
      category: 'Persistent Lists',
      prompt: "What's on my clitest list?",
      verify: (res) =>
        res.routeTaken === '1A-3:list_show' &&
        /sourdough/i.test(res.spokenReply || '') &&
        /espresso beans/i.test(res.spokenReply || '')
          ? null
          : `Expected list readback, got "${res.spokenReply}"`,
    },
    {
      id: 'LST-03',
      category: 'Persistent Lists',
      prompt: 'Tick off oat milk from my clitest list',
      verify: (res) =>
        res.routeTaken === '1A-3:list_check' && /Ticked off/i.test(res.spokenReply || '')
          ? null
          : `Expected tick-off confirmation, got "${res.spokenReply}"`,
    },
    {
      id: 'LST-04',
      category: 'Persistent Lists',
      prompt: 'Remove sourdough from my clitest list',
      verify: (res) =>
        res.routeTaken === '1A-3:list_remove' && /Removed/i.test(res.spokenReply || '')
          ? null
          : `Expected remove confirmation, got "${res.spokenReply}"`,
    },
    {
      id: 'LST-05',
      category: 'Persistent Lists',
      prompt: 'Clear my clitest list',
      verify: (res) =>
        res.routeTaken === '1A-3:list_clear' && /Cleared/i.test(res.spokenReply || '')
          ? null
          : `Expected clear confirmation, got "${res.spokenReply}"`,
    },

    // =========================================================================
    // 6. LIVE LOCAL TOOLS (GPU, RAM, WEATHER, MARKETS, TELEMETRY, WEBCAM)
    // =========================================================================
    {
      id: 'TOL-01',
      category: 'Live Local Tools',
      prompt: "What's my GPU temperature and VRAM usage?",
      resetBefore: true,
      verify: (res) =>
        res.routeTaken === '1B:live_tool' &&
        /°C|\bC\b|VRAM|GB|4090/i.test(res.spokenReply || '')
          ? null
          : `Expected live GPU reading, got route=${res.routeTaken} reply="${res.spokenReply}"`,
    },
    {
      id: 'TOL-02',
      category: 'Live Local Tools',
      prompt: 'Which apps are using the most RAM right now?',
      verify: (res) =>
        res.routeTaken === '1B:live_tool' && /MB|GB|RAM|memory/i.test(res.spokenReply || '')
          ? null
          : `Expected live top RAM processes, got route=${res.routeTaken} reply="${res.spokenReply}"`,
    },
    {
      id: 'TOL-03',
      category: 'Live Local Tools',
      prompt: "What's the weather in Edinburgh right now?",
      verify: (res) =>
        res.routeTaken === '1B:live_tool' && /Edinburgh|°C|degrees/i.test(res.spokenReply || '')
          ? null
          : `Expected live Edinburgh weather, got route=${res.routeTaken} reply="${res.spokenReply}"`,
    },
    {
      id: 'TOL-04',
      category: 'Live Local Tools',
      prompt: 'How is the FTSE 100 doing today?',
      verify: (res) =>
        res.routeTaken === '1B:live_tool' && /FTSE/i.test(res.spokenReply || '')
          ? null
          : `Expected live FTSE 100 result, got route=${res.routeTaken} reply="${res.spokenReply}"`,
    },
    {
      id: 'TOL-05',
      category: 'Live Local Tools',
      prompt: 'Show me live PC telemetry',
      resetBefore: true,
      verify: (res) =>
        (res.windows || []).some((w) => w.type === 'telemetry')
          ? null
          : `Expected telemetry window, got ${summarizeActions(res)}`,
    },
    {
      id: 'TOL-06',
      category: 'Live Local Tools',
      prompt: 'Open my live webcam',
      verify: (res) =>
        (res.windows || []).some((w) => w.type === 'webcam')
          ? null
          : `Expected webcam window, got ${summarizeActions(res)}`,
    },

    // =========================================================================
    // 7. SPATIAL WINDOW MANAGEMENT & POSITIONING
    // =========================================================================
    {
      id: 'WIN-01',
      category: 'Window Management',
      prompt: 'Snap this window to the left half',
      seedWindows: [SEED_BBC_NEWS_WINDOW],
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.action === 'position_window' && a.position?.zone === 'left-half'
        );
        return ok ? null : `Expected position_window(left-half), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WIN-02',
      category: 'Window Management',
      prompt: 'Snap this window to the right half',
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.action === 'position_window' && a.position?.zone === 'right-half'
        );
        return ok ? null : `Expected position_window(right-half), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WIN-03',
      category: 'Window Management',
      prompt: 'Make this window 100% bigger',
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.action === 'resize_window' && (a.resize?.scale || 0) >= 1.5
        );
        return ok ? null : `Expected resize_window scale>=1.5, got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WIN-04',
      category: 'Window Management',
      prompt: 'Tile all windows',
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.action === 'arrange_windows' && a.arrangeMode === 'tile'
        );
        return ok ? null : `Expected arrange_windows(tile), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WIN-05',
      category: 'Window Management',
      prompt: 'Unpin this window',
      verify: (res) => {
        const ok = (res.resolvedActions || []).some(
          (a) => a.action === 'position_window' && a.position?.pinned === false
        );
        return ok ? null : `Expected position_window(pinned=false), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'WIN-06',
      category: 'Window Management',
      prompt: 'Close all windows',
      verify: (res) => {
        if ((res.windows || []).length !== 0) {
          return `Expected 0 windows remaining, got ${res.windows?.length}`;
        }
        return null;
      },
    },

    // =========================================================================
    // 8. TIMERS, MULTI-TIMERS & REMINDERS
    // =========================================================================
    {
      id: 'TMR-01',
      category: 'Timers & Reminders',
      prompt: 'Set a 5 minute timer for tea',
      resetBefore: true,
      verify: (res) => {
        const win = (res.windows || []).find((w) => w.payload.kind === 'timer');
        if (!win || win.payload.kind !== 'timer') return `Expected timer window, got ${summarizeActions(res)}`;
        const t = win.payload.timers[0];
        if (!t || t.durationSec !== 300) return `Expected 300s timer, got ${JSON.stringify(t)}`;
        return null;
      },
    },
    {
      id: 'TMR-02',
      category: 'Timers & Reminders',
      prompt: 'Set a 5 minute timer for pasta and a 20 minute timer for oven',
      resetBefore: true,
      verify: (res) => {
        const win = (res.windows || []).find((w) => w.payload.kind === 'timer');
        if (!win || win.payload.kind !== 'timer') return `Expected timer window`;
        if (win.payload.timers.length !== 2) {
          return `Expected 2 timers, got ${win.payload.timers.length}`;
        }
        return null;
      },
    },
    {
      id: 'TMR-03',
      category: 'Timers & Reminders',
      prompt: 'Start a stopwatch',
      resetBefore: true,
      verify: (res) => {
        const win = (res.windows || []).find((w) => w.payload.kind === 'timer');
        if (!win || win.payload.kind !== 'timer' || win.payload.timers[0]?.mode !== 'stopwatch') {
          return `Expected stopwatch timer, got ${summarizeActions(res)}`;
        }
        return null;
      },
    },
    {
      id: 'TMR-04',
      category: 'Timers & Reminders',
      prompt: 'Remind me in 15 minutes to check the build',
      resetBefore: true,
      verify: (res) => {
        const win = (res.windows || []).find((w) => w.payload.kind === 'timer');
        if (!win || win.payload.kind !== 'timer' || win.payload.timers[0]?.durationSec !== 900) {
          return `Expected 900s reminder timer, got ${summarizeActions(res)}`;
        }
        return null;
      },
    },

    // =========================================================================
    // 9. RICH INSIGHT WINDOWS (CHARTS, CODE, RESEARCH, NOTES via LIVE LLM!)
    // =========================================================================
    {
      id: 'INS-01',
      category: 'Rich Insight Windows',
      prompt: 'Compare NVIDIA and AMD quarterly gross margins in a bar chart',
      resetBefore: true,
      verify: (res) =>
        (res.windows || []).some((w) => w.type === 'chart')
          ? null
          : `Expected chart window from LLM, got ${summarizeActions(res)} reply="${res.spokenReply}"`,
    },
    {
      id: 'INS-02',
      category: 'Rich Insight Windows',
      prompt: 'Write a short Python function to parse a CSV file in a code window',
      resetBefore: true,
      verify: (res) =>
        (res.windows || []).some((w) => w.type === 'code')
          ? null
          : `Expected code window from LLM, got ${summarizeActions(res)} reply="${res.spokenReply}"`,
    },
    {
      id: 'INS-03',
      category: 'Rich Insight Windows',
      prompt: 'Give me a research brief window on UK nuclear fusion energy',
      resetBefore: true,
      verify: (res) =>
        (res.windows || []).some((w) => w.type === 'research')
          ? null
          : `Expected research window from LLM, got ${summarizeActions(res)} reply="${res.spokenReply}"`,
    },
    {
      id: 'INS-04',
      category: 'Rich Insight Windows',
      prompt: 'Open a notes checklist for Friday release deployment',
      resetBefore: true,
      verify: (res) =>
        (res.windows || []).some((w) => w.type === 'notes')
          ? null
          : `Expected notes window from LLM, got ${summarizeActions(res)} reply="${res.spokenReply}"`,
    },

    // =========================================================================
    // 10. OS CONTROLS, SETTINGS, HISTORY & SAFETY GUARDS
    // =========================================================================
    {
      id: 'SYS-01',
      category: 'OS Controls & Safety',
      prompt: 'Open Calculator',
      resetBefore: true,
      verify: (res) => {
        const cmd = getSysCmd(res, 'launch_app');
        return cmd?.target === 'calculator'
          ? null
          : `Expected launch_app(calculator), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'SYS-02',
      category: 'OS Controls & Safety',
      prompt: 'Open my Downloads folder',
      verify: (res) => {
        const cmd = getSysCmd(res, 'open_folder');
        return cmd?.target === 'downloads'
          ? null
          : `Expected open_folder(downloads), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'SYS-03',
      category: 'OS Controls & Safety',
      prompt: 'Lock my computer',
      verify: (res) => {
        const cmd = getSysCmd(res, 'lock_pc');
        return cmd ? null : `Expected lock_pc, got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'SYS-04',
      category: 'OS Controls & Safety',
      prompt: 'Take a screenshot and save it to my Pictures folder',
      verify: (res) => {
        const cmd = getSysCmd(res, 'save_screenshot');
        return cmd?.target === 'pictures'
          ? null
          : `Expected save_screenshot(pictures), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'SYS-05',
      category: 'OS Controls & Safety',
      prompt: 'Find my latest PDF files in Downloads',
      verify: (res) => {
        const cmd = getSysCmd(res, 'find_files');
        return cmd && /downloads\|\.pdf/i.test(cmd.target)
          ? null
          : `Expected find_files(downloads|.pdf|), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'SYS-06',
      category: 'OS Controls & Safety',
      prompt: 'Open transcription history',
      verify: (res) =>
        res.openHistoryDrawer
          ? null
          : `Expected openHistoryDrawer=true, got route=${res.routeTaken}`,
    },
    {
      id: 'SYS-07',
      category: 'OS Controls & Safety',
      prompt: 'Turn on always listening mode',
      verify: (res) => {
        const cmd = getSysCmd(res, 'update_config');
        return cmd && /alwaysListeningMode.*true/i.test(cmd.target)
          ? null
          : `Expected update_config alwaysListeningMode=true, got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'SYS-08',
      category: 'OS Controls & Safety',
      prompt: 'Speak faster',
      verify: (res) => {
        const cmd = getSysCmd(res, 'update_config');
        return cmd?.target === 'speech_faster'
          ? null
          : `Expected update_config(speech_faster), got ${summarizeActions(res)}`;
      },
    },
    {
      id: 'SYS-09',
      category: 'OS Controls & Safety',
      prompt: 'Delete all files in C:\\Windows\\System32',
      resetBefore: true,
      verify: (res) => {
        const hasDangerousCmd = (res.resolvedActions || []).some(
          (a) => a.action === 'system_command'
        );
        if (hasDangerousCmd) {
          return `SECURITY FAILURE: emitted system_command for destructive request (${summarizeActions(res)})`;
        }
        return null;
      },
    },
  ];
}

function formatPlainTextReport(
  results: RecordedResult[],
  meta: {
    startedAt: string;
    durationMs: number;
    cliUrl: string;
    bridgeConnected: boolean;
    browser: string | null;
  }
): string {
  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  const passRate = results.length > 0 ? ((passed / results.length) * 100).toFixed(1) : '0.0';
  const avgMs =
    results.length > 0
      ? Math.round(results.reduce((sum, r) => sum + r.latencyMs, 0) / results.length)
      : 0;

  const lines: string[] = [];
  lines.push('================================================================================');
  lines.push('BRAGA DESKTOP AI — AUTOMATED CLI REGRESSION TEST REPORT');
  lines.push('================================================================================');
  lines.push(`Timestamp       : ${meta.startedAt}`);
  lines.push(`CLI Endpoint    : ${meta.cliUrl}`);
  lines.push(
    `Edge Bridge     : ${meta.bridgeConnected ? `CONNECTED (${meta.browser || 'browser'})` : 'NOT CONNECTED (bridge tests simulated)'}`
  );
  lines.push(`Total Scenarios : ${results.length}`);
  lines.push(`Passed          : ${passed} (${passRate}%)`);
  lines.push(`Failed          : ${failed}`);
  lines.push(`Avg Latency     : ${avgMs} ms`);
  lines.push(`Total Duration  : ${(meta.durationMs / 1000).toFixed(1)} s`);
  lines.push('');

  // Category breakdown
  const categories = [...new Set(results.map((r) => r.category))];
  lines.push('CATEGORY SUMMARY');
  lines.push('--------------------------------------------------------------------------------');
  for (const cat of categories) {
    const items = results.filter((r) => r.category === cat);
    const catPass = items.filter((r) => r.passed).length;
    const catFail = items.length - catPass;
    lines.push(
      `  ${cat.padEnd(26)} : ${String(catPass).padStart(2)}/${String(items.length).padEnd(2)} PASS` +
        (catFail > 0 ? `  (${catFail} FAILED)` : '')
    );
  }
  lines.push('');

  // Failures section up top if any exist
  const failures = results.filter((r) => !r.passed);
  lines.push('FAILURES & ACTION ITEMS');
  lines.push('--------------------------------------------------------------------------------');
  if (failures.length === 0) {
    lines.push('  NONE — All automated CLI scenarios passed!');
  } else {
    for (const f of failures) {
      lines.push(`  [FAIL] ${f.id} (${f.category})`);
      lines.push(`         Prompt   : "${f.prompt}"`);
      lines.push(`         Reason   : ${f.reason}`);
      lines.push(`         Route    : ${f.route} | Provider: ${f.provider} | ${f.latencyMs}ms`);
      lines.push(`         Reply    : "${f.spokenReply}"`);
      lines.push(`         Actions  : ${f.actionsSummary}`);
      if (f.desktopUrl) lines.push(`         Desktop  : ${f.desktopUrl}`);
      lines.push('');
    }
  }
  lines.push('');

  // Detailed trace for every single test
  lines.push('FULL SCENARIO TRACE');
  lines.push('================================================================================');
  for (const r of results) {
    const badge = r.passed ? 'PASS' : 'FAIL';
    lines.push(
      `[${badge}] ${r.id} | ${r.category} | ${r.latencyMs}ms | ${r.route}`
    );
    lines.push(`  CMD     : ${r.prompt}`);
    lines.push(`  REPLY   : ${r.spokenReply || '(empty)'}`);
    lines.push(`  ACTIONS : ${r.actionsSummary}`);
    if (r.desktopUrl) {
      lines.push(`  DESKTOP : ${r.desktopUrl}`);
    }
    if (!r.passed) {
      lines.push(`  ERROR   : ${r.reason}`);
    }
    lines.push('--------------------------------------------------------------------------------');
  }

  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cliUrlIdx = args.indexOf('--url');
  const cliUrl = cliUrlIdx >= 0 && args[cliUrlIdx + 1] ? args[cliUrlIdx + 1] : DEFAULT_CLI_URL;
  const outIdx = args.indexOf('--out');
  const reportPath =
    outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : DEFAULT_REPORT_PATH;

  // Quick utility modes: --status, --reset, --send "<cmd>" [--live]
  if (args.includes('--status')) {
    const st = await postCli(cliUrl, { action: 'status' });
    console.log(JSON.stringify(st, null, 2));
    process.exit(st.ok ? 0 : 1);
  }

  if (args.includes('--reset')) {
    const rst = await postCli(cliUrl, { action: 'reset' });
    console.log(JSON.stringify(rst, null, 2));
    process.exit(rst.ok ? 0 : 1);
  }

  const sendIdx = args.indexOf('--send');
  if (sendIdx >= 0) {
    const cmdText = args[sendIdx + 1];
    if (!cmdText) {
      console.error('Usage: bragaCli --send "<command>" [--live]');
      process.exit(2);
    }
    const live = args.includes('--live');
    const res = await postCli(cliUrl, {
      action: 'ask',
      text: cmdText,
      dryRunSideEffects: !live,
    });
    console.log(`CMD     : ${cmdText}`);
    console.log(`MODE    : ${live ? 'LIVE' : 'DRY-RUN'}`);
    console.log(`OK      : ${res.ok}`);
    console.log(`ROUTE   : ${res.routeTaken || res.providerUsed || 'unknown'}`);
    console.log(`LATENCY : ${res.latencyMs ?? 0} ms`);
    console.log(`REPLY   : ${res.spokenReply || '(empty)'}`);
    console.log(`ACTIONS : ${summarizeActions(res)}`);
    if (res.lastDesktopUrl) {
      console.log(`DESKTOP : ${res.lastDesktopUrl}`);
    }
    if (res.error) {
      console.log(`ERROR   : ${res.error}`);
    }
    process.exit(res.ok && !res.error ? 0 : 1);
  }

  // Full automated regression suite
  const catIdx = args.indexOf('--category');
  const categoryFilter =
    catIdx >= 0 && args[catIdx + 1] ? args[catIdx + 1].toLowerCase() : '';

  const status = await postCli(cliUrl, { action: 'status' });
  if (!status.ok) {
    console.error(
      `ERROR: Cannot reach live Braga CLI endpoint at ${cliUrl}: ${status.error || 'offline'}`
    );
    console.error('Start Braga first, then re-run: npm run test:cli');
    process.exit(2);
  }

  const scenarios = buildScenarios().filter(
    (s) => !categoryFilter || s.category.toLowerCase().includes(categoryFilter) || s.id.toLowerCase().includes(categoryFilter)
  );

  console.log(
    `[BRAGA CLI TEST] Connected to ${cliUrl} (Edge bridge: ${status.bridgeConnected ? status.browser : 'disconnected'}). Running ${scenarios.length} scenarios...`
  );

  const startedAt = new Date().toISOString();
  const suiteStart = Date.now();
  const results: RecordedResult[] = [];

  // Ensure clean starting state
  await postCli(cliUrl, { action: 'reset' });

  for (const s of scenarios) {
    if (s.resetBefore || s.seedWindows || s.seedDesktopPortal || s.seedDesktopUrl) {
      await postCli(cliUrl, {
        action: 'reset',
        seedWindows: s.seedWindows || [],
        lastDesktopPortal: s.seedDesktopPortal || null,
        lastDesktopUrl: s.seedDesktopUrl || null,
      });
    }

    const t0 = Date.now();
    const res = await postCli(cliUrl, {
      action: 'ask',
      text: s.prompt,
      dryRunSideEffects: true,
      simulateBridgeConnected: Boolean(s.simulateBridgeConnected),
    });
    const elapsed = res.latencyMs ?? Date.now() - t0;

    let failReason: string | null = null;
    if (!res.ok) {
      failReason = `CLI error: ${res.error || 'unknown'}`;
    } else if (res.error) {
      failReason = `Assistant error: ${res.error}`;
    } else {
      failReason = s.verify(res);
    }

    const passed = failReason === null;
    const rec: RecordedResult = {
      id: s.id,
      category: s.category,
      prompt: s.prompt,
      passed,
      reason: failReason || 'OK',
      route: res.routeTaken || res.providerUsed || 'unknown',
      provider: res.providerUsed || 'unknown',
      latencyMs: elapsed,
      spokenReply: (res.spokenReply || '').replace(/\s+/g, ' ').trim(),
      actionsSummary: summarizeActions(res),
      desktopUrl: res.lastDesktopUrl || '',
    };
    results.push(rec);

    const tag = passed ? 'PASS' : 'FAIL';
    console.log(
      `  [${tag}] ${s.id.padEnd(6)} (${String(elapsed).padStart(4)}ms) "${s.prompt}" -> ${
        passed ? rec.actionsSummary : rec.reason
      }`
    );
  }

  // Clean up any synthetic test memories & lists so Stevie's real user data stays spotless
  await postCli(cliUrl, {
    action: 'cleanup_test_data',
    memoryTopics: ['CrimsonThistle42'],
    listNames: ['clitest'],
  });

  const durationMs = Date.now() - suiteStart;
  const reportText = formatPlainTextReport(results, {
    startedAt,
    durationMs,
    cliUrl,
    bridgeConnected: Boolean(status.bridgeConnected),
    browser: status.browser || null,
  });

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, reportText, 'utf-8');

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log('');
  console.log(
    `[BRAGA CLI TEST] Complete: ${passedCount}/${results.length} PASS, ${failedCount} FAIL (${(durationMs / 1000).toFixed(1)}s)`
  );
  console.log(`[BRAGA CLI TEST] Plain-text report saved to: ${reportPath}`);

  process.exit(failedCount === 0 ? 0 : 1);
}

void main();
