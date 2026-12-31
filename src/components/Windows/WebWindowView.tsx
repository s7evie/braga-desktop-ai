import { ExternalLink, Globe, RotateCw, ShieldAlert } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getVoxDesk } from '../../services/voxdeskBridge';
import type { WebPageLink, WebPayload } from '../../types/assistant';
import {
  type DismissedOverlayResult,
  WEBVIEW_POPUP_CLEANER_SCRIPT,
} from '../../utils/webPopupCleaner';

interface WebWindowViewProps {
  title?: string;
  payload: WebPayload;
  onUpdateUrl?: (nextUrl: string) => void;
  onUpdatePageMeta?: (meta: {
    pageTitle?: string;
    pageLinks: WebPageLink[];
    navLinks?: WebPageLink[];
    pageTextExcerpt?: string;
  }) => void;
}

interface ElectronWebviewElement extends HTMLElement {
  src: string;
  executeJavaScript?: (code: string) => Promise<unknown>;
  getURL?: () => string;
  reload?: () => void;
  setZoomFactor?: (factor: number) => void;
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

const EXTRACT_PAGE_LINKS_JS = `(() => {
  const boilerSkip = /^(skip to.*|sign in|register|log in|login|menu|search|privacy|cookies?|terms|accessibility|contact.*|about.*|help|more|close|back to top|subscribe|advertise|do not share.*|your account|bbc homepage)$/i;
  const seen = new Set();
  const candidates = [];
  const anchors = Array.from(document.querySelectorAll('main a[href], article a[href], [role="main"] a[href], h1 a[href], h2 a[href], h3 a[href], a[href]'));
  const curBase = (location.href || '').split('#')[0];
  for (const a of anchors) {
    const href = a.href || '';
    if (!/^https?:\\/\\//i.test(href)) continue;
    if (href.includes('#') && href.split('#')[0] === curBase) continue;
    if (/\\/(account|signin|login|register|privacy|cookies|accessibility|usingthebbc|contact)\\b/i.test(href)) continue;
    const rect = a.getBoundingClientRect();
    if (!rect || rect.width < 30 || rect.height < 12) continue;
    const inNav = Boolean(a.closest('nav, header, footer, [role="navigation"]'));
    if (inNav) continue;
    const rawText = (a.innerText || a.textContent || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
    const imgAlt = !rawText ? (a.querySelector('img[alt]')?.getAttribute('alt') || '').trim() : '';
    const text = (rawText || imgAlt).slice(0, 140);
    if (text.length < 3 || text.length > 220 || boilerSkip.test(text)) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    const inH1 = Boolean(a.closest('h1') || a.querySelector('h1'));
    const inH2 = Boolean(a.closest('h2') || a.querySelector('h2'));
    const inH3 = Boolean(a.closest('h3') || a.querySelector('h3'));
    const inMain = Boolean(a.closest('main, article, [role="main"]'));
    const isContentUrl = /\\/(articles?|news|story|stories|sport|business|live|episode|episodes|brand|programme|watch|202\\d)\\//i.test(href);
    const fontSize = parseFloat(getComputedStyle(a).fontSize || '14') || 14;
    let score = 0;
    if (inMain) score += 30;
    if (isContentUrl) score += 28;
    if (inH1) score += 50;
    else if (inH2) score += 35;
    else if (inH3) score += 22;
    score += Math.min(35, fontSize);
    if (rect.top >= 0 && rect.top < 950) score += 25;
    if (rect.top < 0) score -= 20;
    score -= Math.min(40, Math.max(0, rect.top) / 100);
    candidates.push({ text, url: href, score });
  }
  candidates.sort((a, b) => b.score - a.score);

  // Separately index visible header/nav section links (e.g. Scotland, UK, World, Business, Politics, Films, Sport)
  const navSeen = new Set();
  const navCandidates = [];
  const navAnchors = Array.from(document.querySelectorAll('nav a[href], header a[href], [role="navigation"] a[href]'));
  for (const a of navAnchors) {
    const href = a.href || '';
    if (!/^https?:\\/\\//i.test(href)) continue;
    if (href.includes('#') && href.split('#')[0] === curBase) continue;
    if (/\\/(account|signin|login|register|privacy|cookies|accessibility|usingthebbc|contact)\\b/i.test(href)) continue;
    const rect = a.getBoundingClientRect();
    if (!rect || rect.width < 14 || rect.height < 10) continue;
    const text = (a.innerText || a.textContent || '').replace(/\\s+/g, ' ').trim();
    if (text.length < 2 || text.length > 36 || boilerSkip.test(text)) continue;
    const key = text.toLowerCase();
    if (navSeen.has(key)) continue;
    navSeen.add(key);
    let score = 40;
    if (rect.top >= 0 && rect.top < 450) score += 25;
    navCandidates.push({ text, url: href, score });
  }
  navCandidates.sort((a, b) => b.score - a.score);

  const paras = Array.from(document.querySelectorAll('article p, main p, [role="main"] p'))
    .map((p) => (p.innerText || p.textContent || '').replace(/\\s+/g, ' ').trim())
    .filter((t) => t.length >= 35)
    .slice(0, 12);
  const pageTextExcerpt = paras.join(' ').slice(0, 2200);
  return {
    pageTitle: (document.title || '').trim().slice(0, 120),
    links: candidates.slice(0, 36).map(({ text, url }) => ({ text, url })),
    navLinks: navCandidates.slice(0, 32).map(({ text, url }) => ({ text, url })),
    pageTextExcerpt,
  };
})()`;

export function WebWindowView({
  title,
  payload,
  onUpdateUrl,
  onUpdatePageMeta,
}: WebWindowViewProps) {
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
  const lastScrollNonceRef = useRef<number>(payload.scrollAction?.nonce ?? 0);
  const lastReloadNonceRef = useRef<number>(payload.reloadNonce ?? 0);
  const lastCleanNonceRef = useRef<number>(payload.cleanPopupsNonce ?? 0);
  const lastClickNonceRef = useRef<number>(payload.clickAction?.nonce ?? 0);
  const onUpdatePageMetaRef = useRef(onUpdatePageMeta);

  useEffect(() => {
    onUpdatePageMetaRef.current = onUpdatePageMeta;
  }, [onUpdatePageMeta]);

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

    const cleanupTimers: number[] = [];

    const indexVisibleLinks = (currentUrl: string) => {
      if (!el.executeJavaScript) return;
      void el
        .executeJavaScript(EXTRACT_PAGE_LINKS_JS)
        .then((meta) => {
          const parsed = meta as {
            pageTitle?: string;
            links?: WebPageLink[];
            navLinks?: WebPageLink[];
            pageTextExcerpt?: string;
          } | null;
          if (parsed && Array.isArray(parsed.links)) {
            onUpdatePageMetaRef.current?.({
              pageTitle: parsed.pageTitle,
              pageLinks: parsed.links,
              navLinks: Array.isArray(parsed.navLinks) ? parsed.navLinks : undefined,
              pageTextExcerpt: parsed.pageTextExcerpt,
            });
            void voxdesk.logUatEvent?.('webview', 'page_links_indexed', {
              url: currentUrl,
              count: parsed.links.length,
              navCount: Array.isArray(parsed.navLinks) ? parsed.navLinks.length : 0,
              topHeadline: parsed.links[0]?.text,
            });
          }
        })
        .catch(() => {});
    };

    const runPopupCleanupPass = (currentUrl: string) => {
      if (!el.executeJavaScript) return;
      void el
        .executeJavaScript(WEBVIEW_POPUP_CLEANER_SCRIPT)
        .then((res) => {
          const dismissed = res as DismissedOverlayResult | null;
          if (!dismissed) return;
          const verb =
            dismissed.action === 'cookie_rejected'
              ? 'Rejected additional cookies'
              : 'Dismissed pop-up';
          setStatusNotice(`${verb} (“${dismissed.label}”)`);
          void voxdesk.logUatEvent?.('webview', dismissed.action, {
            url: currentUrl,
            label: dismissed.label,
          });
          // Re-index page headlines once the blocking overlay is gone
          const reindexTimer = window.setTimeout(() => {
            indexVisibleLinks(currentUrl);
          }, 350);
          cleanupTimers.push(reindexTimer);
        })
        .catch(() => {});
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
            indexVisibleLinks(current);
            // Multi-pass cleanup catches immediate and slow-hydrating JS cookie/login banners
            cleanupTimers.push(
              window.setTimeout(() => runPopupCleanupPass(current), 300),
              window.setTimeout(() => runPopupCleanupPass(current), 1500),
              window.setTimeout(() => runPopupCleanupPass(current), 3500)
            );
          }
        })
        .catch(() => {});
    };

    const onNavigate = (ev: Event) => {
      const navUrl = (ev as Event & { url?: string }).url;
      if (navUrl && /^https?:\/\//i.test(navUrl)) {
        setUrlInput(navUrl);
      }
    };

    el.addEventListener('did-fail-load', onFailLoad);
    el.addEventListener('did-finish-load', onFinishLoad);
    el.addEventListener('did-navigate', onNavigate);
    el.addEventListener('did-navigate-in-page', onNavigate);
    return () => {
      cleanupTimers.forEach((t) => window.clearTimeout(t));
      el.removeEventListener('did-fail-load', onFailLoad);
      el.removeEventListener('did-finish-load', onFinishLoad);
      el.removeEventListener('did-navigate', onNavigate);
      el.removeEventListener('did-navigate-in-page', onNavigate);
    };
  }, [activeUrl, attemptAutoHeal, reloadNonce, voxdesk]);

  // Execute smooth voice scrolling inside the <webview> without reloading the page
  useEffect(() => {
    const scrollAct = payload.scrollAction;
    if (!scrollAct || scrollAct.nonce === lastScrollNonceRef.current) return;
    lastScrollNonceRef.current = scrollAct.nonce;
    if (!voxdesk.isElectron) return;
    const el = webviewRef.current;
    if (!el?.executeJavaScript) return;

    const scrollJs =
      scrollAct.direction === 'top'
        ? 'window.scrollTo({ top: 0, behavior: "smooth" }); true;'
        : scrollAct.direction === 'bottom'
          ? 'window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }); true;'
          : scrollAct.direction === 'up'
            ? 'window.scrollBy({ top: -Math.round(window.innerHeight * 0.78), behavior: "smooth" }); true;'
            : 'window.scrollBy({ top: Math.round(window.innerHeight * 0.78), behavior: "smooth" }); true;';

    void el
      .executeJavaScript(scrollJs)
      .then(() => {
        void voxdesk.logUatEvent?.('webview', 'scrolled', {
          url: el.getURL?.() || activeUrl,
          direction: scrollAct.direction,
        });
        // Re-index visible headlines after scroll settles so newly visible stories are voice-clickable
        window.setTimeout(() => {
          if (!el.executeJavaScript) return;
          void el
            .executeJavaScript(EXTRACT_PAGE_LINKS_JS)
            .then((meta) => {
              const parsed = meta as {
                pageTitle?: string;
                links?: WebPageLink[];
                navLinks?: WebPageLink[];
                pageTextExcerpt?: string;
              } | null;
              if (parsed && Array.isArray(parsed.links)) {
                onUpdatePageMetaRef.current?.({
                  pageTitle: parsed.pageTitle,
                  pageLinks: parsed.links,
                  navLinks: Array.isArray(parsed.navLinks) ? parsed.navLinks : undefined,
                  pageTextExcerpt: parsed.pageTextExcerpt,
                });
              }
            })
            .catch(() => {});
        }, 450);
      })
      .catch(() => {});
  }, [activeUrl, payload.scrollAction, voxdesk]);

  // Voice-triggered webpage reload (BL-09)
  useEffect(() => {
    const nonce = payload.reloadNonce;
    if (!nonce || nonce === lastReloadNonceRef.current) return;
    lastReloadNonceRef.current = nonce;
    if (voxdesk.isElectron && webviewRef.current?.reload) {
      webviewRef.current.reload();
    } else {
      setReloadNonce((n) => n + 1);
    }
  }, [payload.reloadNonce, voxdesk.isElectron]);

  // Voice-triggered webpage zoom (BL-09)
  useEffect(() => {
    if (typeof payload.zoomFactor !== 'number') return;
    if (voxdesk.isElectron && webviewRef.current?.setZoomFactor) {
      const clamped = Math.max(0.5, Math.min(2.5, payload.zoomFactor));
      webviewRef.current.setZoomFactor(clamped);
    }
  }, [payload.zoomFactor, voxdesk.isElectron]);

  // Voice-triggered in-page button / media play clicker inside the <webview>
  useEffect(() => {
    const clickAct = payload.clickAction;
    if (!clickAct || clickAct.nonce === lastClickNonceRef.current) return;
    lastClickNonceRef.current = clickAct.nonce;
    if (!voxdesk.isElectron) return;
    const el = webviewRef.current;
    if (!el?.executeJavaScript) return;

    const targetJson = JSON.stringify(clickAct.target.trim().toLowerCase());
    const clickJs = `(() => {
      const target = ${targetJson};
      const collect = (root, out) => {
        const els = root.querySelectorAll('button, a[href], [role="button"], input[type="button"], input[type="submit"], [data-bbc-content-label]');
        for (const node of els) out.push(node);
        const all = root.querySelectorAll('*');
        for (const node of all) {
          if (node.shadowRoot) collect(node.shadowRoot, out);
        }
      };
      const isVisible = (node) => {
        const r = node.getBoundingClientRect();
        if (!r || r.width < 12 || r.height < 12) return false;
        const st = getComputedStyle(node);
        return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05;
      };
      const labelOf = (node) =>
        (node.getAttribute('aria-label') || node.getAttribute('title') || node.innerText || node.textContent || node.getAttribute('data-bbc-content-label') || '')
          .replace(/\\s+/g, ' ')
          .trim();

      const nodes = [];
      collect(document, nodes);

      let chosen = null;
      let bestScore = 0;

      if (target === 'play') {
        for (const n of nodes) {
          if (!isVisible(n)) continue;
          const lbl = labelOf(n);
          const lower = lbl.toLowerCase();
          const cls = (typeof n.className === 'string' ? n.className : '').toLowerCase();
          const href = (n.getAttribute('href') || '').toLowerCase();
          let score = 0;
          if (/^(play|watch|watch now|watch from start|start watching|resume|play episode|play film)$/i.test(lower)) score = 100;
          else if (/\\b(play|watch now|start watching|watch from start|resume)\\b/i.test(lower) && lower.length < 48) score = 80;
          else if (/play-cta|play-button|play_button|play-icon|cta--play/i.test(cls) || /\\/playback\\//i.test(href)) score = 70;
          if (score > bestScore) {
            bestScore = score;
            chosen = { node: n, label: lbl || 'Play' };
          }
        }
        if (chosen) {
          chosen.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
          chosen.node.click();
          return { clicked: true, label: chosen.label };
        }
        const vid = document.querySelector('video');
        if (vid) {
          vid.play().catch(() => {});
          return { clicked: true, label: 'Video Playback' };
        }
        return { clicked: false, label: 'Play' };
      }

      if (target === 'pause') {
        const vid = document.querySelector('video');
        if (vid && !vid.paused) {
          vid.pause();
          return { clicked: true, label: 'Pause Video' };
        }
      }

      for (const n of nodes) {
        if (!isVisible(n)) continue;
        const lbl = labelOf(n);
        const lower = lbl.toLowerCase();
        if (!lower || lower.length > 80) continue;
        let score = 0;
        if (lower === target) score = 100;
        else if (lower.startsWith(target + ' ') || lower.includes(target)) score = 70;
        if (score > bestScore) {
          bestScore = score;
          chosen = { node: n, label: lbl };
        }
      }
      if (chosen) {
        chosen.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        chosen.node.click();
        return { clicked: true, label: chosen.label };
      }
      return { clicked: false, label: target };
    })()`;

    void el
      .executeJavaScript(clickJs)
      .then((res) => {
        const out = res as { clicked?: boolean; label?: string } | null;
        if (out?.clicked) {
          setStatusNotice(`Clicked “${out.label || clickAct.target}”`);
        } else {
          setStatusNotice(
            `Could not find a visible “${clickAct.target}” button (try external browser button top-right for DRM video)`
          );
        }
        void voxdesk.logUatEvent?.('webview', 'element_clicked', {
          url: el.getURL?.() || activeUrl,
          target: clickAct.target,
          clicked: Boolean(out?.clicked),
          label: out?.label,
        });
      })
      .catch(() => {});
  }, [activeUrl, payload.clickAction, voxdesk]);

  // Voice-triggered manual cookie rejection / popup dismissal (BL-09)
  useEffect(() => {
    const nonce = payload.cleanPopupsNonce;
    if (!nonce || nonce === lastCleanNonceRef.current) return;
    lastCleanNonceRef.current = nonce;
    if (!voxdesk.isElectron || !webviewRef.current?.executeJavaScript) return;
    void webviewRef.current
      .executeJavaScript(WEBVIEW_POPUP_CLEANER_SCRIPT)
      .then((res) => {
        const dismissed = res as DismissedOverlayResult | null;
        if (dismissed) {
          setStatusNotice(`Cleared overlay (“${dismissed.label}”)`);
        } else {
          setStatusNotice('No dismissible cookie banner or pop-up detected.');
        }
      })
      .catch(() => {});
  }, [payload.cleanPopupsNonce, voxdesk.isElectron]);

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
          onClick={() => {
            const el = webviewRef.current as (HTMLElement & { reload?: () => void }) | null;
            if (voxdesk.isElectron && el?.reload) {
              el.reload();
            } else {
              setReloadNonce((n) => n + 1);
            }
          }}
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
            partition: 'persist:braga-webview',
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
