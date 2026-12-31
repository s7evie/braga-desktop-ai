import crypto from 'node:crypto';
import http from 'node:http';

export interface BrowserBridgeTab {
  id: number;
  windowId?: number;
  title: string;
  url: string;
  active: boolean;
}

export type BrowserBridgeAction =
  | 'list_tabs'
  | 'navigate'
  | 'switch_tab'
  | 'close_tab'
  | 'go_back'
  | 'go_forward'
  | 'click_element'
  | 'scroll';

export interface BrowserBridgeResult {
  ok: boolean;
  message: string;
  tabs?: BrowserBridgeTab[];
  clicked?: boolean;
  tabId?: number;
  label?: string;
}

interface QueuedCommand {
  id: string;
  action: BrowserBridgeAction;
  payload: Record<string, unknown>;
}

interface PendingResolver {
  resolve: (res: BrowserBridgeResult) => void;
  timer: NodeJS.Timeout;
}

export const DEFAULT_BROWSER_BRIDGE_PORT = 17420;
const MAX_BODY_BYTES = 512_000;

function readJsonBodyWithLimit(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  maxBytes = MAX_BODY_BYTES
): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        aborted = true;
        if (!res.writableEnded) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
        }
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      resolve(Buffer.concat(chunks).toString('utf-8'));
    });
    req.on('error', () => {
      if (aborted) return;
      aborted = true;
      resolve(null);
    });
  });
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Non-browser loopback client (CLI/Node)
  return /^chrome-extension:\/\/[a-p]{32}$/i.test(origin);
}

function isAllowedHost(host: string | undefined, expectedPort: number): boolean {
  if (!host) return false;
  return (
    host === `127.0.0.1:${expectedPort}` ||
    host === `localhost:${expectedPort}`
  );
}

export class BragaBrowserBridge {
  private server: http.Server | null = null;
  private port = 0;
  private queue: QueuedCommand[] = [];
  private waitingPollRes: http.ServerResponse | null = null;
  private waitingPollTimer: NodeJS.Timeout | null = null;
  private pending = new Map<string, PendingResolver>();
  private lastSeenAt = 0;
  private connectedBrowser: 'edge' | 'chrome' | null = null;
  private tabsSnapshot: BrowserBridgeTab[] = [];
  private reportedTabCount = 0;
  private authToken: string | null = null;
  private cliHandler:
    | ((body: Record<string, unknown>) => Promise<Record<string, unknown>>)
    | null = null;

  setAuthToken(token: string | null): void {
    this.authToken = token && token.trim() ? token.trim() : null;
  }

  private isAuthorized(req: http.IncomingMessage): boolean {
    if (!this.authToken) return true;
    const provided = req.headers['x-braga-token'];
    if (typeof provided !== 'string') return false;
    const a = Buffer.from(provided, 'utf-8');
    const b = Buffer.from(this.authToken, 'utf-8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  setCliHandler(
    handler: (body: Record<string, unknown>) => Promise<Record<string, unknown>>
  ): void {
    this.cliHandler = handler;
  }

  async start(port = DEFAULT_BROWSER_BRIDGE_PORT): Promise<number> {
    if (this.server) return this.port;

    const server = http.createServer((req, res) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;

      // Block DNS rebinding & cross-origin web pages from calling loopback bridge
      if (!isAllowedHost(req.headers.host, this.port)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden host' }));
        return;
      }

      if (!isAllowedOrigin(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden origin' }));
        return;
      }

      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Braga-Token');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            connected: this.isConnected(),
            browser: this.connectedBrowser,
            tabCount: this.reportedTabCount || this.tabsSnapshot.length,
          })
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/poll') {
        void readJsonBodyWithLimit(req, res).then((raw) => {
          if (raw === null) return;
          this.lastSeenAt = Date.now();
          try {
            const body = JSON.parse(raw || '{}') as {
              browser?: 'edge' | 'chrome';
              tabs?: BrowserBridgeTab[];
              tabCount?: number;
            };
            if (body.browser) this.connectedBrowser = body.browser;
            if (Array.isArray(body.tabs)) {
              this.tabsSnapshot = body.tabs;
              this.reportedTabCount = body.tabs.length;
            } else if (typeof body.tabCount === 'number' && Number.isFinite(body.tabCount)) {
              this.reportedTabCount = Math.max(0, Math.floor(body.tabCount));
            }
          } catch {
            // Ignore malformed heartbeat
          }

          if (this.queue.length > 0) {
            const next = this.queue.shift()!;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(next));
            return;
          }

          // Replace any stale long-poll listener cleanly
          this.releaseWaitingPoll();
          this.waitingPollRes = res;
          this.waitingPollTimer = setTimeout(() => {
            this.releaseWaitingPoll();
          }, 22_000);

          res.on('close', () => {
            if (!res.writableEnded && this.waitingPollRes === res) {
              this.waitingPollRes = null;
              if (this.waitingPollTimer) {
                clearTimeout(this.waitingPollTimer);
                this.waitingPollTimer = null;
              }
            }
          });
        });
        return;
      }

      if (req.method === 'POST' && req.url === '/cli') {
        if (!this.cliHandler) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'CLI endpoint disabled' }));
          return;
        }
        if (origin) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'CLI endpoint denies browser origins' }));
          return;
        }
        if (!this.isAuthorized(req)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
          return;
        }
        void readJsonBodyWithLimit(req, res).then(async (raw) => {
          if (raw === null) return;
          try {
            const body = JSON.parse(raw || '{}') as Record<string, unknown>;
            const out = await this.cliHandler!(body);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(out));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              })
            );
          }
        });
        return;
      }

      if (req.method === 'POST' && req.url === '/result') {
        void readJsonBodyWithLimit(req, res).then((raw) => {
          if (raw === null) return;
          this.lastSeenAt = Date.now();
          try {
            const body = JSON.parse(raw || '{}') as {
              id?: string;
              result?: BrowserBridgeResult;
            };
            if (body.id && this.pending.has(body.id)) {
              const entry = this.pending.get(body.id)!;
              this.pending.delete(body.id);
              clearTimeout(entry.timer);
              entry.resolve(
                body.result || { ok: false, message: 'Empty browser bridge result' }
              );
            }
          } catch {
            // Ignore malformed result
          }
          res.writeHead(204);
          res.end();
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : port;
    this.server = server;
    return this.port;
  }

  private releaseWaitingPoll(): void {
    if (this.waitingPollTimer) {
      clearTimeout(this.waitingPollTimer);
      this.waitingPollTimer = null;
    }
    if (this.waitingPollRes) {
      try {
        if (!this.waitingPollRes.writableEnded) {
          this.waitingPollRes.writeHead(204);
          this.waitingPollRes.end();
        }
      } catch {
        // Ignore closed socket
      }
      this.waitingPollRes = null;
    }
  }

  isConnected(): boolean {
    return (
      Boolean(this.waitingPollRes) ||
      (this.lastSeenAt > 0 && Date.now() - this.lastSeenAt < 30_000)
    );
  }

  getTabs(): BrowserBridgeTab[] {
    return this.tabsSnapshot;
  }

  getBrowserName(): 'edge' | 'chrome' | null {
    return this.connectedBrowser;
  }

  async sendCommand(
    action: BrowserBridgeAction,
    payload: Record<string, unknown> = {},
    timeoutMs = 10_000
  ): Promise<BrowserBridgeResult | null> {
    if (!this.server || !this.isConnected()) {
      return null;
    }

    const id = `bcmd-${crypto.randomUUID().slice(0, 8)}`;
    const cmd: QueuedCommand = { id, action, payload };

    return new Promise<BrowserBridgeResult | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (res) => resolve(res),
        timer,
      });

      if (this.waitingPollRes && !this.waitingPollRes.writableEnded) {
        const res = this.waitingPollRes;
        this.waitingPollRes = null;
        if (this.waitingPollTimer) {
          clearTimeout(this.waitingPollTimer);
          this.waitingPollTimer = null;
        }
        try {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(cmd));
          return;
        } catch {
          // Fall through to queue
        }
      }
      this.queue.push(cmd);
    });
  }

  stop(): void {
    this.releaseWaitingPoll();
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, message: 'Bridge stopped' });
    }
    this.pending.clear();
    this.queue = [];
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // Ignore
      }
      this.server = null;
    }
  }
}

export const browserBridge = new BragaBrowserBridge();
