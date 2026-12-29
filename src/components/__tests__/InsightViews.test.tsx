import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  ChartPayload,
  CodePayload,
  NotesPayload,
  ResearchPayload,
} from '../../types/assistant';
import { ChartWindowView } from '../Windows/ChartWindowView';
import { CodeWindowView } from '../Windows/CodeWindowView';
import { NotesWindowView } from '../Windows/NotesWindowView';
import { ResearchWindowView } from '../Windows/ResearchWindowView';

describe('ChartWindowView', () => {
  const payload: ChartPayload = {
    kind: 'chart',
    chartType: 'bar',
    subtitle: 'LCOE Comparison ($/MWh)',
    unit: '$/MWh',
    kpis: [{ label: 'Lowest LCOE', value: '$36/MWh', delta: 'Solar', trend: 'down' }],
    series: [
      { key: 'lcoe', name: 'LCOE' },
      { key: 'cf', name: 'Capacity Factor' },
    ],
    data: [
      { label: 'Solar', lcoe: 36, cf: 26 },
      { label: 'Nuclear', lcoe: 98, cf: 93 },
    ],
    takeaway: 'Solar leads on cost while nuclear leads on capacity factor.',
  };

  it('switches between bar, line, and table views and exports CSV', async () => {
    const user = userEvent.setup();
    const createUrlSpy = vi.fn(() => 'blob:mock-csv');
    const revokeUrlSpy = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: createUrlSpy,
      revokeObjectURL: revokeUrlSpy,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<ChartWindowView title="Energy Costs" payload={payload} />);

    expect(screen.getByText('Lowest LCOE')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Energy Costs' })).toBeInTheDocument();

    // Switch to Line chart
    await user.click(screen.getByTitle('Line chart'));
    expect(document.querySelector('polyline')).not.toBeNull();

    // Switch to Table view
    await user.click(screen.getByTitle('Table view'));
    const table = screen.getByRole('table');
    expect(table).toBeInTheDocument();
    expect(within(table).getByText('Solar')).toBeInTheDocument();
    expect(within(table).getByText('98')).toBeInTheDocument();

    // Export CSV
    await user.click(screen.getByTitle('Export CSV'));
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-csv');

    vi.unstubAllGlobals();
  });
});

describe('NotesWindowView', () => {
  const initialPayload: NotesPayload = {
    kind: 'notes',
    summary: 'Weekly checklist',
    markdownBody: 'Initial scratchpad',
    items: [
      { id: 't1', text: 'Run test suite', checked: false, isTask: true },
    ],
  };

  it('adds, toggles, deletes checklist items and commits scratchpad changes on blur', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(<NotesWindowView payload={initialPayload} onSave={onSave} />);

    // Add item
    const addInput = screen.getByPlaceholderText(/Add checklist item/i);
    await user.type(addInput, 'Verify UAT signoff{Enter}');
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({ text: 'Verify UAT signoff', checked: false }),
        ]),
      })
    );

    // Toggle checkbox
    const checkbox = screen.getByRole('checkbox');
    await user.click(checkbox);
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: [{ id: 't1', text: 'Run test suite', checked: true, isTask: true }],
      })
    );

    // Delete item
    await user.click(screen.getByTitle('Remove item'));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ items: [] })
    );

    // Edit textarea & blur
    const textarea = screen.getByDisplayValue('Initial scratchpad');
    fireEvent.change(textarea, { target: { value: 'Updated scratchpad notes' } });
    fireEvent.blur(textarea);
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ markdownBody: 'Updated scratchpad notes' })
    );
  });
});

describe('CodeWindowView', () => {
  it('renders numbered code lines, highlights, and copies snippet to clipboard', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const payload: CodePayload = {
      kind: 'code',
      language: 'typescript',
      filename: 'controller.ts',
      explanation: 'Streams audio frames cleanly.',
      code: 'const a = 1;\nexport const b = a + 1;',
      highlights: [{ line: 'export const b', note: 'Exports computed value' }],
    };

    render(<CodeWindowView payload={payload} />);
    expect(screen.getByText(/controller\.ts/)).toBeInTheDocument();
    expect(screen.getByText('const a = 1;')).toBeInTheDocument();
    expect(screen.getByText('Exports computed value')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Copy Code/i }));
    expect(writeText).toHaveBeenCalledWith(payload.code);
    expect(screen.getByText('Copied')).toBeInTheDocument();
  });
});

describe('ResearchWindowView', () => {
  it('renders executive summary, comparison table, and copies brief as Markdown', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const payload: ResearchPayload = {
      kind: 'research',
      category: 'Market Brief',
      executiveSummary: 'Executive synthesis text.',
      metrics: [{ label: 'Growth', value: '+42%' }],
      sections: [
        {
          heading: 'Key Findings',
          body: 'Detailed body.',
          bullets: ['Finding Alpha'],
        },
      ],
      comparisonTable: {
        headers: ['Metric', 'Option A'],
        rows: [['Latency', '12ms']],
      },
    };

    render(<ResearchWindowView title="Quarterly Analysis" payload={payload} />);
    expect(screen.getByText('Executive synthesis text.')).toBeInTheDocument();
    expect(screen.getByText('Finding Alpha')).toBeInTheDocument();
    expect(screen.getByText('12ms')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Copy Brief/i }));
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('# Quarterly Analysis')
    );
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('- Finding Alpha')
    );
  });
});
