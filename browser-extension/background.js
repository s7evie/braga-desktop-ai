/* Braga Desktop AI — Local Loopback Browser Bridge (Manifest V3)
 * Communicates strictly with http://127.0.0.1:17420 on this PC only.
 */

const BRIDGE_BASE = 'http://127.0.0.1:17420';
const KEEPALIVE_ALARM = 'braga-bridge-keepalive';

let polling = false;
let lastBragaTabId = null;

function ensureKeepaliveAlarm() {
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureKeepaliveAlarm();
  void startPollLoop();
});

chrome.runtime.onStartup.addListener(() => {
  ensureKeepaliveAlarm();
  void startPollLoop();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    void startPollLoop();
  }
});

async function getSnapshotTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs
    .filter((t) => typeof t.id === 'number' && /^https?:\/\//i.test(t.url || ''))
    .map((t) => ({
      id: t.id,
      windowId: t.windowId,
      title: (t.title || '').slice(0, 120),
      url: t.url || '',
      active: Boolean(t.active),
    }));
}

async function resolveTargetTab(preferUrlHost) {
  const tabs = await chrome.tabs.query({});
  if (preferUrlHost) {
    const hostLower = preferUrlHost.toLowerCase();
    const matched = tabs.find(
      (t) =>
        typeof t.id === 'number' &&
        (t.url || '').toLowerCase().includes(hostLower)
    );
    if (matched) return matched;
  }

  if (typeof lastBragaTabId === 'number') {
    const prev = tabs.find((t) => t.id === lastBragaTabId);
    if (prev) return prev;
  }

  const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (activeTabs[0]) return activeTabs[0];

  return tabs.find((t) => typeof t.id === 'number') || null;
}

function waitForTabComplete(tabId, timeoutMs = 6000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        setTimeout(done, 450);
      }
    };
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

function injectedClickElement(targetRaw) {
  const target = String(targetRaw || '').trim().toLowerCase();
  const collect = (root, out) => {
    const els = root.querySelectorAll(
      'button, a[href], [role="button"], input[type="button"], input[type="submit"], [data-bbc-content-label]'
    );
    for (const node of els) out.push(node);
    const all = root.querySelectorAll('*');
    for (const node of all) {
      if (node.shadowRoot) collect(node.shadowRoot, out);
    }
  };
  const isVisible = (node) => {
    const r = node.getBoundingClientRect();
    if (!r || r.width < 10 || r.height < 10) return false;
    const st = getComputedStyle(node);
    return (
      st.visibility !== 'hidden' &&
      st.display !== 'none' &&
      parseFloat(st.opacity || '1') > 0.05
    );
  };
  const labelOf = (node) =>
    (
      node.getAttribute('aria-label') ||
      node.getAttribute('title') ||
      node.innerText ||
      node.textContent ||
      node.getAttribute('data-bbc-content-label') ||
      ''
    )
      .replace(/\s+/g, ' ')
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
      if (
        /^(play|watch|watch now|watch from start|start watching|resume|play episode|play film)$/i.test(
          lower
        )
      ) {
        score = 100;
      } else if (
        /\b(play|watch now|start watching|watch from start|resume)\b/i.test(lower) &&
        lower.length < 72
      ) {
        score = 85;
      } else if (
        /play-cta|play-button|play_button|play-icon|cta--play|playback/i.test(cls) ||
        /\/playback\//i.test(href)
      ) {
        score = 75;
      }
      if (score > bestScore) {
        bestScore = score;
        chosen = { node: n, label: lbl || 'Play' };
      }
    }
    if (chosen) {
      chosen.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      chosen.node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      chosen.node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      chosen.node.click();
      return { clicked: true, label: chosen.label };
    }
    const findVideo = (root) => {
      const direct = root.querySelector('video');
      if (direct) return direct;
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) {
          const nested = findVideo(el.shadowRoot);
          if (nested) return nested;
        }
      }
      return null;
    };
    const vid = findVideo(document);
    if (vid) {
      try {
        void vid.play();
      } catch {
        // Ignore autoplay promise rejection
      }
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

  if (target === 'fullscreen') {
    for (const n of nodes) {
      if (!isVisible(n)) continue;
      const lbl = labelOf(n);
      const cls = (typeof n.className === 'string' ? n.className : '').toLowerCase();
      if (/\bfull\s*screen\b/i.test(lbl) || /fullscreen/i.test(cls)) {
        n.focus?.();
        n.click();
        return { clicked: true, label: lbl || 'Full Screen' };
      }
    }
    const vid = document.querySelector('video');
    if (vid) {
      vid.focus?.();
      if (typeof vid.requestFullscreen === 'function') {
        void vid.requestFullscreen().catch(() => {});
      }
      return { clicked: true, label: 'Video Full Screen' };
    }
    return { clicked: false, label: 'Full Screen' };
  }

  for (const n of nodes) {
    if (!isVisible(n)) continue;
    const lbl = labelOf(n);
    const lower = lbl.toLowerCase();
    if (!lower || lower.length > 90) continue;
    let score = 0;
    if (lower === target) score = 100;
    else if (lower.startsWith(`${target} `) || lower.includes(target)) score = 75;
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
}

async function checkVideoPlayingInTab(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const findVideos = (root, out) => {
          for (const v of root.querySelectorAll('video')) out.push(v);
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) findVideos(el.shadowRoot, out);
          }
        };
        const vids = [];
        findVideos(document, vids);
        return {
          hasVideo: vids.length > 0,
          playing: vids.some((v) => !v.paused && !v.ended && v.readyState >= 2),
        };
      },
    });
    let hasVideo = false;
    let playing = false;
    for (const r of results || []) {
      if (r?.result?.hasVideo) hasVideo = true;
      if (r?.result?.playing) playing = true;
    }
    return { hasVideo, playing };
  } catch {
    return { hasVideo: false, playing: false };
  }
}

async function clickElementInTab(tabId, target) {
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: injectedClickElement,
    args: [target],
  });
  for (const frameRes of results || []) {
    if (frameRes?.result?.clicked) {
      return frameRes.result;
    }
  }
  return { clicked: false, label: target };
}

async function executeBridgeCommand(cmd) {
  const { action, payload = {} } = cmd;

  if (action === 'list_tabs') {
    const tabs = await getSnapshotTabs();
    return { ok: true, message: `Found ${tabs.length} open tabs`, tabs };
  }

  if (action === 'navigate') {
    const url = String(payload.url || '').trim();
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, message: 'Invalid URL' };
    }
    let hostHint = '';
    try {
      const u = new URL(url);
      hostHint = u.hostname.replace(/^www\./, '');
      if (hostHint === 'bbc.co.uk' && u.pathname.startsWith('/iplayer')) {
        hostHint = 'bbc.co.uk/iplayer';
      }
    } catch {
      // Ignore
    }

    let tab = null;
    if (payload.newTab) {
      tab = await chrome.tabs.create({ url, active: true });
    } else {
      const existing = await resolveTargetTab(payload.matchHost ? hostHint : '');
      if (existing && typeof existing.id === 'number') {
        tab = await chrome.tabs.update(existing.id, { url, active: true });
      } else {
        tab = await chrome.tabs.create({ url, active: true });
      }
    }

    if (tab && typeof tab.id === 'number') {
      lastBragaTabId = tab.id;
      if (typeof tab.windowId === 'number') {
        await chrome.windows
          .update(tab.windowId, {
            focused: true,
            ...(payload.maximize ? { state: 'maximized' } : {}),
          })
          .catch(() => {});
      }

      if (payload.autoPlay) {
        await waitForTabComplete(tab.id, 6500);
        // BBC iPlayer often uses a 2-step flow ("Play <Show>" -> "Start watching" / SMP <video>).
        // Verify real <video> playback instead of stopping after the first DOM click.
        let lastLabel = '';
        let clickedAny = false;
        let isPlaying = false;
        for (let attempt = 0; attempt < 5; attempt++) {
          const state = await checkVideoPlayingInTab(tab.id);
          if (state.playing) {
            isPlaying = true;
            break;
          }
          const clickOut = await clickElementInTab(tab.id, 'play').catch(() => ({
            clicked: false,
            label: 'Play',
          }));
          if (clickOut.clicked) {
            clickedAny = true;
            lastLabel = clickOut.label;
          }
          await new Promise((r) => setTimeout(r, 1100));
        }
        if (!isPlaying) {
          const finalState = await checkVideoPlayingInTab(tab.id);
          isPlaying = finalState.playing;
        }
        return {
          ok: true,
          message: isPlaying
            ? `Opened ${url} and confirmed playback started${lastLabel ? ` (clicked "${lastLabel}")` : ''}`
            : clickedAny
              ? `Opened ${url} and clicked "${lastLabel}", but video playback has not started yet (browser may require a click or sign-in)`
              : `Opened ${url} in active tab`,
          clicked: clickedAny,
          tabId: tab.id,
        };
      }
    }
    return {
      ok: true,
      message: `Navigated browser tab to ${url}`,
      tabId: tab?.id,
    };
  }

  if (action === 'switch_tab') {
    const query = String(payload.query || '').trim().toLowerCase();
    const tabs = await chrome.tabs.query({});
    const match = tabs.find(
      (t) =>
        typeof t.id === 'number' &&
        (`${t.title || ''} ${t.url || ''}`.toLowerCase().includes(query))
    );
    if (!match || typeof match.id !== 'number') {
      return { ok: false, message: `No open browser tab matching "${payload.query}"` };
    }
    await chrome.tabs.update(match.id, { active: true });
    if (typeof match.windowId === 'number') {
      await chrome.windows.update(match.windowId, { focused: true }).catch(() => {});
    }
    lastBragaTabId = match.id;
    return {
      ok: true,
      message: `Switched to "${match.title || match.url}"`,
      tabId: match.id,
    };
  }

  if (action === 'close_tab') {
    const query = String(payload.query || '').trim().toLowerCase();
    let targetTab = null;
    if (query) {
      const tabs = await chrome.tabs.query({});
      targetTab = tabs.find(
        (t) =>
          typeof t.id === 'number' &&
          `${t.title || ''} ${t.url || ''}`.toLowerCase().includes(query)
      );
    } else {
      targetTab = await resolveTargetTab('');
    }
    if (!targetTab || typeof targetTab.id !== 'number') {
      return { ok: false, message: 'No matching browser tab to close' };
    }
    const label = targetTab.title || targetTab.url || 'tab';
    await chrome.tabs.remove(targetTab.id);
    if (lastBragaTabId === targetTab.id) lastBragaTabId = null;
    return { ok: true, message: `Closed tab "${label}"` };
  }

  if (action === 'go_back' || action === 'go_forward') {
    const tab = await resolveTargetTab('');
    if (!tab || typeof tab.id !== 'number') {
      return { ok: false, message: 'No active browser tab' };
    }
    if (typeof tab.windowId === 'number') {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
    if (action === 'go_back') {
      await chrome.tabs.goBack(tab.id);
    } else {
      await chrome.tabs.goForward(tab.id);
    }
    return {
      ok: true,
      message: action === 'go_back' ? 'Navigated back in browser tab' : 'Navigated forward in browser tab',
    };
  }

  if (action === 'click_element') {
    const target = String(payload.target || 'play');
    const tab = await resolveTargetTab('');
    if (!tab || typeof tab.id !== 'number') {
      return { ok: false, message: 'No active browser tab' };
    }
    if (typeof tab.windowId === 'number') {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
    const res = await clickElementInTab(tab.id, target);
    return {
      ok: Boolean(res.clicked),
      message: res.clicked
        ? `Clicked "${res.label}" in browser`
        : `Could not find a visible "${target}" button in the active browser tab`,
      label: res.label,
    };
  }

  if (action === 'scroll') {
    const direction = String(payload.direction || 'down');
    const tab = await resolveTargetTab('');
    if (!tab || typeof tab.id !== 'number') {
      return { ok: false, message: 'No active browser tab' };
    }
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (dir) => {
        if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
        else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
        else if (dir === 'up') window.scrollBy({ top: -Math.round(window.innerHeight * 0.78), behavior: 'smooth' });
        else window.scrollBy({ top: Math.round(window.innerHeight * 0.78), behavior: 'smooth' });
      },
      args: [direction],
    });
    return { ok: true, message: `Scrolled ${direction}` };
  }

  return { ok: false, message: `Unknown command: ${String(action)}` };
}

async function startPollLoop() {
  if (polling) return;
  polling = true;

  try {
    while (true) {
      try {
        const tabCount = await chrome.tabs
          .query({})
          .then((list) => (Array.isArray(list) ? list.length : 0))
          .catch(() => 0);
        const res = await fetch(`${BRIDGE_BASE}/poll`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            browser: navigator.userAgent.includes('Edg/') ? 'edge' : 'chrome',
            tabCount,
          }),
        });

        if (res.status === 204) {
          continue;
        }
        if (!res.ok) {
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }

        const cmd = await res.json();
        if (cmd && cmd.id) {
          let result;
          try {
            result = await executeBridgeCommand(cmd);
          } catch (err) {
            result = {
              ok: false,
              message: err instanceof Error ? err.message : String(err),
            };
          }
          await fetch(`${BRIDGE_BASE}/result`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: cmd.id, result }),
          }).catch(() => {});
        }
      } catch {
        // Braga desktop app is not running yet; retry quietly
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  } finally {
    polling = false;
  }
}

ensureKeepaliveAlarm();
void startPollLoop();
