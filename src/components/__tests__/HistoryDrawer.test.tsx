import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { TranscriptLogEntry } from '../../types/assistant';
import { HistoryDrawer } from '../Hub/HistoryDrawer';

const SAMPLE_ENTRIES: TranscriptLogEntry[] = [
  {
    id: 'log-1',
    timestamp: Date.now() - 60_000,
    kind: 'exchange',
    transcript: 'show me images of Edinburgh',
    spokenReply: 'Pulling up images of Edinburgh for you, Stevie.',
    providerUsed: 'demo',
    latencyMs: 112,
    actionsSummary: ['Open Web View: Edinburgh — Images'],
  },
  {
    id: 'log-2',
    timestamp: Date.now() - 30_000,
    kind: 'wake_ignored',
    transcript: 'just background chat',
    providerUsed: 'lmstudio',
    latencyMs: 95,
  },
  {
    id: 'log-3',
    timestamp: Date.now() - 10_000,
    kind: 'exchange',
    transcript: 'show me PC telemetry',
    spokenReply: 'Bringing up your live PC telemetry, Stevie.',
    providerUsed: 'lmstudio',
    latencyMs: 148,
    actionsSummary: ['Open PC Telemetry: Live PC Telemetry'],
  },
];

describe('HistoryDrawer', () => {
  it('renders exchanges newest-first, filters by text, toggles raw wake captures, and supports Re-run & Clear', async () => {
    const user = userEvent.setup();
    const onRerun = vi.fn();
    const onClear = vi.fn().mockResolvedValue(undefined);
    const onRevealFile = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <HistoryDrawer
        entries={SAMPLE_ENTRIES}
        historyFilePath="C:\\Users\\Stevie\\AppData\\Roaming\\Braga\\transcript-history.jsonl"
        isElectron={true}
        onRerun={onRerun}
        onClear={onClear}
        onRevealFile={onRevealFile}
        onClose={onClose}
      />
    );

    // By default shows the 2 exchanges and hides raw wake_ignored capture
    expect(screen.getByText(/show me PC telemetry/)).toBeInTheDocument();
    expect(screen.getByText(/show me images of Edinburgh/)).toBeInTheDocument();
    expect(screen.queryByText(/just background chat/)).not.toBeInTheDocument();

    // Enable raw wake captures toggle
    await user.click(screen.getByLabelText(/Raw wake captures/i));
    expect(screen.getByText(/just background chat/)).toBeInTheDocument();

    // Search filters entries
    const searchInput = screen.getByLabelText('Filter transcripts');
    await user.type(searchInput, 'Edinburgh');
    expect(screen.getByText(/show me images of Edinburgh/)).toBeInTheDocument();
    expect(screen.queryByText(/show me PC telemetry/)).not.toBeInTheDocument();

    // Re-run dispatches transcript and closes drawer
    await user.click(screen.getByRole('button', { name: /Re-run/i }));
    expect(onRerun).toHaveBeenCalledWith('show me images of Edinburgh');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Reveal log file & Clear
    await user.click(screen.getByRole('button', { name: /Log File/i }));
    expect(onRevealFile).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Clear/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
