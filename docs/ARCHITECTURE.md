# Architecture

This document describes how **DeepSeek Voice Lite (unofficial)** is put together, why it uses a native shell plus an offline WebView UI, how requests and secrets flow, and where to look when changing the code.

> The project is an unofficial, independent client. It calls the user's own DeepSeek API account and is not affiliated with or endorsed by DeepSeek.

## Design goals

1. **Voice first, not an afterthought.** The home screen opens in voice mode. A single large hold-to-talk button is the primary interaction; text is the alternate mode.
2. **Do not depend on the device's system speech recognizer.** Chinese OEM ROMs may lack Google services or expose no usable recognition service. Audio is captured locally and uploaded to DeepSeek's official speech-to-text API instead.
3. **Small and auditable.** Pure Java + system WebView, no AndroidX, no Gradle, no native `.so`. The recreated APK is roughly 133 KB.
4. **Quiet UI.** Pure black background, no suggestion cards, no promotional chips, no login or cloud sync.
5. **Secrets stay native.** The API key is never sent to JavaScript in clear text. Chat data and preferences stay on the device.
6. **Buildable without a heavyweight toolchain.** `aapt2`, `javac`, `d8`, `zipalign`, `apksigner` from an installed Android SDK are enough.

## Runtime components

```
Android Activity process (com.deepseekvoice.lite)
├── MainActivity.java
│   ├── manages WebView, edge-to-edge dark system bars, keyboard insets, share sheet, app settings
│   ├── instantiate SettingsRepository, SecureStore, ApiClient, SpeechController, WebBridge
│   └── forwards Activity lifecycle / onRequestPermissionsResult to the above
├── WebBridge.java
│   ├── @JavascriptInterface object exposed as window.AndroidBridge
│   ├── synchronous return values for bootstrap/settings/start methods
│   └── asynchronous events posted to webView.evaluateJavascript → window.__native.handle(event, data)
├── SpeechController.java
│   ├── dedicated capture thread; owns AudioRecord create/read/stop/release
│   ├── source/sample-rate fallback (8 combinations), non-blocking reads, post-release drain
│   ├── converts PCM16LE to bytes, calls AsrClient on a finalizer thread
│   └── emits speechFinal / speechError / micPermission
├── AsrClient.java
│   ├── pure Java + org.json (no Android imports)
│   ├── buildWav(pcm, sampleRate) → RIFF/WAVE header + PCM
│   ├── buildMultipart(boundary, wav) → multipart/form-data body
│   ├── transcribe(endpoint, key, wav, UploadHandle) → Result {ok,text,durationMs,code,message}
│   └── UploadHandle.cancel() disconnects an in-flight HttpURLConnection
├── ApiClient.java
│   ├── HttpURLConnection, /models test, /chat/completions with stream:true
│   ├── parses SSE data: lines and forwards reasoning/content deltas
│   ├── when webSearch=true: deepseek-flash + deepseek_web_search tool + thinking.type; parses server_tool_event/annotations → chatSearch
│   └── handles cancel tokens, HTTP errors, retry-friendly error codes
├── SettingsRepository.java
│   ├── validates/normalizes API base URL (HTTPS required except loopback in debug)
│   ├── stores API base URL and encrypted key parts in app-private SharedPreferences
│   ├── derives endpoints: chat = base + /chat/completions, ASR = base endsWith /v1 ? base + /tools/asr : base + /v1/tools/asr
│   └── snapshot() only exposes hasKey, masked keyHint, baseUrl
├── SecureStore.java → AndroidKeyStore AES-256-GCM encrypt/decrypt
└── web/ (loaded from file:///android_asset/web/)
    ├── index.html — skeleton, inline SVG icons, dialogs, drawer, composer
    ├── styles.css — light base + v1.1 dark minimal override layer
    ├── app.js — state machine, rendering, history, API protocol, voice phases
    ├── marked.umd.js — offline Markdown parser
    ├── purify.min.js — offline HTML sanitizer
    └── nunito-800.woff2 — offline brand wordmark font
```

The JS UI is completely offline: Markdown and sanitization libraries are vendored and loaded via `<script>`; no network request is needed to render the app shell.

## Request flows

### Startup

1. `MainActivity.onCreate` creates the native components, configures the WebView (file access for bundled assets, dark background, debugging only in the debug build), loads `file:///android_asset/web/index.html`.
2. JS calls `AndroidBridge.getBootstrap()` → `{settings:{hasKey,keyHint,baseUrl},micGranted,speechAvailable,sdkInt}`. It never receives the raw key.
3. JS restores local chats/prefs from `localStorage` and forces `state.inputMode = "voice"` for this launch.
4. The home screen is rendered. If no key is saved, a small “连接 DeepSeek API” link appears; holding the voice button without a key opens API settings instead of recording.

### Chat

1. `web/app.js` builds the message list (newest 40 valid messages; streaming/empty messages excluded) and calls `AndroidBridge.startChat(requestId, messagesJson, thinking, webSearch)`.
2. `ApiClient` posts `{model: deepseek-chat|deepseek-reasoner, messages, stream: true}` with `Authorization: Bearer <decrypted key>` when search is off. When `webSearch` is on it posts `{model: "deepseek-flash", tools:[{"type":"deepseek_web_search"}], thinking:{"type":"enabled"|"disabled"}, messages, stream:true}` (see “Web search” below).
3. SSE deltas are parsed on a worker thread. Events posted to JS:
   - `chatDelta` with `{requestId, kind:"content"|"reasoning", text}`
   - `chatSearch` with search progress / citations (see below)
   - `chatDone` with `{requestId, finishReason}`
   - `chatError` with `{requestId, code, message}`
4. JS updates the assistant message incrementally, re-renders Markdown through marked + DOMPurify, auto-follows the bottom, and saves local storage.
5. The stop button calls `cancelChat(requestId)`; the HTTP connection is closed and the received partial content is kept, marked as stopped.

### Streaming viewport

Starting a request calls `renderAll({scroll:true})` once, which lands the view at the start of the new assistant message. `replaceMessageElement()` only follows the bottom when `ui.autoFollow && !state.activeRequest`; terminal handlers (`chatDone`, `chatError`, local cancel, immediate failure) set `ui.autoFollow=false` before clearing the active request and no longer call `scrollToBottom`. Window-resize auto-follow is also disabled while a request is active. The user can still scroll manually or press the jump-to-bottom button.

### Web search (v1.1.3)

1. The composer has a `联网搜索` toggle stored as `prefs.webSearch` and `state.webSearch`. The next request captures it in `activeRequest.webSearch` and the assistant message records `webSearch` plus `search:{searching,queries,sources}`.
2. When `webSearch` is true, `ApiClient.startChat` uses **`deepseek-flash`** (the model that supports DeepSeek server web tools) and declares `tools: [{"type":"deepseek_web_search"}]`. `thinking.type` is `disabled` for regular web search or `enabled` for deep-thinking search (the existing DeepThink toggle); both behaviours are routed to the same `deepseek-flash` model. Clients never execute a tool.
3. Streaming chunks may carry `choices[0].server_tool_event`:
   - `call_started` → native emits `chatSearch {requestId, phase:"started", step, kind, actionType, queries?, url?}`
   - `call_completed` → native emits `chatSearch {requestId, phase:"completed", step, kind, status, sources?, page?, errorCode?}`
   - `step_reasoning_done` is ignored (reasoning text already streams through `chatDelta`).
4. The final chunk's `delta.annotations` (`url_citation` entries) are converted to `chatSearch {requestId, phase:"citations", citations:[{url,title}]}` once per request. JS sanitizes URLs to http(s), de-dupes, caps queries at 12 and sources at 12, and stores them on the local assistant message.
5. UI: `searchStatusHtml` shows live “正在联网搜索：query…” or “已联网搜索 · N 个来源”; `searchSourcesHtml` renders a numbered source list with clickable titles (delegated to `openUrl`). Search preference is restored from `prefs.webSearch`; persisted messages keep their sources and show them again in history.
6. Integration contract: official docs — [Web Tools](https://api-docs.deepseek.com/zh-cn/guides/web_tools/). Custom gateways must support `deepseek-flash` and the server tool. History is still sent as plain text (no `server_tool_calls`/`signature`), so prior fetched pages are not rehydrated as hidden context.

### Voice (v1.1.4)

1. JS `startHold()` sets `state.phase = "holding"` and calls `AndroidBridge.speechStart()`.
2. `SpeechController.startSession()` (main thread) checks permission/key, creates a `Session`, starts a dedicated capture thread and schedules a 115-second cap. The capture thread:
   - iterates configs `[MIC,16000], [MIC,44100], [VOICE_RECOGNITION,16000], [VOICE_RECOGNITION,44100], [DEFAULT,16000], [DEFAULT,44100], [MIC,48000], [DEFAULT,48000]`;
   - creates/starts `AudioRecord` on its own thread;
   - reads 50 ms chunks with `READ_NON_BLOCKING` (sleeps 5 ms on 0);
   - if no frames arrive for 300 ms, releases that recorder and tries the next config;
   - once frames arrive, sets `session.sampleRate` and keeps that config for the rest of the utterance;
   - on `stopRequested`, reads for at least 80 ms more (measured from when the capture thread notices the flag), sets `session.drained`, then breaks out and stops/releases its own recorder in the background.
3. JS `finishHold()` (on pointer release) calls `AndroidBridge.speechStop()` after optional cancel/too-short handling. Main posts `requestStopFor(session)`, which sets `stopRequested` and starts a finalizer thread. It deliberately does **not** call `AudioRecord.stop()` from main.
4. Finalizer waits only until `session.drained` (or at most 700 ms), snapshots a synchronized copy of PCM bytes, checks duration, builds WAV with the actual sample rate and calls `AsrClient.transcribe(...)`. It does **not** wait for the capture thread's native stop/release; those finish in parallel. `AsrClient` leaves a fully-consumed successful response on the HTTP keep-alive pool for reuse.
5. HTTP flow: `POST {ASR endpoint}` with `Authorization: Bearer <key>`, `Content-Type: multipart/form-data; boundary=...`, body field `file` (`filename="speech.wav"`, `Content-Type: audio/wav`), 20 s connect / 120 s read timeout, response limited to 1 MiB. Success = non-empty `text` (trimmed), optional `duration_ms`.
6. Event posted to JS: `speechFinal {text,durationMs}` → `submitPrompt(text)` as a normal user message. Failures emit `speechError {code,message}`. Code paths:
   - `permission`, `missing_key`, `audio` (can't open recorder / read error), `no_audio` (no PCM), `too_short` (< 50 ms), `http_<status>`, `timeout`, `network`, `ssl`, `parse`, `error`, `cancelled`.
7. Cancel: `speechCancel(reason)` sets `cancelRequested`, clears `activeSession`, cancels an in-flight upload via `UploadHandle`, and the capture thread releases AudioRecord in its own `finally`. Cancelled sessions emit no final event (except host pause's explicit `cancelled` error).
8. Host pause (`MainActivity.onPause`) cancels any active session and emits `speechError("cancelled")`; JS treats it as a silent reset.

Rationale for ownership: calling `AudioRecord.stop()` from another thread while `read()` is in progress can lose buffered frames (the original “录音时间太短” symptom). Letting the reader finish and drain avoids both the race and lost tail audio. `READ_NON_BLOCKING` also makes cancellation and fallback responsive on devices that start a recorder without delivering frames.

### Settings

1. JS collects API key and base URL; calls `AndroidBridge.saveSettings(payloadJson)`; never reads the key back.
2. `SettingsRepository.normalizeBaseUrl`: requires `https://` except `localhost`/`127.0.0.1`/`10.0.2.2`; rejects userinfo/query/fragment; trims trailing slash and `/chat/completions` or `/models` suffix. Default base: `https://api.deepseek.com`.
3. `SecureStore` creates/loads an AES-256-GCM key in AndroidKeyStore, stores Base64 ciphertext + IV in `SharedPreferences("deepseek_voice_lite_prefs")` (`api_key_ciphertext`, `api_key_iv`); the base URL is `api_base`.
4. `snapshot()` returns `{hasKey, keyHint, baseUrl}` only. `keyHint` is like `sk-••••••••1234`.
5. `startTest(requestId, rawKey, baseUrl)` calls `GET {base}/models` and emits `settingsTestResult`.

## JS ↔ native protocol

`window.AndroidBridge` methods (defined in `WebBridge.java`):

| Method | Purpose |
| --- | --- |
| `getBootstrap()`, `getRuntimeStatus()` | Initial settings/mic snapshot, runtime permission refresh |
| `saveSettings(payloadJson)`, `startTest(requestId, rawKey, baseUrl)` | Persist config; test `/models` |
| `startChat(requestId, messagesJson, thinking, webSearch)`, `cancelChat(requestId)` | SSE chat and cancellation; search flag selects `deepseek-flash` + `deepseek_web_search` |
| `speechStart()`, `speechStop()`, `speechCancel(reason)` | Hold-to-talk lifecycle |
| `requestMicPermission()`, `openAppSettings()`, `openSpeechSettings()` | Permission helpers |
| `copyText(text)`, `shareText(text)`, `openUrl(url)` | WebView-safe clipboard/share/external link |
| `haptic(kind)` | Native one-shot `Vibrator` haptic bridge; JS calls it only on press and release, native disables WebView haptics and coalesces calls within 80 ms |

Native → JS events, delivered via `window.__native.handle(event, data)`:

| Event | Payload |
| --- | --- |
| `chatDelta` | `{requestId, kind, text}` |
| `chatSearch` | `{requestId, phase:"started" / "completed" / "citations", step?, kind?, actionType?, queries?, url?, status?, sources?, page?, errorCode?, citations?}` |
| `chatDone` | `{requestId, finishReason}` |
| `chatError` | `{requestId, code, message}` |
| `speechFinal` | `{text, durationMs}` |
| `speechError` | `{code, message}` |
| `speechPartial` | Reserved / mock-only streaming transcript (not emitted by native ASR) |
| `micPermission` | `{granted, speechAvailable}` |
| `settingsTestResult` | test result / error |
| `hostResume` | app resumed |

All events are posted to the UI thread with `webView.post(...)` and `evaluateJavascript`, guarded by a `destroyed` flag.

## Storage

| Location | Key / file | Content |
| --- | --- | --- |
| WebView localStorage | `dsw.voice.chats.v1` | Array of conversations: `{id,title,createdAt,updatedAt,messages:[...]}`; max 60 conversations, 200 messages each |
| WebView localStorage | `dsw.voice.prefs.v1` | `{thinking, askedMic, webSearch}` |
| SharedPreferences | `deepseek_voice_lite_prefs` | `api_base`, `api_key_ciphertext`, `api_key_iv` (ciphertext/IV only, no plaintext key) |
| Android Keystore | app-generated AES key | decrypts API key; non-exportable |
| Memory only | PCM buffer | released when session ends; never written to disk |

`allowBackup=false` prevents encrypted preferences from being restored to another device without the corresponding Keystore key. Release builds disable cleartext traffic and WebView debugging; only the `-DebugBuild` flavor allows HTTP and DevTools for local testing.

## Build pipeline

`scripts/build-apk.ps1` is a self-contained Windows PowerShell build (no Gradle, no Maven):

1. Validate tool paths from `ANDROID_HOME` (build-tools 35.0.0, platforms android-35) and `JAVA_HOME` (javac, jar, keytool).
2. `aapt2 compile` app resources (values, drawables, mipmaps) and `aapt2 link` with the manifest and `android.jar` → resource APK.
3. Flatten every file in `web/` as `assets/web/...`; copy `res/raw` if any; create a deterministic assets zip; add to APK with `jar`/zip handling.
4. `javac --release 8` all Java under `app/src`, then `d8 --release` → `classes.dex`.
5. Package classes.dex into APK, `zipalign -f -p 4`, `apksigner sign` (v2+v3), then `apksigner verify`.
6. Publish `dist/DeepSeek-Voice-Lite-v<versionName>.apk` (or `dist/debug/DeepSeek-Voice-Lite-debug.apk`) and print size/SHA-256.

Signing: no keystore is committed. On first build the script creates `signing/deepseek-voice-lite.jks` locally with `keytool` (alias `deepseekvoice`) and signs with it. Because the released APK is signed with the author's own key, locally built APKs have a different signature and cannot update the released APK in place. `signing/` is gitignored; do not commit it.

Version numbers are at the top of `scripts/build-apk.ps1`: `$versionCode = 6`, `$versionName = '1.1.4'`.

Debug builds are `debuggable` and allow cleartext to loopback; they are only for local E2E testing. Release disables WebView debugging and cleartext.

## Test strategy

| Layer | Tool | What it verifies |
| --- | --- | --- |
| Web UI | `tests/ui.test.cjs` (Playwright core, headless Chrome, 390×844 @2x, mobile/touch) | Dark home/default voice, text mode editing/sending, pending text after settings, hold/cancel/send, permission flow, specific speech/API errors, DeepThink/Markdown/sanitization, web search toggle/request flags/live status/citations/persistence, stop, retry, history, 320×640, haptic call count (exactly press+release), and streaming scroll (stays at answer start while output grows) |
| Speech UI protocol | `tests/mock-bridge.cjs` | Deterministic fake `AndroidBridge` events for UI-only runs; counts speechStart/Stop/Cancel and haptic calls |
| Native ASR upload | `tests/asr-client-test/.../AsrClientIntegrationTest.java` on JVM + `tests/mock-api-server.cjs` | Real HTTP multipart upload using production `AsrClient`/`HttpErrors`; mock validates WAV (PCM format, mono, 16 kHz, 16-bit, duration), 401/400 friendly messages, cancel handle |
| Android E2E | `tests/emulator.e2e.cjs` + `tests/cdp-client.cjs` | Real Debug APK WebView over DevTools: bootstrap, `/models` test, Keystore save (no plaintext in shared prefs/localStorage), touch hold/listening UI, text insertion + real SSE, history + hardware back key; no-PCM emulator falls back to asserting the friendly error |
| Build/signature | `scripts/build-apk.ps1`, `aapt2 dump badging`, `apksigner verify` | Parseable APK, minSdk/targetSdk/versionName/versionCode, v2+v3 signature |

Test boundaries and known gaps are documented in README (“验证与状态”). The most important missing validation is real-device microphone capture: the author's headless Android emulator returns no PCM frames at all. PRs and issue reports with physical-device results are very welcome.

## Extending the app

- **New native to JS event**: emit from `WebBridge.emit(event, JSONObject)` and add a case in `window.__native.handle` in `web/app.js`.
- **New API endpoint**: add a native method on `WebBridge` with a `requestId`-scoped callback; never send the API key back to JS; reuse `HttpErrors.message`.
- **New capture configuration**: append `{source, sampleRate}` to `CONFIGS` in `SpeechController`; keep the actual rate in `session.sampleRate` so the WAV header stays consistent. Prefer 50 ms chunks and `READ_NON_BLOCKING`.
- **New UI feature**: no bundler is used; edit `web/index.html`, `styles.css`, `app.js` directly. Keep Markdown rendering through marked + DOMPurify and keep external links delegated to `openUrl`.
- **New third-party asset**: add its license to `licenses/` and list it in `THIRD_PARTY_NOTICES.md`; keep assets vendored locally (no CDN).

## Security model and non-goals

- The app is a local-only front-end with no project-operated server, account or analytics.
- API key confidentiality is enforced by native boundary + Android Keystore. Debug logs and JS state never contain the plaintext key. A compromised device/OS or a malicious debug build is outside the threat model.
- Audio is sent to the user-configured HTTPS API endpoint for transcription, and chat messages are sent to the chat endpoint. This is inherent to calling the API; nothing is sent elsewhere.
- The app is not affiliated with DeepSeek; it does not bypass official rate limits, billing, authentication or access controls.
- It is not an official DeepSeek client and does not implement official-only features such as account login, file upload, voice calls or TTS. Web search only declares DeepSeek's server-side tool when the user enables it; it does not bypass rate limits or billing.
