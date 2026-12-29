# BRAGA — Project Memory & Engineering Guidelines

## 1. Project Identity & Workspace
- **Project:** **Braga** (`braga-desktop-ai`) — JARVIS-inspired red-and-black voice-interactive Windows desktop HUD and multi-window AI assistant.
- **Repository:** `E:\AI Development\BRAGA\braga-desktop-ai` (`https://github.com/s7evie/braga-desktop-ai.git`, branch `main`).
- **Stack:** Electron 35, React 19, TypeScript 7, Vite 8, esbuild, Vitest 5 + React Testing Library + jsdom, oxlint.

## 2. User Preferences (Stevie)
- **Addressing the user:** The user's name is **Stevie**. Never address the user as *"sir"*, *"ma'am"*, or any formal title. Use the name **Stevie** sparingly and naturally (e.g., launch welcome or timer alerts) — do NOT append *"Stevie"* to every routine reply.
- **Language:** Always use **UK English (`en-GB`)** across UI copy, AI system prompts, speech recognition (`rec.lang = 'en-GB'`), TTS (`utterance.lang = 'en-GB'`), and demo payloads (e.g., *levelised*, *data centre*, *minimise*, *organise*, *initialising*, *serialisation*).
- **Voice:** Prefer a natural **Scottish neural voice** — currently **Piper TTS (`en_GB-alba-medium`)** running 100% locally and offline (~90ms, \$0) at **1.25x** default playback speed (`speechRate: 1.25`, `configVersion: 6`). Cloud Scottish neural options (`gemini-2.5-flash-preview-tts`, OpenAI `gpt-4o-mini-tts`) and `en-GB` system fallback are also supported.
- **Launch welcome:** Braga greets Stevie with a time-aware UK English spoken + visual welcome on HUD launch (`autoplay-policy=no-user-gesture-required` in `electron/main.ts`). Never fire the welcome inside standalone `#/window/:id` insight windows.
- **Voice UX:**
  - **Hands-free keyword ("Braga") & Always Listening toggle:** Always-on by default (`wakeWordEnabled: true`, `alwaysListeningMode: false`) using a Web Audio `onaudioprocess` clock (works even when unfocused) + offline CUDA `whisper-server`. Stevie can flick between **Keyword `"Braga"`**, **Always Listening (No Keyword Required)**, and **Manual** either in Settings or via one-click cycling on the top-bar `WAKE: "BRAGA"` / `LISTEN: ALWAYS` pill. Always Listening auto-pauses while Braga thinks/speaks and silently ignores empty background noise.
  - **Transcription History & JSONL Log (`electron/historyStore.ts`, `src/components/Hub/HistoryDrawer.tsx`):** Every exchange (plus raw wake-ignored captures for Whisper diagnostics) is appended to `%APPDATA%\Braga\transcript-history.jsonl` across restarts. Click **`LOG [N]`** in the top bar (or say *"show transcription history"*) to search, copy, re-run, reveal the log file, or clear history.
  - **Hands-free end-of-speech detection (VAD)** is ON by default (`handsFreeVad: true`, adaptive noise floor, 1.2s trailing silence, ignores initial 280ms click transient).
  - **Transcript visibility:** Always display a prominent **`YOU SAID`** transcript strip above Braga's reply.
  - **Restraint & Direct Execution:** `confirmBeforeEnact` defaults to `false` (`configVersion: 7`) so Braga executes commands immediately without a qualifying question after each directive (still toggleable on in Settings if desired). Never spawn unsolicited windows on simple conversational questions, and reuse an already-open `web` window in place unless Stevie asks for a new/separate window.

## 3. 100% Local Zero-Cost Voice Stack (Default)
Braga runs completely locally with zero API quota or cloud cost by default (`provider: 'lmstudio'`):
1. **Offline Speech-to-Text (`electron/localStt.ts`):**
   - Engine: `whisper.cpp` (`b5907` **CUDA 12.4** Windows x64 on RTX 4090, `resources/whisper/Release/whisper-server.exe` + `whisper-cli.exe` fallback) + `resources/whisper/ggml-small.en.bin` (preferred) / `ggml-base.en.bin` (gitignored).
   - Runs a managed persistent loopback `whisper-server.exe` on `127.0.0.1` (warmed on `app.whenReady()` and cleaned up on `before-quit`) keeping the 487 MB model hot in RTX 4090 VRAM for **~96–111 ms** transcription (~40× real-time), falling back seamlessly to CUDA `whisper-cli.exe` (~640 ms) if needed.
   - Uses `--prompt "Braga, hey Braga, Stevie, webcam, telemetry, timer, open, close, confirm, cancel."` so "Braga" transcribes accurately.
   - Also powers **100% offline "Hey Braga" wake-word filtering** (`WAKE: ON/OFF`) before touching any LLM.
2. **Local LLM Backend (`src/services/aiOrchestrator.ts`):**
   - **LM Studio** OpenAI-compatible server at `http://localhost:1234/v1` (editable in Settings with **Detect Models** button).
   - Recommended & active model on Stevie's RTX 4090 (24 GB VRAM): **`mistral-small-3.1-24b-instruct-2503`** (`Q4_K_M`, ~15.7 GB VRAM, native Vision `vlm`, zero `<think>` delay). Other downloaded models: `qwen3.8-27b`, `qwen/qwen4-35b-a3b` (auto-picker skips embedding models matching `/embed/i`).
   - `/no_think` and `chat_template_kwargs: { enable_thinking: false }` are only sent for reasoning/Qwen/DeepSeek models; `safeParseModelJson` strips `<think>...</think>` blocks and degrades gracefully to plain-text `spokenReply`. Vision requests automatically retry as text-only if a non-vision model rejects `image_url` with `400`.
3. **Offline Neural TTS (`electron/localTts.ts`):**
   - Engine: Piper (`resources/piper/piper/piper.exe`) + `resources/piper/en_GB-alba-medium.onnx` (gitignored).

### Cloud Providers (Optional)
- **Google Gemini:** Default model is **`gemini-3.5-flash-lite`** (`gemini-2.5-flash` is deprecated for new keys; auto-migrated in `configStore.ts`). Accepts both `AIza...` and newer `AQ....` API keys via `x-goog-api-key` header. `webSearchEnabled` (`google_search` grounding) defaults to `false` to protect Free Tier keys from `429` quota errors, and automatically retries without `google_search` on `429`/`403`/`400`.
- **OpenAI:** `gpt-4o-mini` + `whisper-1` + `gpt-4o-mini-tts` (Scottish accent instructions when `voiceProfile === 'scottish-cloud'`).
- **Config persistence:** `electron/configStore.ts` saves to `%APPDATA%/Braga/voxdesk-config.json` (currently `configVersion: 4`) with Electron `safeStorage` (Windows DPAPI) encryption for API keys.

## 4. Architecture & Features
- **8 Floating Insight Window Types** (`src/components/Windows/`):
  - `chart` (`ChartWindowView.tsx`): SVG Bar/Line/Table toggle, KPIs, CSV export.
  - `research` (`ResearchWindowView.tsx`): Executive brief, metrics, comparison tables, Markdown copy.
  - `code` (`CodeWindowView.tsx`): Line-numbered code, highlights, clipboard copy.
  - `notes` (`NotesWindowView.tsx`): Interactive checklist + persistent scratchpad.
  - `webcam` (`WebcamWindowView.tsx`): Live camera feed, camera selector, mirror/freeze/PNG snapshot, and **"Ask Braga"** Vision frame analysis.
  - `web` (`WebWindowView.tsx`): Embedded live browser (`<webview>` in Electron, `<iframe>` in browser preview) with URL bar, reload, external launch, automatic HTTP 403/JSON self-healing (`electron/webResolver.ts`), Wikimedia high-res single-photo full-bleed viewer, live visible headline/link & article body indexing (`pageLinks`, `pageTextExcerpt`, `previousUrl` back navigation, smooth voice scrolling, reload, zoom in/out/reset, read-aloud), and automatic + voice-triggered cookie-rejection & dismissible login pop-up cleaner (`src/utils/webPopupCleaner.ts` + main-process subframe sweep).
  - `telemetry` (`TelemetryWindowView.tsx`): Live PC CPU sparkline, RAM, **NVIDIA RTX GPU** (`nvidia-smi` temp °C, VRAM GB, load %, power W), **top RAM processes**, drives (`C:`, `E:`), uptime, and network interfaces (`electron/systemTelemetry.ts`). Also feeds live `CPU%` / `RAM%` onto the HUD side rails and answers live spoken GPU/RAM questions (`electron/liveTools.ts`).
  - `timer` (`TimerWindowView.tsx`): Multi-timer parsing (*"5 min tea and 20 min oven"*), wall-clock & relative reminders (*"Remind me at 5pm to..."*), and stopwatch with Web Audio chime and spoken Scottish completion alert.
- **Desktop, Live Tools & Intelligence Capabilities:**
  - **Live zero-key local tools (`electron/liveTools.ts`):** Spoken live **Open-Meteo weather** (°C/mph), **Yahoo Finance v8 market quotes** (FTSE 100/250, S&P 500, Nasdaq, Dow, GBP/USD, BTC, NVDA, AAPL, TSLA, Gold), live RTX GPU / top RAM spoken diagnostics, **RFC 5545 `.ics` calendar parser** (`calendarIcsUrl` in Settings, with web fallback), and configurable Gmail/Outlook webmail inbox opening.
  - **Multi-turn conversation memory:** Rolling 16-turn history in `electron/main.ts` and `voxdeskBridge.ts` with **`MEM [N]`** clear button in HUD.
  - **Screen awareness:** On-demand 720p JPEG capture via `desktopCapturer` (`electron/screenCapture.ts`), triggered by *"Look at my screen"* or the Monitor button.
  - **Safe Windows system control (`electron/systemControl.ts`):** Strictly allowlisted `launch_app`, `focus_app`, `maximize_app` (unpins blocking Braga cards first), `close_app` (never kills `explorer.exe`), `spotify_search` (`spotify:search:<query>`), `open_folder`, `open_url` (HTTP/HTTPS only), `media_control` (`play_pause`, `next_track`, `prev_track`, volume/mute), `lock_pc` (`LockWorkStation`), `save_screenshot` (Pictures/Desktop/Documents), `export_window` (Notes/Code/Research to disk), `find_files` (newest-first search inside allowlisted folders), `read_clipboard` (read/summarise/grammar polish), and `update_config` (voice toggle for Always Listening, Keyword mode, speech pace, self-mute, and HUD pinning).
  - **Spatial window control:** `resize_window` (percentage scaling & presets + titlebar Maximise/Restore) and `position_window` (19 snap zones: halves, quadrants, thirds, two-thirds, centre, maximise, 4 PiP corners; multi-monitor moves via `screen.getAllDisplays()`; relative nudges; pin/unpin), plus `arrange_windows` (`tile`, `cascade`, `sideBySide`, `topBottom`, `focusLeft`, `swap`, `minimizeAll`, `closeAll`).
  - **Hands-free wake word:** Passive RMS monitor with 0.5s pre-roll (`src/hooks/useWakeWord.ts`), filtered offline via Whisper.

## 5. Key Engineering Gotchas (Learned in UAT)
1. **Direct PCM-to-WAV voice capture (`src/utils/audioWav.ts`, `src/hooks/useVoiceCapture.ts`):** Always capture raw Float32 PCM directly from Web Audio (`ScriptProcessorNode` routed through a zero-gain node to prevent speaker feedback) and encode to **16 kHz mono 16-bit WAV**. Never rely on `MediaRecorder` WebM/Opus + `decodeAudioData` — Chromium fails to decode streaming WebM blobs without duration headers, and Gemini rejects `audio/webm`.
2. **Electron `webviewTag`:** Only enable `webviewTag: type === 'web'` on floating insight windows in `WindowManager.spawnWindow` — never in `createOrFocusHub`.
3. **Demo fallback hygiene:** Never default empty voice transcripts to a hardcoded demo query (previously caused every empty voice capture to spawn an Energy LCOE chart), and never match generic words like `"compare"` or `"cost"` to the energy chart.
4. **Lint cleanliness (`oxlint`):** Avoid synchronous `setState` inside `useEffect` (`react(set-state-in-effect)`) and `this`-aliasing (`typescript(no-this-alias)`).
5. **Gitignored local binaries:** `resources/piper/` (~82 MB) and `resources/whisper/` (~150 MB) are intentionally gitignored.

## 6. Verification & Run Commands (from `braga-desktop-ai/`)
- `npm test` — Vitest suite (**19 files, 98 tests**, including live Piper TTS, CUDA warm `whisper-server`, live weather/market/ICS tools, safe file search/export, web/photo resolver, cookie/popup cleaner, JSONL history store, and all P0–P2 fast-paths).
- `npm run typecheck` — `tsc -b && tsc --noEmit -p tsconfig.electron.json`.
- `npm run lint` — `oxlint` (keep at 0 warnings, 0 errors).
- `npm run build` — Full typecheck + Vite renderer build + esbuild Electron main/preload bundle.
- `npm run eval:live` — 71-scenario live evaluation suite against LM Studio + live local tools (**70/71 PASS, 1 PARTIAL, 0 FAIL, 0 GAP**).
- Launch built Electron app: `.\node_modules\.bin\electron.cmd .` (or `npm run electron:dev` for hot reload).
