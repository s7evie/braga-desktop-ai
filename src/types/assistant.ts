export type InsightWindowType =
  | 'chart'
  | 'research'
  | 'code'
  | 'notes'
  | 'webcam'
  | 'web'
  | 'telemetry'
  | 'timer';

export type AIProvider = 'lmstudio' | 'gemini' | 'openai' | 'demo';

export type VoiceProfile = 'scottish-local' | 'scottish-cloud' | 'system-uk';

export interface ChartKPI {
  label: string;
  value: string;
  delta?: string;
  trend?: 'up' | 'down' | 'neutral';
}

export interface ChartSeries {
  key: string;
  name: string;
  color?: string;
}

export interface ChartDataPoint {
  label: string;
  [seriesKey: string]: string | number;
}

export interface ChartPayload {
  kind: 'chart';
  chartType: 'bar' | 'line' | 'breakdown';
  subtitle?: string;
  unit?: string;
  kpis: ChartKPI[];
  series: ChartSeries[];
  data: ChartDataPoint[];
  takeaway: string;
}

export interface ResearchSection {
  heading: string;
  body: string;
  bullets?: string[];
}

export interface ComparisonTable {
  headers: string[];
  rows: string[][];
}

export interface ResearchPayload {
  kind: 'research';
  category?: string;
  executiveSummary: string;
  metrics?: { label: string; value: string }[];
  sections: ResearchSection[];
  comparisonTable?: ComparisonTable;
  tags?: string[];
}

export interface CodeHighlight {
  line: string;
  note: string;
}

export interface CodePayload {
  kind: 'code';
  language: string;
  filename?: string;
  explanation: string;
  code: string;
  highlights?: CodeHighlight[];
}

export interface NoteItem {
  id: string;
  text: string;
  checked?: boolean;
  isTask?: boolean;
  timestamp?: string;
}

export interface NotesPayload {
  kind: 'notes';
  summary?: string;
  markdownBody: string;
  items: NoteItem[];
  listId?: string;
}

export type MemoryCategory = 'preference' | 'personal' | 'project' | 'general';

export interface MemoryFact {
  id: string;
  text: string;
  category: MemoryCategory;
  createdAt: number;
  updatedAt: number;
}

export interface BragaList {
  id: string;
  name: string;
  items: NoteItem[];
  updatedAt: number;
}

export interface WebcamPayload {
  kind: 'webcam';
  label?: string;
  mirrored?: boolean;
  autoAnalysePrompt?: string;
}

export interface WebPageLink {
  text: string;
  url: string;
}

export interface WebPayload {
  kind: 'web';
  url: string;
  description?: string;
  autoResolvedNotice?: string;
  singleImageQuery?: string;
  displayMode?: 'web' | 'image';
  pageTitle?: string;
  pageLinks?: WebPageLink[];
  navLinks?: WebPageLink[];
  pageTextExcerpt?: string;
  previousUrl?: string;
  scrollAction?: {
    direction: 'down' | 'up' | 'top' | 'bottom';
    nonce: number;
  };
  reloadNonce?: number;
  zoomFactor?: number;
  cleanPopupsNonce?: number;
  clickAction?: {
    target: string;
    nonce: number;
  };
}

export interface TelemetryPayload {
  kind: 'telemetry';
  focus?: 'overview' | 'cpu' | 'memory' | 'storage';
  refreshIntervalMs?: number;
}

export interface TimerEntry {
  id: string;
  label: string;
  durationSec: number;
  remainingSec: number;
  running: boolean;
  completed?: boolean;
  mode?: 'countdown' | 'stopwatch';
}

export interface TimerPayload {
  kind: 'timer';
  timers: TimerEntry[];
}

export type InsightPayload =
  | ChartPayload
  | ResearchPayload
  | CodePayload
  | NotesPayload
  | WebcamPayload
  | WebPayload
  | TelemetryPayload
  | TimerPayload;

export interface SystemTelemetrySnapshot {
  timestamp: number;
  hostname: string;
  platform: string;
  cpuModel: string;
  cpuCores: number;
  cpuUsagePercent: number;
  memUsedGb: number;
  memTotalGb: number;
  memUsagePercent: number;
  uptimeSec: number;
  drives: Array<{
    name: string;
    usedGb: number;
    totalGb: number;
    usagePercent: number;
  }>;
  battery?: {
    percent: number;
    charging: boolean;
  };
  gpu?: {
    name: string;
    tempC: number;
    utilPercent: number;
    memUsedGb: number;
    memTotalGb: number;
    powerW?: number;
  };
  topProcesses?: Array<{
    name: string;
    memMb: number;
  }>;
  networkInterfaces: string[];
}

export type SystemCommandKind =
  | 'launch_app'
  | 'close_app'
  | 'focus_app'
  | 'maximize_app'
  | 'spotify_search'
  | 'open_folder'
  | 'open_url'
  | 'media_control'
  | 'lock_pc'
  | 'save_screenshot'
  | 'export_window'
  | 'find_files'
  | 'read_clipboard'
  | 'update_config';

export interface SystemCommandSpec {
  command: SystemCommandKind;
  target: string;
  label?: string;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InsightWindowRecord {
  id: string;
  type: InsightWindowType;
  title: string;
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
  minimized: boolean;
  bounds?: WindowBounds;
  payload: InsightPayload;
}

export interface AssistantConfig {
  provider: AIProvider;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiModel: string;
  lmStudioBaseUrl: string;
  lmStudioModel: string;
  voiceOutputEnabled: boolean;
  voiceProfile: VoiceProfile;
  handsFreeVad: boolean;
  confirmBeforeEnact: boolean;
  webSearchEnabled: boolean;
  wakeWordEnabled: boolean;
  alwaysListeningMode: boolean;
  speechRate: number;
  globalShortcut: string;
  alwaysOnTopHub: boolean;
  bargeInEnabled?: boolean;
  followUpWindowEnabled?: boolean;
  customVocabulary?: string;
  calendarIcsUrl?: string;
  mailProvider?: 'gmail' | 'outlook';
}

export interface ConversationTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  spawnedWindowIds?: string[];
  providerUsed?: AIProvider;
  latencyMs?: number;
}

export interface TranscriptLogEntry {
  id: string;
  timestamp: number;
  kind: 'exchange' | 'wake_ignored';
  transcript: string;
  spokenReply?: string;
  providerUsed?: AIProvider | 'braga';
  latencyMs?: number;
  actionsSummary?: string[];
  error?: string;
}

export interface AskAssistantRequest {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  imageBase64?: string;
  imageMimeType?: string;
  focusedWindowId?: string;
  wakeWordMode?: boolean;
  continuousListenMode?: boolean;
  followUpMode?: boolean;
  skipConfirmation?: boolean;
}

export interface WindowResizeSpec {
  scale?: number;
  width?: number;
  height?: number;
  preset?: 'maximize' | 'large' | 'medium' | 'small';
}

export type WindowSnapZone =
  | 'left-half'
  | 'right-half'
  | 'top-half'
  | 'bottom-half'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'left-third'
  | 'centre-third'
  | 'right-third'
  | 'left-two-thirds'
  | 'right-two-thirds'
  | 'centre'
  | 'maximize'
  | 'pip-top-right'
  | 'pip-bottom-right'
  | 'pip-top-left'
  | 'pip-bottom-left';

export interface WindowPositionSpec {
  zone?: WindowSnapZone;
  display?: 'primary' | 'next' | 'previous' | number;
  nudgeX?: number;
  nudgeY?: number;
  pinned?: boolean;
}

export interface ToolActionInstruction {
  action:
    | 'spawn_window'
    | 'update_window'
    | 'close_window'
    | 'resize_window'
    | 'position_window'
    | 'arrange_windows'
    | 'system_command';
  windowId?: string;
  windowType?: InsightWindowType;
  title?: string;
  payload?: InsightPayload;
  arrangeMode?: ArrangeMode;
  resize?: WindowResizeSpec;
  position?: WindowPositionSpec;
  systemCommand?: SystemCommandSpec;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface PendingActionProposal {
  id: string;
  transcript: string;
  summary: string;
  actions: ToolActionInstruction[];
  descriptions: string[];
}

export interface AskAssistantResponse {
  transcript: string;
  spokenReply: string;
  ttsAudioBase64?: string;
  ttsMimeType?: string;
  windows: InsightWindowRecord[];
  affectedWindowIds: string[];
  providerUsed: AIProvider;
  latencyMs: number;
  error?: string;
  ignored?: boolean;
  ignoredTranscript?: string;
  wakeActivated?: boolean;
  openHistoryDrawer?: boolean;
  openMemoryTab?: boolean;
  endFollowUpWindow?: boolean;
  updatedConfig?: AssistantConfig;
  awaitingConfirmation?: boolean;
  pendingProposal?: PendingActionProposal;
  groundingSources?: GroundingSource[];
  systemCommandResults?: string[];
  historyCount?: number;
}

export type SingleWindowAction =
  | 'focus'
  | 'close'
  | 'minimize'
  | 'toggleMaximize'
  | 'togglePin';
export type ArrangeMode =
  | 'tile'
  | 'cascade'
  | 'sideBySide'
  | 'topBottom'
  | 'focusLeft'
  | 'swap'
  | 'closeAll'
  | 'minimizeAll';

export interface VoxDeskAPI {
  isElectron: boolean;
  platform: string;
  ask: (req: AskAssistantRequest) => Promise<AskAssistantResponse>;
  confirmPendingActions: (proposalId?: string) => Promise<AskAssistantResponse>;
  cancelPendingActions: () => Promise<void>;
  getHistory?: () => Promise<TranscriptLogEntry[]>;
  getHistoryPath?: () => Promise<string | null>;
  revealHistoryFile?: () => Promise<boolean>;
  logUatEvent?: (
    category: 'window' | 'webview' | 'system' | 'error',
    event: string,
    details?: Record<string, unknown>
  ) => Promise<void>;
  clearHistory: () => Promise<void>;
  getMemories?: () => Promise<MemoryFact[]>;
  addMemory?: (text: string, category?: MemoryCategory) => Promise<MemoryFact | null>;
  deleteMemory?: (id: string) => Promise<MemoryFact[]>;
  clearMemories?: () => Promise<void>;
  captureScreen?: () => Promise<{ imageBase64: string; imageMimeType: string } | null>;
  getTelemetry: () => Promise<SystemTelemetrySnapshot>;
  openExternal?: (url: string) => Promise<boolean>;
  resolveWebFallback?: (req: {
    failedUrl: string;
    title?: string;
    description?: string;
    errorReason?: string;
    attemptedUrls?: string[];
  }) => Promise<{ resolvedUrl: string; reason: string; status: number }>;
  listLmStudioModels?: (baseUrl?: string) => Promise<string[]>;
  getWindows: () => Promise<InsightWindowRecord[]>;
  getWindowById: (id: string) => Promise<InsightWindowRecord | null>;
  updateWindowPayload: (
    id: string,
    payload: InsightPayload,
    title?: string
  ) => Promise<InsightWindowRecord | null>;
  windowAction: (
    action: SingleWindowAction,
    id: string
  ) => Promise<InsightWindowRecord[]>;
  arrangeWindows: (mode: ArrangeMode) => Promise<InsightWindowRecord[]>;
  getConfig: () => Promise<AssistantConfig>;
  saveConfig: (partial: Partial<AssistantConfig>) => Promise<AssistantConfig>;
  previewVoice?: (opts: {
    text: string;
    voiceProfile?: VoiceProfile;
    speechRate?: number;
  }) => Promise<{ ttsAudioBase64?: string; ttsMimeType?: string }>;
  hubControl?: (action: 'minimize' | 'toggleMaximize' | 'close') => Promise<void>;
  onWindowsChanged: (cb: (windows: InsightWindowRecord[]) => void) => () => void;
  onWindowDataUpdated: (cb: (win: InsightWindowRecord) => void) => () => void;
  onHotkeyTriggered: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    voxdesk?: VoxDeskAPI;
  }
}
