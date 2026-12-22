# Changelog

All notable changes to DeepSeek Voice Lite. The project is an unofficial Android client and follows a simple semantic versioning scheme.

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
