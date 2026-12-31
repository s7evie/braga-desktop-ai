// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { BragaBrowserBridge } from '../browserBridge';

describe('electron/browserBridge (local 127.0.0.1 Edge/Chrome extension bridge)', () => {
  let bridge: BragaBrowserBridge | null = null;

  afterEach(() => {
    bridge?.stop();
    bridge = null;
  });

  it('tracks connected browser tabs via /poll and resolves queued commands via /result', async () => {
    bridge = new BragaBrowserBridge();
    const port = await bridge.start(0);
    expect(port).toBeGreaterThan(0);
    expect(bridge.isConnected()).toBe(false);

    // Start a simulated extension long-poll in the background
    const pollPromise = fetch(`http://127.0.0.1:${port}/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        browser: 'edge',
        tabs: [
          {
            id: 42,
            title: 'Amandaland - Series 1: 1. House Party - BBC iPlayer',
            url: 'https://www.bbc.co.uk/iplayer/episode/m0025ydz/amandaland-series-1-1-house-party',
            active: true,
          },
        ],
      }),
    });

    // Give the loopback server a tick to register the waiting poll
    await new Promise((r) => setTimeout(r, 40));
    expect(bridge.isConnected()).toBe(true);
    expect(bridge.getBrowserName()).toBe('edge');
    expect(bridge.getTabs()).toHaveLength(1);
    expect(bridge.getTabs()[0].title).toContain('Amandaland');

    // Dispatch a click_element("play") command from Braga
    const cmdPromise = bridge.sendCommand('click_element', { target: 'play' }, 3000);

    // Extension receives the command from /poll immediately
    const pollRes = await pollPromise;
    expect(pollRes.status).toBe(200);
    const cmd = (await pollRes.json()) as {
      id: string;
      action: string;
      payload: { target: string };
    };
    expect(cmd.action).toBe('click_element');
    expect(cmd.payload.target).toBe('play');

    // Extension posts execution result back to /result
    const postRes = await fetch(`http://127.0.0.1:${port}/result`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: cmd.id,
        result: { ok: true, message: 'Clicked "Play Amandaland"', label: 'Play Amandaland' },
      }),
    });
    expect(postRes.status).toBe(204);

    const finalResult = await cmdPromise;
    expect(finalResult?.ok).toBe(true);
    expect(finalResult?.label).toBe('Play Amandaland');
  });
});
