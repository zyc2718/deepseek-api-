# DeepSeek Voice Lite (unofficial)

**Hold to talk · switch to text · pure black UI · native Android · under 130 KB**

No Google speech services · no analytics · API key encrypted on-device · open source

[![GitHub stars](https://img.shields.io/github/stars/zyc2718/deepseek-api-?style=social)](https://github.com/zyc2718/deepseek-api-/stargazers)
[![Latest release](https://img.shields.io/github/v/release/zyc2718/deepseek-api-?color=4D6BFE)](https://github.com/zyc2718/deepseek-api-/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
[![Android](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)](dist/DeepSeek-Voice-Lite-v1.1.4.apk)
[![APK](https://img.shields.io/badge/APK-133%20KB-4D6BFE)](dist/DeepSeek-Voice-Lite-v1.1.4.apk)

[Download APK](dist/DeepSeek-Voice-Lite-v1.1.4.apk) · [中文说明](README.md) · [Architecture](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

![Home](docs/screenshots/home.png)

> **Unofficial project.** This is an independent open-source client, not affiliated with, endorsed by, or derived from the official DeepSeek APK. “DeepSeek” and its whale logo are trademarks of their owner and are used only to identify the API and visual style this project targets.

## Why you might like it

- **Voice-first**: the big hold-to-talk button is the default. A keyboard button switches to a multi-line text composer; text mode is hidden until needed.
- **Official DeepSeek speech-to-text, no Google dependency**: on release, the recording is wrapped as PCM WAV and uploaded to `POST https://api.deepseek.com/v1/tools/asr` with your DeepSeek API key. No `SpeechRecognizer`, no Play Services, no “no match” from a missing system recognizer.
- **Faster voice turnaround (v1.1.4)**: the post-release drain is cut from 180 ms to 80 ms; uploading starts as soon as PCM is ready without waiting for slow `AudioRecord.stop()/release()`, and ASR requests reuse a keep-alive HTTP connection (no fresh TCP/TLS handshake each time). Cloud recognition time and network round-trip remain outside the client's control.
- **Stable reading position**: sending a message scrolls once to the start of the new answer. Growing output, search status updates, reasoning panels and completion never auto-chase the bottom; use the manual jump-to-bottom button or scroll yourself.
- **Quiet by design**: a black minimal home screen — just the whale, the wordmark, one hint and the composer. No “Try asking” cards, no API-ready chips, no ads, no analytics.
- **DeepThink**: toggle `deepseek-reasoner`, see a collapsible reasoning panel, stream Markdown answers safely rendered through marked + DOMPurify.
- **Web search**: toggle “联网搜索” next to DeepThink. It switches to `deepseek-flash` and declares DeepSeek's server-side `deepseek_web_search` tool: non-thinking mode gives web search with citations; thinking enabled gives deep-thinking search. The app shows live search status and clickable, de-duplicated source lists that persist with local history.
- **Tiny**: pure Java + system WebView, no `.so`, no ABI split. About **132 KB**. Build with raw Android SDK tools (`aapt2`, `javac`, `d8`, `apksigner`) — no Gradle, no Maven.
- **Private**: API key encrypted with Android Keystore AES-256-GCM and never exposed to JavaScript; chat history only in local storage; no backend, no account, no telemetry.

| Text mode | Listening | DeepThink + Markdown |
| --- | --- | --- |
| ![Text mode](docs/screenshots/text-mode.png) | ![Listening](docs/screenshots/listening.png) | ![DeepThink](docs/screenshots/thinking.png) |

| API settings | History | Dark home |
| --- | --- | --- |
| ![API settings](docs/screenshots/settings.png) | ![History](docs/screenshots/drawer.png) | ![Home](docs/screenshots/home.png) |

![Web search with citations](docs/screenshots/search.png)

## Install

- **Latest APK (v1.1.4, versionCode 6)**: [`dist/DeepSeek-Voice-Lite-v1.1.4.apk`](dist/DeepSeek-Voice-Lite-v1.1.4.apk)
- **Size**: 136,214 bytes (~133 KB)
- **SHA-256**: `FEBB5A6BB4063D05B7EFE321A0209A910C86A78728BD6BF93618E12DBE853C36`
- **Requires**: Android 8.0+ (minSdk 26), targetSdk 35
- **Signing**: APK Signature Scheme v2 + v3
- **Permissions**: `INTERNET`, `RECORD_AUDIO`, `VIBRATE`

Sideload the APK, allow installing unknown apps, grant microphone access on first use. Then open **API Settings**, paste your own [DeepSeek API key](https://platform.deepseek.com/api_keys), optionally tap **Test connection**, and **Save**. API usage and ASR audio-duration billing go to your DeepSeek account. The default API base is `https://api.deepseek.com`.

The same APK is also attached to [GitHub Releases](https://github.com/zyc2718/deepseek-api-/releases/latest).

## Quick start

1. Open the app. The home screen opens in **voice mode** by default (black screen, whale, `deepseek`, composer).
2. Configure the API key from the menu → API Settings. A small “连接 DeepSeek API” capsule appears on the home screen when no key is saved.
3. **Hold the big button** to speak; the button turns blue and shows “松开 发送” with a listening panel. Slide up to cancel (red “松开 取消”). Release to upload; after “正在识别…” the transcript is sent automatically as a user message.
4. Tap the **keyboard icon** to switch to text input. Enter sends, `Shift+Enter` inserts a newline; the mic icon switches back.
5. Toggle **深度思考 (R1)** to use `deepseek-reasoner`; reasoning appears in a collapsible panel.
6. Toggle **联网搜索** next to it: the model label becomes `deepseek-flash`; keep DeepThink on for deep-thinking search or off for regular web search. Answers show search status and a clickable source list. Turning search off restores the original chat models.
7. History lives in the side drawer, grouped by day, locally on device.

Haptics (v1.1.4): a single native `Vibrator` one-shot (14 ms) per boundary, with WebView haptics disabled and duplicate calls within 80 ms coalesced — exactly one short pulse on press and one on release; moving/sliding/cancelling or toggling modes does not vibrate. The normal `VIBRATE` permission is added.

## How voice works

```
hold talk
  → AudioRecord (mono, 16-bit PCM; MIC@16 kHz first, automatic fallback configs if no frames)
  → on release the capture thread drains the buffer for ~80 ms; PCM is uploaded immediately while native stop()/release() finishes in the background
  → RIFF/WAVE header built in memory (no audio files kept)
  → multipart/form-data, field `file`, filename `speech.wav`
  → POST {api}/v1/tools/asr  Authorization: Bearer <your key>
  → JSON {request_id, text, duration_ms} → transcript auto-sent as a chat message
slide up / app background
  → cancel capture, drop buffer, disconnect an in-flight upload
```

The official API is documented at [DeepSeek Speech Recognition](https://api-docs.deepseek.com/zh-cn/guides/asr/). Web search uses the official [Web Tools guide](https://api-docs.deepseek.com/guides/web_tools/): the client declares `deepseek_web_search` and all searching/fetching happens server-side. With thinking disabled this is regular web search with citations; with thinking enabled it becomes deep-thinking search. Server tools are not billed per the guide — only model token usage is (refer to official pricing). It takes a whole audio file (WAV PCM 16-bit or Ogg Opus; ≤120 s, ≤8 MiB) and returns the full text — **no streaming partial transcripts**. That is why no live text is shown while recording. Chinese, Cantonese, English and 20+ other languages are auto-detected. Billing is by audio duration (the docs list ¥0.78/hour, currently ¥0.39/hour promotional — refer to the official page).

Custom base URLs must support both `/chat/completions` and `/v1/tools/asr` (the app derives the ASR URL accordingly). Text mode still works with chat-only gateways.

### Audio capture hardening (v1.1.2)

- The capture thread exclusively creates, reads, stops and releases `AudioRecord`, avoiding cross-thread stop races.
- `READ_NON_BLOCKING` reads; an 80 ms post-release drain keeps the tail; minimum valid audio is 50 ms. The finalizer starts the ASR upload as soon as the drain is complete, without waiting for AudioRecord.stop()/release(); ASR keeps HTTP connections alive for reuse.
- If no PCM frames arrive within 300 ms, it tries up to eight source/rate combinations (MIC / VOICE_RECOGNITION / DEFAULT at 16, 44.1 and 48 kHz). Once data arrives, that configuration is kept for the whole utterance and the WAV header uses the real rate.
- No PCM → no upload; the app shows a specific message instead of pretending recognition happened.

> **Honest status:** UI flows, the ASR upload code and the Android build are tested, but the author's headless Android emulator provides **no microphone PCM frames**. Real-device microphone capture could not be validated in the author's environment and is still being hardened. If you hit an issue, please open an issue with your phone model, ROM/Android version, exact toast text and `adb logcat -s DeepSeekVoice`. Web-search request/event handling follows the official Web Tools documentation; the build environment had no user API key available for a live online API call.

## API mapping

| Purpose | Request |
| --- | --- |
| Test connection | `GET {base}/models` |
| Chat | `POST {base}/chat/completions` with `stream: true`; models `deepseek-chat`, `deepseek-reasoner` |
| Speech-to-text | `POST {base}/v1/tools/asr` (or `{base}/tools/asr` if base ends with `/v1`), multipart field `file` |
| Web search | `POST {base}/chat/completions` with `model: deepseek-flash`, `tools: [{"type":"deepseek_web_search"}]`, `thinking: {"type":"enabled"\|"disabled"}`, `stream: true` |

Native `HttpURLConnection` handles SSE and uploads; no OkHttp/Retrofit. Errors have friendly Chinese messages for 400/401/402/403/404/408/413/422/429/5xx, timeouts, network and TLS failures.

## Security & privacy

- The API key is encrypted with an Android Keystore AES-256-GCM key and stored as ciphertext + IV in app-private preferences. JavaScript only sees `hasKey` and a masked hint (`sk-••••••••1234`).
- Release: `allowBackup=false`, cleartext traffic disabled, WebView debugging disabled, non-debuggable. Debug builds allow loopback HTTP + DevTools only for tests.
- Audio PCM exists only in memory, is uploaded directly to the configured API base, and is not written to storage. Chats stay in local WebView `localStorage` (max 60 conversations, 200 messages each; latest 40 messages sent as context).
- No backend, no accounts, no ads, no analytics, no third-party network SDK.

## Build from source

Requirements: Windows PowerShell 5.1+ or PowerShell 7, JDK 21 (`JAVA_HOME`), Android SDK Platform 35 + Build-Tools 35.0.0 (`ANDROID_HOME`). No Gradle.

```powershell
git clone https://github.com/zyc2718/deepseek-api-.git
cd deepseek-api-
$env:ANDROID_HOME = 'path\to\android-sdk'
$env:JAVA_HOME = 'path\to\jdk-21'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1
# optional debug build (WebView DevTools + loopback cleartext):
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1 -DebugBuild
```

Outputs: `dist/DeepSeek-Voice-Lite-v1.1.4.apk` (or `dist/debug/DeepSeek-Voice-Lite-debug.apk`) plus size/SHA-256.

**Signing:** the repository does not contain the release keystore (`signing/` is gitignored). On first build the script generates a local development key with `keytool`. That new signature differs from the published APK signer, so locally built APKs cannot update the released APK in place (uninstall first). Never commit private keys or `signing/`.

To keep a stable signature for your own builds, set `DSW_KEYSTORE`, `DSW_KEYSTORE_PASSWORD`, `DSW_KEY_ALIAS` and `DSW_KEY_PASSWORD` before running the script. These values are never written into the repository or APK logs.

### Tests

```bash
npm install
npm test
```

- `tests/ui.test.cjs`: 14 Playwright-core UI tests (headless Chrome, 390×844 @2x mobile viewport): dark home/default voice, text composer, pending prompt without a key, hold/slide-cancel/send, haptic counts, mic permission flow, specific speech errors, DeepThink/Markdown/HTML sanitization, stop generation, API error/retry, history, 320px small screen, web search, and streaming scroll — a long answer is sent, scrolls once to its start, then stays put while output grows and after completion; the manual jump-to-bottom button appears. Set `CHROME_PATH` if Chrome is elsewhere. Screenshots go to gitignored `artifacts/`.
- `tests/mock-bridge.cjs`, `tests/mock-api-server.cjs`: deterministic JS bridge mock and local HTTP server for `/models`, streaming chat, and `/v1/tools/asr` (validates WAV headers, duration, auth and multipart; 401/400 paths).
- `tests/asr-client-test/com/deepseekvoice/lite/AsrClientIntegrationTest.java`: compiles the production `AsrClient`/`HttpErrors` on a JVM and performs real HTTP uploads against the mock server — 4 assertions pass.
- `tests/emulator.e2e.cjs` + `tests/cdp-client.cjs`: Android 15 AOSP emulator E2E via WebView DevTools, real touch holds, encrypted key check, text input through real streaming backend, history and hardware back. The emulator has no PCM frames, so it asserts the friendly no-audio path instead.

Detailed test results, architecture, protocol tables and design rationale: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the “验证与状态” section of the [Chinese README](README.md).

## Known limitations

- Real-device microphone capture is not yet verified by the author; audio compatibility across OEM ROMs is the main ongoing work.
- Voice latency is mostly DeepSeek ASR/network response time; the client-side waiting has been reduced (~80 ms drain, upload overlaps native stop/release, HTTP keep-alive) but cloud recognition cannot be sped up by the app.
- ASR is billed by DeepSeek by audio duration; chat is billed by tokens. This project provides no free quota.
- Custom gateways must support the ASR endpoint in addition to Chat Completions.
- Each launch starts in voice mode; switching to text persists for the current process only.
- Web search requires the official `deepseek-flash` model and `deepseek_web_search` server tool; custom gateways must support them. If a gateway does not, simply turn the search toggle off.
- Chat history is sent as plain text, without `server_tool_calls`/`signature`; earlier fetched pages are not rehydrated as hidden context (answers and source lists are kept, and the model can search again).
- Not a full official client: no file/photo upload, voice calls, TTS, account sync or theme switching.
- Local history caps: 60 conversations, 200 messages each; 40 latest messages sent as context; like/dislike is local-only.
- UI copy is Chinese; ASR language detection is automatic.

## Roadmap

- [ ] Real-device audio capture matrix across OEM ROMs
- [ ] Copyable capture diagnostics and a microphone self-test
- [ ] English UI / UI language switch
- [ ] Reply read-aloud (TTS)
- [ ] Richer source cards and multi-turn search-context improvements
- [ ] Optional light theme
- [ ] GitHub Actions build/release pipeline
- [ ] Better accessibility labels and keyboard navigation

Ideas and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## ⭐ Support the project

If this quiet, tiny voice-first client is what you wanted, please **star the repository** — it is the easiest way to help more DeepSeek API users find it.

1. [⭐ Star this repo](https://github.com/zyc2718/deepseek-api-/stargazers)
2. Share it with someone who uses the DeepSeek API.
3. Open an issue with your phone's voice-capture result or suggest a concrete improvement.

## License & disclaimer

- Code: [MIT License](LICENSE). Third-party components remain under their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `licenses/`.
- Included third-party pieces: marked 18.4.2 (MIT), DOMPurify 3.5.2 (MPL-2.0 OR Apache-2.0, used here as Apache-2.0), Nunito 800 Latin subset (SIL OFL 1.1), whale path from Simple Icons (CC0-1.0; trademark rights remain with their owner).
- Unofficial project, not affiliated with or endorsed by DeepSeek. When using the app you must also follow DeepSeek's terms and billing rules.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=zyc2718/deepseek-api-&type=Date)](https://star-history.com/#zyc2718/deepseek-api-&Date)

<div align="center">

**Made with ❤️ for people who just want to talk to DeepSeek.**

[⭐ Star](https://github.com/zyc2718/deepseek-api-/stargazers) · [🐛 Issues](https://github.com/zyc2718/deepseek-api-/issues) · [🍴 Fork](https://github.com/zyc2718/deepseek-api-/forks)

</div>
