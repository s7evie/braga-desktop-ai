export interface DismissedOverlayResult {
  action: 'cookie_rejected' | 'popup_dismissed';
  label: string;
}

const CAPTCHA_GUARD_RE =
  /recaptcha|hcaptcha|cloudflare\s+turnstile|verify\s+you\s+are\s+human/i;

const COOKIE_CONTAINER_SELECTOR = [
  '#onetrust-banner-sdk',
  '#CybotCookiebotDialog',
  '#qc-cmp2-container',
  '[id*="bbccookies" i]',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[aria-label*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
  '[aria-label*="consent" i]',
  '[id*="sp_message" i]',
  '[class*="gdpr" i]',
  '[class*="privacy" i]',
  '[aria-label*="privacy" i]',
  '[role="region"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-modal="true"]',
].join(', ');

const KNOWN_REJECT_SELECTORS = [
  '#onetrust-reject-all-handler',
  '#CybotCookiebotDialogBodyButtonDecline',
  'button[data-testid*="reject" i]',
  'button[data-testid*="decline" i]',
  'button[id*="reject" i]',
  'button[aria-label*="reject" i]',
  'button[title*="reject" i]',
];

const REJECT_EXPLICIT_COOKIE_TEXT_RE =
  /^(?:reject\s+(?:all|additional|optional|non-essential|extra)\s+cookies?|only\s+(?:necessary|essential)\s+cookies?|essential\s+cookies?\s+only|strictly\s+necessary\s+cookies?\s+only|decline\s+(?:all|additional|optional|non-essential)\s+cookies?|refuse\s+(?:all|additional|optional|non-essential)\s+cookies?)$/i;

const REJECT_COOKIE_TEXT_RE =
  /^(?:reject\s+(?:all|additional|optional|non-essential|extra)(?:\s+cookies?)?|only\s+(?:necessary|essential)(?:\s+cookies?)?|essential\s+cookies?\s+only|strictly\s+necessary(?:\s+only)?|decline(?:\s+all|\s+additional|\s+optional)?(?:\s+cookies?)?|refuse(?:\s+all|\s+non-essential)?(?:\s+cookies?)?|do\s+not\s+accept|continue\s+without\s+accepting|disagree|no,?\s*reject(?:\s+all)?|no,?\s*i\s+do\s+not\s+accept)$/i;

const POPUP_CONTEXT_RE =
  /\b(sign\s+in|log\s+in|register|create\s+(?:a\s+|an\s+)?(?:free\s+)?account|bbc\s+account|subscribe|newsletter|get\s+the\s+app|unlock\s+full\s+access|join\s+free)\b/i;

const POPUP_DISMISS_TEXT_RE =
  /^(?:maybe\s+later|not\s+now|no\s+thanks?|no,?\s*thanks?|dismiss|skip(?:\s+for\s+now)?|continue\s+without\s+(?:signing|logging)\s+in|stay\s+signed\s+out|i['’]?ll\s+do\s+it\s+later|remind\s+me\s+later|continue\s+reading|close|×|✕)$/i;

function isClickableVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
    return false;
  }
  return true;
}

function getButtonText(el: HTMLElement): string {
  return (el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectRootsWithShadow(root: Document | ShadowRoot): Array<Document | ShadowRoot> {
  const roots: Array<Document | ShadowRoot> = [root];
  const all = Array.from(root.querySelectorAll<HTMLElement>('*'));
  for (const el of all) {
    if (el.shadowRoot) {
      roots.push(...collectRootsWithShadow(el.shadowRoot));
    }
  }
  return roots;
}

/**
 * Inspects a DOM document (and any attached Shadow DOM roots) for non-essential
 * cookie consent banners (clicking explicit Reject / Essential-only buttons) or
 * dismissible sign-in / newsletter modals.
 * Never clicks "Accept", never touches normal page chrome, and bails out on CAPTCHAs.
 */
export function dismissPageOverlays(doc: Document): DismissedOverlayResult | null {
  const bodyText = (doc.body?.innerText || doc.body?.textContent || '').slice(0, 3000);
  if (CAPTCHA_GUARD_RE.test(bodyText)) {
    return null;
  }

  const roots = collectRootsWithShadow(doc);

  // 1. Direct known CMP reject selectors (OneTrust, Cookiebot, BBC, etc.)
  for (const root of roots) {
    for (const sel of KNOWN_REJECT_SELECTORS) {
      const btn = root.querySelector<HTMLElement>(sel);
      if (btn && isClickableVisible(btn)) {
        const label = getButtonText(btn) || 'Reject cookies';
        if (!/\b(accept|allow|agree)\b/i.test(label)) {
          btn.click();
          return { action: 'cookie_rejected', label };
        }
      }
    }
  }

  // 1B. Container-agnostic scan for unambiguous cookie-rejection buttons (works with obfuscated CSS modules & Shadow DOM)
  for (const root of roots) {
    const allButtons = Array.from(
      root.querySelectorAll<HTMLElement>('button, a[role="button"], input[type="button"], a')
    );
    for (const btn of allButtons) {
      if (!isClickableVisible(btn)) continue;
      const text = getButtonText(btn);
      if (text && REJECT_EXPLICIT_COOKIE_TEXT_RE.test(text)) {
        btn.click();
        return { action: 'cookie_rejected', label: text };
      }
    }
  }

  // 2. Scan cookie / consent / region / dialog containers for explicit Reject / Essential-only buttons
  for (const root of roots) {
    const containers = Array.from(
      root.querySelectorAll<HTMLElement>(COOKIE_CONTAINER_SELECTOR)
    );

    for (const container of containers) {
      if (!isClickableVisible(container)) continue;
      const containerText = (container.innerText || container.textContent || '').slice(0, 2000);
      if (!/\b(cookie|cookies|privacy|consent|gdpr|tracking|partners)\b/i.test(containerText)) {
        continue;
      }
      const buttons = Array.from(
        container.querySelectorAll<HTMLElement>('button, a[role="button"], input[type="button"], a')
      );
      for (const btn of buttons) {
        if (!isClickableVisible(btn)) continue;
        const text = getButtonText(btn);
        if (text && REJECT_COOKIE_TEXT_RE.test(text)) {
          btn.click();
          return { action: 'cookie_rejected', label: text };
        }
      }
    }
  }

  // 3. Scan visible modal dialogs for dismissible sign-in / account / newsletter prompts
  for (const root of roots) {
    const modals = Array.from(
      root.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [class*="modal" i], [id*="signin" i], [class*="signin" i], [id*="login" i], [class*="login" i]'
      )
    );

    for (const modal of modals) {
      if (!isClickableVisible(modal)) continue;
      // Never treat the full <body> or <main> document as a dismissible popup
      if (modal === doc.body || modal.tagName === 'MAIN' || modal.tagName === 'HEADER' || modal.tagName === 'NAV') {
        continue;
      }
      const modalText = (modal.innerText || modal.textContent || '').slice(0, 2000);
      if (!POPUP_CONTEXT_RE.test(modalText)) continue;

      const buttons = Array.from(
        modal.querySelectorAll<HTMLElement>('button, a[role="button"], a')
      );

      // Prefer explicit text buttons ("Maybe later", "Not now", "Continue without signing in")
      for (const btn of buttons) {
        if (!isClickableVisible(btn)) continue;
        const text = getButtonText(btn);
        if (text && POPUP_DISMISS_TEXT_RE.test(text)) {
          btn.click();
          return { action: 'popup_dismissed', label: text };
        }
      }

      // Fallback: explicit close icon button inside the modal
      const closeBtn = modal.querySelector<HTMLElement>(
        'button[aria-label*="close" i], button[aria-label*="dismiss" i], button[title*="close" i], button[data-testid*="close" i]'
      );
      if (closeBtn && isClickableVisible(closeBtn)) {
        const label = getButtonText(closeBtn) || 'Close popup';
        closeBtn.click();
        return { action: 'popup_dismissed', label };
      }
    }
  }

  return null;
}

/**
 * Self-contained JS snippet executed inside Electron <webview> on load to reject
 * additional cookies and dismiss skippable login/newsletter modals (including Shadow DOM & accessible iframes).
 */
export const WEBVIEW_POPUP_CLEANER_SCRIPT = `(() => {
  const captchaRe = /recaptcha|hcaptcha|cloudflare\\s+turnstile|verify\\s+you\\s+are\\s+human/i;
  const rejectExplicitRe = /^(?:reject\\s+(?:all|additional|optional|non-essential|extra)\\s+cookies?|only\\s+(?:necessary|essential)\\s+cookies?|essential\\s+cookies?\\s+only|strictly\\s+necessary\\s+cookies?\\s+only|decline\\s+(?:all|additional|optional|non-essential)\\s+cookies?|refuse\\s+(?:all|additional|optional|non-essential)\\s+cookies?)$/i;
  const rejectRe = /^(?:reject\\s+(?:all|additional|optional|non-essential|extra)(?:\\s+cookies?)?|only\\s+(?:necessary|essential)(?:\\s+cookies?)?|essential\\s+cookies?\\s+only|strictly\\s+necessary(?:\\s+only)?|decline(?:\\s+all|\\s+additional|\\s+optional)?(?:\\s+cookies?)?|refuse(?:\\s+all|\\s+non-essential)?(?:\\s+cookies?)?|do\\s+not\\s+accept|continue\\s+without\\s+accepting|disagree|no,?\\s*reject(?:\\s+all)?|no,?\\s*i\\s+do\\s+not\\s+accept)$/i;
  const popupCtxRe = /\\b(sign\\s+in|log\\s+in|register|create\\s+(?:a\\s+|an\\s+)?(?:free\\s+)?account|bbc\\s+account|subscribe|newsletter|get\\s+the\\s+app|unlock\\s+full\\s+access|join\\s+free)\\b/i;
  const dismissRe = /^(?:maybe\\s+later|not\\s+now|no\\s+thanks?|no,?\\s*thanks?|dismiss|skip(?:\\s+for\\s+now)?|continue\\s+without\\s+(?:signing|logging)\\s+in|stay\\s+signed\\s+out|i['’]?ll\\s+do\\s+it\\s+later|remind\\s+me\\s+later|continue\\s+reading|close|×|✕)$/i;
  const knownReject = [
    '#onetrust-reject-all-handler',
    '#CybotCookiebotDialogBodyButtonDecline',
    'button[data-testid*="reject" i]',
    'button[data-testid*="decline" i]',
    'button[id*="reject" i]',
    'button[aria-label*="reject" i]',
    'button[title*="reject" i]'
  ];
  const cookieSel = '#onetrust-banner-sdk, #CybotCookiebotDialog, #qc-cmp2-container, [id*="bbccookies" i], [id*="cookie" i], [class*="cookie" i], [aria-label*="cookie" i], [id*="consent" i], [class*="consent" i], [aria-label*="consent" i], [id*="sp_message" i], [class*="gdpr" i], [class*="privacy" i], [aria-label*="privacy" i], [role="region"], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const modalSel = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [class*="modal" i], [id*="signin" i], [class*="signin" i], [id*="login" i], [class*="login" i]';

  const isVis = (el) => {
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    const st = el.ownerDocument.defaultView && el.ownerDocument.defaultView.getComputedStyle(el);
    if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) return false;
    const r = el.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0;
  };
  const labelOf = (el) => ((el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\\s+/g, ' ').trim());

  const collectRoots = (root) => {
    const list = [root];
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (el.shadowRoot) list.push(...collectRoots(el.shadowRoot));
    }
    return list;
  };

  const runOnDoc = (doc) => {
    if (!doc || !doc.body) return null;
    const bodyTxt = (doc.body.innerText || '').slice(0, 3000);
    if (captchaRe.test(bodyTxt)) return null;

    const roots = collectRoots(doc);

    for (const root of roots) {
      for (const sel of knownReject) {
        const btn = root.querySelector(sel);
        if (btn && isVis(btn)) {
          const lbl = labelOf(btn) || 'Reject cookies';
          if (!/\\b(accept|allow|agree)\\b/i.test(lbl)) {
            btn.click();
            return { action: 'cookie_rejected', label: lbl };
          }
        }
      }
    }

    for (const root of roots) {
      for (const btn of Array.from(root.querySelectorAll('button, a[role="button"], input[type="button"], a'))) {
        if (!isVis(btn)) continue;
        const lbl = labelOf(btn);
        if (lbl && rejectExplicitRe.test(lbl)) {
          btn.click();
          return { action: 'cookie_rejected', label: lbl };
        }
      }
    }

    for (const root of roots) {
      for (const box of Array.from(root.querySelectorAll(cookieSel))) {
        if (!isVis(box)) continue;
        const txt = (box.innerText || '').slice(0, 2000);
        if (!/\\b(cookie|cookies|privacy|consent|gdpr|tracking|partners)\\b/i.test(txt)) continue;
        for (const btn of Array.from(box.querySelectorAll('button, a[role="button"], input[type="button"], a'))) {
          if (!isVis(btn)) continue;
          const lbl = labelOf(btn);
          if (lbl && rejectRe.test(lbl)) {
            btn.click();
            return { action: 'cookie_rejected', label: lbl };
          }
        }
      }
    }

    for (const root of roots) {
      for (const modal of Array.from(root.querySelectorAll(modalSel))) {
        if (!isVis(modal)) continue;
        if (modal === doc.body || modal.tagName === 'MAIN' || modal.tagName === 'HEADER' || modal.tagName === 'NAV') continue;
        const txt = (modal.innerText || '').slice(0, 2000);
        if (!popupCtxRe.test(txt)) continue;
        const btns = Array.from(modal.querySelectorAll('button, a[role="button"], a'));
        for (const btn of btns) {
          if (!isVis(btn)) continue;
          const lbl = labelOf(btn);
          if (lbl && dismissRe.test(lbl)) {
            btn.click();
            return { action: 'popup_dismissed', label: lbl };
          }
        }
        const closeBtn = modal.querySelector('button[aria-label*="close" i], button[aria-label*="dismiss" i], button[title*="close" i], button[data-testid*="close" i]');
        if (closeBtn && isVis(closeBtn)) {
          const lbl = labelOf(closeBtn) || 'Close popup';
          closeBtn.click();
          return { action: 'popup_dismissed', label: lbl };
        }
      }
    }
    return null;
  };

  const direct = runOnDoc(document);
  if (direct) return direct;

  for (const frame of Array.from(document.querySelectorAll('iframe'))) {
    try {
      const fdoc = frame.contentDocument;
      if (fdoc) {
        const res = runOnDoc(fdoc);
        if (res) return res;
      }
    } catch {
      // Cross-origin iframe
    }
  }
  return null;
})()`;
