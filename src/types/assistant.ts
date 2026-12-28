export type InsightWindowType = 'chart' | 'research' | 'code' | 'notes';

export type AIProvider = 'gemini' | 'openai' | 'demo';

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
}

export type InsightPayload =
  | ChartPayload
  | ResearchPayload
  | CodePayload
  | NotesPayload;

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
  voiceOutputEnabled: boolean;
  handsFreeVad: boolean;
  speechRate: number;
  globalShortcut: string;
  alwaysOnTopHub: boolean;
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

export interface AskAssistantRequest {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  focusedWindowId?: string;
}

export interface ToolActionInstruction {
  action: 'spawn_window' | 'update_window' | 'close_window' | 'arrange_windows';
  windowId?: string;
  windowType?: InsightWindowType;
  title?: string;
  payload?: InsightPayload;
  arrangeMode?: 'tile' | 'cascade' | 'closeAll' | 'minimizeAll';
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
}

export type SingleWindowAction = 'focus' | 'close' | 'minimize' | 'togglePin';
export type ArrangeMode = 'tile' | 'cascade' | 'closeAll' | 'minimizeAll';

export interface VoxDeskAPI {
  isElectron: boolean;
  platform: string;
  ask: (req: AskAssistantRequest) => Promise<AskAssistantResponse>;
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
