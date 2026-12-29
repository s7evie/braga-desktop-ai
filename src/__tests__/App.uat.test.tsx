import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InsightWindowRecord, VoxDeskAPI } from '../types/assistant';

describe('BRAGA End-to-End Pre-UAT Journeys (App)', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    delete window.voxdesk;
    window.location.hash = '';

    // Stub SpeechSynthesis so TTS invocations do not fail in jsdom
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        cancel: vi.fn(),
        getVoices: () => [],
        speak: vi.fn(),
      },
    });
  });

  it('UAT-01 & UAT-02: boots HUD, dispatches preset directive, spawns multi-window insight deck and updates in place', async () => {
    const { App } = await import('../App');
    const user = userEvent.setup();

    render(<App />);

    // UAT-01: HUD initial telemetry & launch welcome greeting
    expect(screen.getByText('BRAGA // TACTICAL DESKTOP AI')).toBeInTheDocument();
    expect(screen.getByText('LOCAL TACTICAL CORE')).toBeInTheDocument();
    expect(screen.getByText('ONLINE // STANDBY')).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getByText(/Stevie\. Braga is online and ready for your directives\./i)
      ).toBeInTheDocument();
    });

    // UAT-02: Click Energy LCOE preset -> spawns Chart + Research windows
    await user.click(screen.getByRole('button', { name: 'Energy LCOE Chart + Brief' }));

    await waitFor(() => {
      expect(screen.getByText('TILE [2]')).toBeInTheDocument();
    });
    expect(screen.getByText('YOU SAID')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Active Braga insight windows' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Generation LCOE & Capacity Factors' })).toBeInTheDocument();
    expect(screen.getByText('Energy Economics Brief')).toBeInTheDocument();

    // UAT-03: Follow-up directive updates the existing Chart window in place
    const input = screen.getByPlaceholderText(/Issue voice directive to Braga/i);
    await user.type(input, 'Add hydroelectric to that chart{Enter}');

    await waitFor(() => {
      expect(screen.getByText(/with Hydroelectric benchmark data/i)).toBeInTheDocument();
    });
    // Still exactly 2 windows (in-place update, not a duplicate window)
    expect(screen.getByText('TILE [2]')).toBeInTheDocument();

    // Switch Chart to Table view and verify Hydroelectric row is present
    await user.click(screen.getByTitle('Table view'));
    expect(screen.getByText('Hydroelectric')).toBeInTheDocument();
  });

  it('UAT-04: minimizes, restores from MATRIX dock, closes individual window, and purges workspace', async () => {
    const { App } = await import('../App');
    const user = userEvent.setup();

    render(<App />);
    await user.click(screen.getByRole('button', { name: 'NVIDIA vs AMD Margins' }));

    await waitFor(() => {
      expect(screen.getByText('TILE [2]')).toBeInTheDocument();
    });

    // Minimise first floating window
    const minimizeButtons = screen.getAllByTitle('Minimise window');
    expect(minimizeButtons).toHaveLength(2);
    await user.click(minimizeButtons[0]);

    await waitFor(() => {
      expect(screen.getAllByTitle('Minimise window')).toHaveLength(1);
    });

    // Restore minimised window from the MATRIX dock pill
    const restorePill = screen.getByTitle(/^Restore /);
    await user.click(restorePill);

    await waitFor(() => {
      expect(screen.getAllByTitle('Minimise window')).toHaveLength(2);
    });

    // Purge all windows via HUD control
    await user.click(screen.getByRole('button', { name: /PURGE/i }));
    await waitFor(() => {
      expect(screen.queryByText(/TILE \[/)).not.toBeInTheDocument();
    });
  });

  it('UAT-05: toggles mute and persists Settings changes to HUD telemetry', async () => {
    const { App } = await import('../App');
    const user = userEvent.setup();

    render(<App />);
    expect(screen.getByText('VAD: AUTO')).toBeInTheDocument();

    // Toggle mute in HUD header
    const muteBtn = screen.getByTitle(/Braga voice output enabled/i);
    await user.click(muteBtn);
    await waitFor(() => {
      expect(screen.getByTitle(/Braga voice output muted/i)).toBeInTheDocument();
    });

    // Open Settings modal, switch VAD from Auto to PTT, and save
    await user.click(screen.getByTitle(/Configure Braga Cloud AI/i));
    expect(screen.getByText('Braga Tactical AI Configuration')).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]); // handsFreeVad -> false (PTT)
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => {
      expect(screen.getByText('VAD: PTT')).toBeInTheDocument();
    });
  });

  it('UAT-06: renders isolated StandaloneInsightWindow when navigated to #/window/:id', async () => {
    const standaloneRecord: InsightWindowRecord = {
      id: 'win-electron-42',
      type: 'notes',
      title: 'Electron Standalone Notes',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pinned: true,
      minimized: false,
      payload: {
        kind: 'notes',
        summary: 'Standalone Electron check',
        markdownBody: 'Loaded via IPC',
        items: [{ id: 'n1', text: 'Verify IPC rendering', checked: false, isTask: true }],
      },
    };

    window.voxdesk = {
      isElectron: true,
      platform: 'win32',
      ask: vi.fn(),
      getWindows: vi.fn().mockResolvedValue([standaloneRecord]),
      getWindowById: vi.fn().mockResolvedValue(standaloneRecord),
      updateWindowPayload: vi.fn().mockResolvedValue(standaloneRecord),
      windowAction: vi.fn().mockResolvedValue([]),
      arrangeWindows: vi.fn().mockResolvedValue([]),
      getConfig: vi.fn(),
      saveConfig: vi.fn(),
      onWindowsChanged: vi.fn(() => () => {}),
      onWindowDataUpdated: vi.fn(() => () => {}),
      onHotkeyTriggered: vi.fn(() => () => {}),
    } as unknown as VoxDeskAPI;

    window.location.hash = '#/window/win-electron-42';

    const { App } = await import('../App');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Electron Standalone Notes')).toBeInTheDocument();
    });
    expect(screen.getByText('Verify IPC rendering')).toBeInTheDocument();
    // Main HUD header should NOT render inside standalone insight window
    expect(screen.queryByText('BRAGA // TACTICAL DESKTOP AI')).not.toBeInTheDocument();
  });

  it('UAT-07: confirms proposed actions before enacting when confirmBeforeEnact is enabled', async () => {
    const { App } = await import('../App');
    const user = userEvent.setup();

    render(<App />);

    // Enable Confirm Before Enacting in Settings
    await user.click(screen.getByTitle(/Configure Braga Cloud AI/i));
    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[2]); // confirmBeforeEnact -> true
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    // Trigger Live PC Telemetry preset -> should ask for confirmation first, NOT spawn yet
    await user.click(screen.getByRole('button', { name: 'Live PC Telemetry' }));

    await waitFor(() => {
      expect(screen.getByText('CONFIRM ACTION')).toBeInTheDocument();
    });
    expect(screen.queryByText('TILE [1]')).not.toBeInTheDocument();

    // Confirm & Enact -> now spawns Telemetry window!
    await user.click(screen.getByRole('button', { name: /Confirm & Enact/i }));
    await waitFor(() => {
      expect(screen.getByText('TILE [1]')).toBeInTheDocument();
    });
    expect(screen.getByText('CPU LOAD')).toBeInTheDocument();
  });
});
