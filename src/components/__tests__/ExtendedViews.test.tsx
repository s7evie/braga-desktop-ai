import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TelemetryWindowView } from '../Windows/TelemetryWindowView';
import { TimerWindowView } from '../Windows/TimerWindowView';
import { WebcamWindowView } from '../Windows/WebcamWindowView';
import { WebWindowView } from '../Windows/WebWindowView';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('WebcamWindowView', () => {
  it('requests camera stream, toggles mirror mode, and releases tracks on unmount', async () => {
    const user = userEvent.setup();
    const stopTrack = vi.fn();
    const mockStream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(mockStream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'videoinput', deviceId: 'cam-1', label: 'HD Webcam' },
        ]),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const { unmount } = render(
      <WebcamWindowView payload={{ kind: 'webcam', label: 'Desk Cam', mirrored: true }} />
    );

    await waitFor(() => {
      expect(screen.getByText('Desk Cam')).toBeInTheDocument();
    });

    const mirrorBtn = screen.getByTitle('Mirror video horizontally');
    expect(mirrorBtn).toHaveClass('active');
    await user.click(mirrorBtn);
    expect(mirrorBtn).not.toHaveClass('active');

    unmount();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });
});

describe('WebWindowView', () => {
  it('renders address bar and navigates to normalised HTTPS URLs', async () => {
    const user = userEvent.setup();
    const onUpdateUrl = vi.fn();
    render(
      <WebWindowView
        payload={{ kind: 'web', url: 'https://www.bbc.co.uk/sport' }}
        onUpdateUrl={onUpdateUrl}
      />
    );

    const input = screen.getByLabelText('Web address');
    await user.clear(input);
    await user.type(input, 'edinburgh.gov.uk{Enter}');
    expect(onUpdateUrl).toHaveBeenCalledWith('https://edinburgh.gov.uk');

    // Google image search URLs route to DuckDuckGo Images to avoid embedded reCAPTCHA walls
    await user.clear(input);
    await user.type(input, 'https://www.google.com/search?q=Claudio+Braga&tbm=isch{Enter}');
    expect(onUpdateUrl).toHaveBeenLastCalledWith(
      'https://duckduckgo.com/?q=Claudio%20Braga&iax=images&ia=images'
    );
  });

  it('navigates in place when payload.url updates externally via update_window', () => {
    const { rerender } = render(
      <WebWindowView
        title="BBC Market Data"
        payload={{ kind: 'web', url: 'https://www.bbc.co.uk/news/business/market-data' }}
      />
    );
    expect(screen.getByLabelText('Web address')).toHaveValue(
      'https://www.bbc.co.uk/news/business/market-data'
    );

    rerender(
      <WebWindowView
        title="BBC Sport"
        payload={{ kind: 'web', url: 'https://www.bbc.co.uk/sport' }}
      />
    );
    expect(screen.getByLabelText('Web address')).toHaveValue('https://www.bbc.co.uk/sport');
  });
});

describe('TelemetryWindowView', () => {
  it('polls and renders live CPU, RAM, and drive usage telemetry', async () => {
    render(<TelemetryWindowView payload={{ kind: 'telemetry', focus: 'overview' }} />);
    await waitFor(() => {
      expect(screen.getByText('CPU LOAD')).toBeInTheDocument();
      expect(screen.getByText('MEMORY (RAM)')).toBeInTheDocument();
      expect(screen.getByText('STORAGE DRIVES')).toBeInTheDocument();
    });
  });
});

describe('TimerWindowView', () => {
  it('counts down and invokes onTimerCompleted when reaching 00:00', () => {
    vi.useFakeTimers();
    const onSave = vi.fn();
    const onTimerCompleted = vi.fn();

    render(
      <TimerWindowView
        payload={{
          kind: 'timer',
          timers: [
            {
              id: 't-1',
              label: 'Tea Brew',
              durationSec: 2,
              remainingSec: 2,
              running: true,
              mode: 'countdown',
            },
          ],
        }}
        onSave={onSave}
        onTimerCompleted={onTimerCompleted}
      />
    );

    expect(screen.getByText('00:02')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2100);
    });

    expect(screen.getByText('00:00')).toBeInTheDocument();
    expect(onTimerCompleted).toHaveBeenCalledWith('Tea Brew');
  });
});
