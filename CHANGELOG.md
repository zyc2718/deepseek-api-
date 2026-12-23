# Changelog

All notable changes to DeepSeek Voice Lite. The project is an unofficial Android client and follows a simple semantic versioning scheme.

## v1.1.4 — 2026-12-23

### Changed

- **Faster voice recognition path**: cut the post-release capture drain from 180 ms to 80 ms. The finalizer waits only for a `drained` signal (bounded by 700 ms) and starts building/uploading the WAV immediately while the capture thread's `AudioRecord.stop()/release()` finishes in the background.
- `AsrClient` now leaves a completely consumed successful response on the JVM's HTTP keep-alive pool instead of calling `disconnect()` every time, avoiding a new TCP/TLS handshake for subsequent ASR requests. Error/cancel paths still disconnect.
- **No auto-scroll while an answer streams**: the app scrolls once to the start of the new answer when sending; stream deltas, search status, reasoning panel updates and completion no longer chase the bottom. Manual scrolling and the jump-to-bottom button still work.
- **Haptics**: talk-button feedback now uses an explicit native `Vibrator.vibrate(VibrationEffect.createOneShot(14 ms))` at press and release, disables WebView's built-in touch haptics (`setHapticFeedbackEnabled(false)`), and coalesces duplicate calls within 80 ms. This removes stacked/double pulses; still exactly one short pulse on press and one on release. Adds the normal `VIBRATE` permission (no runtime prompt).
- UI test suite expanded to 14 tests (new streaming-scroll test). Version bumped to 1.1.4 (versionCode 6). APK rebuilt at 136,214 bytes, SHA-256 `FEBB5A6BB4063D05B7EFE321A0209A910C86A78728BD6BF93618E12DBE853C36`, verified with v2+v3 signatures.
- Host ASR integration tests re-run after the keep-alive change: WAV multipart upload, 401, 400 and cancel all still pass.

## v1.1.3 — 2026-12-22

### Added

- **Web search toggle** in the composer meta row next to DeepThink. Preference is remembered locally.
- Chat Completions requests can now use DeepSeek's server-side web tools: when search is enabled the app sends `model: deepseek-flash`, `tools: [{"type":"deepseek_web_search"}]` and `thinking: {"type":"enabled"|"disabled"}`. DeepThink off = regular web search with citations; DeepThink on = deep-thinking search. Turning search off restores `deepseek-chat` / `deepseek-reasoner`.
- `ApiClient` parses streaming `server_tool_event` updates and final `annotations`, emitting a new `chatSearch` event to the WebView.
- Assistant messages now display live “正在联网搜索：…” status, “已联网搜索 · N 个来源”, and a clickable source list. Sources are de-duplicated, non-http(s) URLs are rejected, and they are saved with local history.
- New `/models` mock entry for `deepseek-flash` and extra chat mock logging for `tools` and `thinking`.

### Changed

- `WebBridge.startChat` now takes `(requestId, messagesJson, thinking, webSearch)`; JS passes both flags.
- While search is enabled the model label shows `deepseek-flash` and the `(R1)` suffix is hidden because R1 is not the model used for web search.
- UI test suite expanded to 13 tests, including web-search toggle, request flags, live search status, citation filtering/dedup, source click, local persistence, and restoring `deepseek-reasoner`.
- Version bumped to 1.1.3 (versionCode 5). APK rebuilt and verified with v2+v3 signatures.

### Notes

- The web-search request/event format is implemented from the official Web Tools guide; no live DeepSeek API key was available in the build environment, so a real online search call was not executed during development. The UI protocol path is covered by tests and the native core compiles into the release APK.
- Chat history still sends plain assistant text (no `server_tool_calls` / `signature`); source lists remain local display data and previous fetched pages are not rehydrated as hidden context.

## v1.1.2 — 2026-12-22

### Changed

- Rewrote native microphone capture in `SpeechController`:
  - a dedicated capture thread now exclusively owns the complete `AudioRecord` lifecycle (create, read, stop, release);
  - reads use `READ_NON_BLOCKING` and drain the hardware buffer for 180 ms after finger release;
  - when a configuration produces no PCM for 300 ms, automatically tries alternate source/rate combinations: MIC 16 kHz → MIC 44.1 kHz → VOICE_RECOGNITION 16 kHz → VOICE_RECOGNITION 44.1 kHz → DEFAULT 16 kHz → DEFAULT 44.1 kHz → MIC 48 kHz → DEFAULT 48 kHz;
  - once frames arrive, the working configuration is kept for the entire utterance;
  - WAV headers use the actual capture sample rate; PCM is capped at 7.5 MB for high sample rates.
- Empty recordings are never uploaded; a new no-audio message explicitly tells the user to check microphone availability/privacy.
- Only native recording logic changed. UI, text mode, haptics, ASR client and other features are unchanged.
- Version bumped to 1.1.2 (versionCode 4). APK rebuilt and verified with APK Signature Scheme v2 + v3.

## v1.1.1 — 2026-12-22

### Fixed

- Fixed premature `AudioRecord.stop()` on finger release which could truncate the audio buffer and show “录音时间太短”. The capture thread now drains the buffer for ~180 ms before stopping.
- Changed the read chunk from 100 ms to 50 ms and lowered the minimum valid audio to 50 ms.
- Zero-byte recordings now show “没有录到声音…” instead of the misleading “录音时间太短”.

### Changed

- Haptics simplified: exactly one short tick on press and one on release (`HapticFeedbackConstants.KEYBOARD_TAP`). Moving a finger, cancelling, or toggling DeepThink no longer vibrates.
- UI, text mode, ASR flow and other features unchanged. Version 1.1.1 (versionCode 3).

## v1.1.0 — 2026-12-22

### Added

- Text input mode, toggled from the keyboard icon next to the talk button. Multi-line composer with auto-grow, Enter to send, Shift+Enter for newline, stop button during generation.
- Dedicated outgoing-voice ASR using the official DeepSeek endpoint `POST /v1/tools/asr`, replacing Android's system `SpeechRecognizer` and removing the dependency on Google speech services. The same DeepSeek API key is reused; audio is uploaded as 16 kHz/16-bit mono PCM WAV in a multipart `file` field.
- Friendly, specific API errors for ASR and chat (401/402/404/408/413/429/5xx/timeout/network/SSL).
- Dark-theme screenshots and the new `dist/` naming (`DeepSeek-Voice-Lite-v<version>.apk`).
- `AsrClient` extracted as pure Java for host-JVM testing; `HttpErrors` shared across chat and ASR.

### Changed

- Complete black minimal redesign of home, chat, composer, drawer, API settings and modals.
- Removed the “试试这样问” suggestion cards, home hero API card, and the “API 已就绪” chip.
- Home now only shows whale logo, `deepseek` wordmark, one-line hint and composer; a small “连接 DeepSeek API” link appears only when no key is saved.
- Default input mode is voice; text input exists but is hidden until the keyboard toggle is tapped.
- API settings note and disclaimer now correctly state that voice recognition is billed by audio duration.
- Version 1.1.0 (versionCode 2).

## v1.0.0 — initial

### Added

- Single-Activity native Android wrapper around a bundled offline web UI (no Gradle build; aapt2 + javac + d8 + apksigner).
- DeepSeek chat streaming (`deepseek-chat`, `deepseek-reasoner`) over SSE with Markdown rendering and DOMPurify sanitization.
- API key storage encrypted with Android Keystore AES-256-GCM; masked key exposed to the web UI.
- Collapsible DeepThink reasoning panel, copy/share/regenerate/like buttons, local conversation history.
- Hold-to-talk using Android system speech recognition, example suggestion cards, DeepSeek-style light/dark UI.
- PowerShell build script, signing dev keystore, tests and screenshots.
