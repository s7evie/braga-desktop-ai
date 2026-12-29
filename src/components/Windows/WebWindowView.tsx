import { ExternalLink, Globe, RotateCw, ShieldAlert } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getVoxDesk } from '../../services/voxdeskBridge';
import type { WebPayload } from '../../types/assistant';

interface WebWindowViewProps {
  title?: string;
  payload: WebPayload;
  onUpdateUrl?: (nextUrl: string) => void;
}

interface ElectronWebviewElement extends HTMLElement {
  src: string;
  executeJavaScript?: (code: string) => Promise<unknown>;
  getURL?: () => string;
}

const RUNTIME_ERROR_TEXT_PATTERN =
  /^(?:403|404|451|500|502|503|504)\b|^(?:access\s+denied|forbidden|not\s+found|error\s+403|bad\s+gateway|service\s+unavailable)\b|just a moment\.\.\.|attention required! \| cloudflare|pardon our interruption/i;

function isDirectImageUrl(url: string): boolean {
  return /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url);
}

function normaliseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'https://www.bbc.co.uk';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  // Strip raw JSON API params and route Google searches to DuckDuckGo cleanly
  try {
    const parsed = new URL(withProto);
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
  } catch {
    // Keep original URL if parsing fails
  }
  return withProto;
}

export function WebWindowView({ title, payload, onUpdateUrl }: WebWindowViewProps) {
  const voxdesk = getVoxDesk();
  const propUrl = normaliseUrl(payload.url || 'https://www.bbc.co.uk');
  const [syncedPropUrl, setSyncedPropUrl] = useState(propUrl);
  const [urlInput, setUrlInput] = useState(propUrl);
  const [activeUrl, setActiveUrl] = useState(propUrl);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [statusNotice, setStatusNotice] = useState<string | null>(
    payload.autoResolvedNotice || null
  );
  const [resolving, setResolving] = useState(false);

  const webviewRef = useRef<ElectronWebviewElement | null>(null);
  const attemptedUrlsRef = useRef<string[]>([propUrl]);
  const healingInFlightRef = useRef(false);

  // Sync in-place whenever Braga navigates this open web window via update_window
  if (propUrl !== syncedPropUrl) {
    setSyncedPropUrl(propUrl);
    setUrlInput(propUrl);
    setActiveUrl(propUrl);
    setStatusNotice(payload.autoResolvedNotice || null);
  }

  useEffect(() => {
    attemptedUrlsRef.current = [syncedPropUrl];
  }, [syncedPropUrl]);

  const navigate = useCallback(
    (raw: string, resetAttempts = true) => {
      const clean = normaliseUrl(raw);
      if (resetAttempts) {
        attemptedUrlsRef.current = [clean];
        setStatusNotice(null);
      } else if (!attemptedUrlsRef.current.includes(clean)) {
        attemptedUrlsRef.current.push(clean);
      }
      setUrlInput(clean);
      setActiveUrl(clean);
      onUpdateUrl?.(clean);
    },
    [onUpdateUrl]
  );

  const attemptAutoHeal = useCallback(
    async (failedUrl: string, errorReason: string) => {
      if (healingInFlightRef.current) return;
      if (attemptedUrlsRef.current.length >= 3) {
        setStatusNotice(`Unable to load ${failedUrl} (${errorReason}).`);
        return;
      }
      if (!voxdesk.resolveWebFallback) return;

      healingInFlightRef.current = true;
      setResolving(true);
      setStatusNotice(`Detected ${errorReason} — investigating working source…`);

      try {
        const res = await voxdesk.resolveWebFallback({
          failedUrl,
          title,
          description: payload.description,
          errorReason,
          attemptedUrls: attemptedUrlsRef.current,
        });
        if (res?.resolvedUrl && res.resolvedUrl !== failedUrl) {
          navigate(res.resolvedUrl, false);
          setStatusNotice(res.reason);
        }
      } catch {
        setStatusNotice(`Failed to load ${failedUrl} (${errorReason}).`);
      } finally {
        healingInFlightRef.current = false;
        setResolving(false);
      }
    },
    [navigate, payload.description, title, voxdesk]
  );

  // Watch Electron <webview> for HTTP 403/404/5xx or network failures and self-heal automatically
  useEffect(() => {
    if (!voxdesk.isElectron) return;
    const el = webviewRef.current;
    if (!el) return;

    const onFailLoad = (ev: Event) => {
      const failEv = ev as Event & {
        errorCode?: number;
        errorDescription?: string;
        validatedURL?: string;
        isMainFrame?: boolean;
      };
      // Ignore ERR_ABORTED (-3) from normal redirects or reloads
      if (failEv.errorCode === -3 || failEv.isMainFrame === false) return;
      const failed = failEv.validatedURL || activeUrl;
      const reason = failEv.errorDescription || `Error ${failEv.errorCode ?? ''}`.trim();
      void voxdesk.logUatEvent?.('webview', 'did_fail_load', {
        url: failed,
        errorCode: failEv.errorCode,
        reason,
      });
      void attemptAutoHeal(failed, reason);
    };

    const onFinishLoad = () => {
      if (!el.executeJavaScript) return;
      void el
        .executeJavaScript(
          'document.body ? document.body.innerText.trim().slice(0, 320) : ""'
        )
        .then((raw) => {
          const text = typeof raw === 'string' ? raw.trim() : '';
          if (!text) return;
          const looksLikeBareError =
            text.length < 240 && RUNTIME_ERROR_TEXT_PATTERN.test(text);
          const current = el.getURL?.() || activeUrl;
          if (looksLikeBareError) {
            const snippet = text.split('\n')[0].slice(0, 48);
            void voxdesk.logUatEvent?.('webview', 'soft_block_detected', {
              url: current,
              snippet,
            });
            void attemptAutoHeal(current, `Site error (${snippet})`);
          } else {
            void voxdesk.logUatEvent?.('webview', 'did_finish_load', {
              url: current,
              textLength: text.length,
            });
          }
        })
        .catch(() => {});
    };

    el.addEventListener('did-fail-load', onFailLoad);
    el.addEventListener('did-finish-load', onFinishLoad);
    return () => {
      el.removeEventListener('did-fail-load', onFailLoad);
      el.removeEventListener('did-finish-load', onFinishLoad);
    };
  }, [activeUrl, attemptAutoHeal, reloadNonce, voxdesk]);

  return (
    <div className="web-window-shell">
      <div className="web-address-bar">
        <Globe size={13} style={{ color: 'var(--accent-red-bright)', flexShrink: 0 }} />
        <input
          type="text"
          className="note-add-input"
          aria-label="Web address"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') navigate(urlInput);
          }}
        />
        <button
          type="button"
          className="toolbar-btn"
          onClick={() => navigate(urlInput)}
        >
          Go
        </button>
        <button
          type="button"
          className="toolbar-btn"
          onClick={() => setReloadNonce((n) => n + 1)}
          title="Reload page"
        >
          <RotateCw size={12} />
        </button>
        <button
          type="button"
          className="toolbar-btn"
          onClick={() => void voxdesk.openExternal?.(activeUrl)}
          title="Open in default browser"
        >
          <ExternalLink size={12} />
        </button>
      </div>

      {statusNotice && (
        <div className={`web-status-banner ${resolving ? 'resolving' : ''}`} role="status">
          <ShieldAlert size={12} style={{ flexShrink: 0 }} />
          <span>{statusNotice}</span>
        </div>
      )}

      <div className="web-frame-container">
        {payload.displayMode === 'image' || isDirectImageUrl(activeUrl) ? (
          <div
            style={{
              width: '100%',
              height: '100%',
              background: '#050203',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            }}
          >
            <img
              key={`${activeUrl}-${reloadNonce}`}
              src={activeUrl}
              alt={title || payload.description || 'Selected photo'}
              style={{
                maxWidth: '100%',
                maxHeight: '100%',
                width: '100%',
                height: '100%',
                objectFit: 'contain',
              }}
              onLoad={(ev) => {
                const img = ev.currentTarget;
                void voxdesk.logUatEvent?.('webview', 'image_loaded', {
                  url: activeUrl,
                  naturalWidth: img.naturalWidth,
                  naturalHeight: img.naturalHeight,
                });
              }}
              onError={() => {
                void voxdesk.logUatEvent?.('webview', 'image_error', {
                  url: activeUrl,
                });
                void attemptAutoHeal(activeUrl, 'Image failed to load');
              }}
            />
          </div>
        ) : voxdesk.isElectron ? (
          React.createElement('webview', {
            ref: webviewRef,
            key: `${activeUrl}-${reloadNonce}`,
            src: activeUrl,
            className: 'web-frame',
            allowpopups: 'true',
          })
        ) : (
          <iframe
            key={`${activeUrl}-${reloadNonce}`}
            src={activeUrl}
            title={payload.description || activeUrl}
            className="web-frame"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        )}
      </div>
    </div>
  );
}
