# BRAGA — Tactical Desktop Background Voice AI

**Braga** is a JARVIS-inspired, red-and-black voice-interactive Windows PC personal assistant built with **Electron**, **React**, and **TypeScript**. Braga forms a full-screen tactical HUD across your desktop background—featuring counter-rotating optical reactor rings, a 28-vector live radial audio spectrum corona, and perimeter system telemetry—while spawning dedicated floating **Chart**, **Research Brief**, **Code**, and **Notes** windows on top of your desktop to answer any question visually.

---

## Key Capabilities

- **Interactive Desktop Background Core (`BRAGA`):** Full-workArea desktop HUD display with rotating azimuth rings, live digital chrono readout, and a clickable central reactor core that reacts dynamically to your voice and Braga's spoken transmissions.
- **Global Windows Voice Summon (`Alt+Space`):** Activate Braga's voice uplink from anywhere on Windows or click the central Braga reactor core directly.
- **Live Audio Telemetry & Voice Activity Detection (VAD):** Real-time 28-bar Web Audio spectrum analyser with optional hands-free silence detection (`1.35s` trailing silence auto-dispatch).
- **Cloud AI Multi-Window Tool Calling:**
  - **Google Gemini (`gemini-3.5-flash-lite`):** Sends captured voice audio directly in a single multimodal round-trip and receives structured multi-window spawn/update actions.
  - **OpenAI (`whisper-1` + `gpt-4o-mini` / `gpt-4o` + `tts-1`):** High-accuracy transcription, structured multi-window JSON orchestration, and neural TTS voice output.
  - **Zero-Key Offline Demo Engine:** Runs immediately out of the box so you can test spawning, updating, pinning, and tiling multiple windows before adding an API key.
- **Specialized Floating Windows:**
  - **Chart Window:** Interactive SVG Bar & Line charts, hover readouts, KPI callouts, raw data Table toggle, and one-click CSV export.
  - **Research Brief Window:** Executive synthesis, metric chips, structured analysis sections, comparison matrix tables, and Markdown copy.
  - **Code Window:** Line-numbered code viewport, filename/language header, one-click copy, and architectural line annotations.
  - **Notes & Checklist Window:** Live editable task checklist and persistent scratchpad that both you and the voice assistant can update in place.
- **Windows DPAPI Key Encryption:** API keys entered in Settings are encrypted on disk via Electron `safeStorage`.

---

## Running on Your Windows PC

### Prerequisites
- **Node.js 20+** (`node -v`) and **npm**

### 1. Install Dependencies
```powershell
npm install
```

### 2. Launch in Desktop Development Mode (Electron + Hot Reload)
```powershell
npm run electron:dev
```
- Press **`Alt+Space`** anywhere in Windows (or click the microphone button) to speak a question.
- Click the **Settings (gear)** icon in the top-right of the Command Hub to enter your **Google Gemini** or **OpenAI** API key.

### 3. Build a Standalone Windows `.exe` Installer
```powershell
npm run dist:win
```
This compiles the TypeScript renderer, bundles the Electron main & preload processes into `dist-electron/`, and generates both an NSIS installer (`VoxDesk Setup 1.0.0.exe`) and a portable executable inside `release/` / `dist/`.

### 4. Browser Workspace Preview Mode
You can also preview the entire multi-window stage in a standard browser without Electron:
```powershell
npm run dev
```

---

## Example Voice Commands to Try

- *"Compare solar, wind, gas, and nuclear generation costs and open a chart with key trade-offs"*
- *"Add hydroelectric to that chart"* (updates the open Chart window in place!)
- *"Compare NVIDIA, AMD, and Intel data center revenue and gross margins"*
- *"Show me a TypeScript realtime voice WebSocket stream controller with architecture notes"*
- *"Open a notes window with an action checklist for my week"*
- *"Tile all windows"* / *"Cascade windows"* / *"Minimize all windows"* / *"Close all windows"*
