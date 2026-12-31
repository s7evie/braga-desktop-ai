import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AssistantConfig } from '../../types/assistant';
import { SettingsModal } from '../Hub/SettingsModal';

const BASE_CONFIG: AssistantConfig = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  lmStudioBaseUrl: 'http://localhost:1234/v1',
  lmStudioModel: '',
  voiceOutputEnabled: true,
  voiceProfile: 'scottish-local',
  handsFreeVad: false,
  confirmBeforeEnact: true,
  webSearchEnabled: true,
  wakeWordEnabled: false,
  alwaysListeningMode: false,
  speechRate: 1.0,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: false,
};

describe('SettingsModal', () => {
  it('switches provider fields and saves updated configuration', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onTestVoice = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <SettingsModal
        config={BASE_CONFIG}
        isElectron={true}
        onSave={onSave}
        onTestVoice={onTestVoice}
        onClose={onClose}
      />
    );

    // Initially shows Gemini fields and Scottish Local voice
    expect(screen.getByLabelText('Google Gemini API Key')).toBeInTheDocument();
    expect(screen.getByLabelText(/Voice Accent & Engine/i)).toHaveValue('scottish-local');

    // Switch voice profile & click Test Voice
    await user.selectOptions(
      screen.getByLabelText(/Voice Accent & Engine/i),
      'scottish-cloud'
    );
    await user.click(screen.getByRole('button', { name: /Test Voice/i }));
    expect(onTestVoice).toHaveBeenCalledWith('scottish-cloud', 1.0);

    // Switch to OpenAI
    await user.selectOptions(screen.getByLabelText('Intelligence Provider'), 'openai');
    const openaiKeyInput = screen.getByLabelText('OpenAI API Key');
    await user.type(openaiKeyInput, 'sk-uat-key-123');

    // Toggle VAD, Always Listening, and Always-on-Top (Electron-only toggle)
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(9); // TTS, VAD, Confirm, WebSearch, WakeWord, AlwaysListening, BargeIn, FollowUp, AlwaysOnTop
    await user.click(checkboxes[1]); // handsFreeVad -> true
    await user.click(checkboxes[5]); // alwaysListeningMode -> true (also enables wakeWordEnabled)
    await user.click(checkboxes[8]); // alwaysOnTopHub -> true

    // Submit form
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'openai',
        openaiApiKey: 'sk-uat-key-123',
        voiceProfile: 'scottish-cloud',
        handsFreeVad: true,
        wakeWordEnabled: true,
        alwaysListeningMode: true,
        alwaysOnTopHub: true,
      })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes without saving when Cancel is clicked', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <SettingsModal
        config={BASE_CONFIG}
        isElectron={false}
        onSave={onSave}
        onClose={onClose}
      />
    );

    // In browser preview mode, Electron-only alwaysOnTop toggle is hidden
    expect(screen.getAllByRole('checkbox')).toHaveLength(8);

    // Valid AQ. Gemini key should not trigger a format warning
    await user.type(screen.getByLabelText('Google Gemini API Key'), 'AQ.AbTestKey12345');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
