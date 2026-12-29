import { describe, expect, it, vi } from 'vitest';
import { dismissPageOverlays } from '../webPopupCleaner';

describe('utils/webPopupCleaner', () => {
  it('clicks "Reject additional cookies" on a BBC-style consent banner without touching Accept', () => {
    const doc = document.implementation.createHTMLDocument('BBC');
    doc.body.innerHTML = `
      <div id="bbccookies-banner" role="dialog">
        <p>Let us know you agree to cookies on the BBC.</p>
        <button id="accept-btn">Yes, I agree</button>
        <button id="reject-btn">Reject additional cookies</button>
      </div>
    `;
    const acceptSpy = vi.fn();
    const rejectSpy = vi.fn();
    doc.getElementById('accept-btn')!.addEventListener('click', acceptSpy);
    doc.getElementById('reject-btn')!.addEventListener('click', rejectSpy);

    const res = dismissPageOverlays(doc);
    expect(res).toEqual({
      action: 'cookie_rejected',
      label: 'Reject additional cookies',
    });
    expect(rejectSpy).toHaveBeenCalledTimes(1);
    expect(acceptSpy).not.toHaveBeenCalled();
  });

  it('clicks known OneTrust reject-all handler directly', () => {
    const doc = document.implementation.createHTMLDocument('News');
    doc.body.innerHTML = `
      <div id="onetrust-banner-sdk">
        <button id="onetrust-accept-btn-handler">Accept All</button>
        <button id="onetrust-reject-all-handler">Reject All</button>
      </div>
    `;
    const rejectSpy = vi.fn();
    doc.getElementById('onetrust-reject-all-handler')!.addEventListener('click', rejectSpy);

    const res = dismissPageOverlays(doc);
    expect(res).toEqual({ action: 'cookie_rejected', label: 'Reject All' });
    expect(rejectSpy).toHaveBeenCalledTimes(1);
  });

  it('dismisses a skippable sign-in modal via "Maybe later" or Close button, without touching header links', () => {
    const doc = document.implementation.createHTMLDocument('Portal');
    doc.body.innerHTML = `
      <header><button id="hdr-signin">Sign in</button><button id="hdr-close">Close</button></header>
      <div role="dialog" aria-modal="true">
        <h2>Sign in to your BBC account</h2>
        <button id="signin-cta">Sign in</button>
        <button id="later-btn">Maybe later</button>
      </div>
    `;
    const laterSpy = vi.fn();
    const hdrSpy = vi.fn();
    doc.getElementById('later-btn')!.addEventListener('click', laterSpy);
    doc.getElementById('hdr-close')!.addEventListener('click', hdrSpy);

    const res = dismissPageOverlays(doc);
    expect(res).toEqual({ action: 'popup_dismissed', label: 'Maybe later' });
    expect(laterSpy).toHaveBeenCalledTimes(1);
    expect(hdrSpy).not.toHaveBeenCalled();
  });

  it('does nothing on pages containing a CAPTCHA challenge', () => {
    const doc = document.implementation.createHTMLDocument('Gate');
    doc.body.innerHTML = `
      <div role="dialog">
        <p>Please complete reCAPTCHA to verify you are human. Cookies required.</p>
        <button id="reject-btn">Reject all</button>
      </div>
    `;
    const rejectSpy = vi.fn();
    doc.getElementById('reject-btn')!.addEventListener('click', rejectSpy);

    expect(dismissPageOverlays(doc)).toBeNull();
    expect(rejectSpy).not.toHaveBeenCalled();
  });

  it('finds "Reject additional cookies" inside obfuscated CSS-module wrappers or Shadow DOM', () => {
    const doc = document.implementation.createHTMLDocument('Obfuscated');
    const host = doc.createElement('div');
    host.className = 'ssrcss-1xyz99';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <div class="ssrcss-banner">
        <button id="shadow-reject"><span>Reject additional cookies</span></button>
      </div>
    `;
    doc.body.appendChild(host);
    const rejectSpy = vi.fn();
    shadow.getElementById('shadow-reject')!.addEventListener('click', rejectSpy);

    const res = dismissPageOverlays(doc);
    expect(res).toEqual({
      action: 'cookie_rejected',
      label: 'Reject additional cookies',
    });
    expect(rejectSpy).toHaveBeenCalledTimes(1);
  });
});
