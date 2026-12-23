# Contributing to DeepSeek Voice Lite

Thanks for considering a contribution! This is an unofficial, independent open-source Android client for the DeepSeek API. Issues, real-device feedback, docs fixes and pull requests are all welcome — in 中文 or English.

## Ways to help

- 🐛 **Report a bug** with a minimal reproduction.
- 📱 **Test on your phone** (especially microphone capture on different OEM ROMs) and tell us the result. This is currently the most valuable contribution.
- 🎨 **Improve UI / accessibility / English copy**.
- 📝 **Improve docs, screenshots or build scripts**.
- ⭐ **Star the repository** and share it with others who use DeepSeek API.

## Reporting a voice problem

Voice capture is the hardest part to get right across Android devices. Please include:

1. Phone model (e.g. Xiaomi 14), ROM and Android version (e.g. HyperOS 2 / Android 15).
2. App version from Settings or the APK filename.
3. The **exact** message shown (e.g. “没有录到声音…”, “录音太短…”, “无法启动麦克风…”).
4. Whether microphone permission is granted, and whether another app is using the microphone.
5. If possible, a logcat filtered to the native capture tag while reproducing:

   ```powershell
   adb logcat -c
   # press and hold the talk button for ~3 seconds, release, wait for the error
   adb logcat -d -s DeepSeekVoice
   ```

   The capture code logs the chosen source/sample rate (`capture config source=… rate=…`) and the collected PCM bytes per session. Do not include your API key or chat content in logs; the tag above does not print them.

6. Whether you are on an emulator. Headless emulators often expose no microphone PCM frames; a physical phone is preferred.

### Known voice status

- v1.1.4 uses a dedicated capture thread, non-blocking reads, an 80 ms post-release drain, automatic fallback across 8 source/rate configurations, early upload while native stop/release finishes, and HTTP keep-alive connection reuse for ASR.
- UI, ASR upload code, Android build, API settings and text flow have automated coverage.
- Real-device microphone sampling has not been validated in the author's environment (the headless Android emulator provides no PCM frames). That is exactly why device reports matter.

## Development setup

### Build the APK

Requirements: Windows PowerShell 5.1+ (PowerShell 7 works too), JDK 21 (`JAVA_HOME`), Android SDK Platform 35 + Build-Tools 35.0.0 (`ANDROID_HOME`). No Gradle, no AndroidX, no Maven.

```powershell
$env:ANDROID_HOME = 'path\to\android-sdk'
$env:JAVA_HOME = 'path\to\jdk-21'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1
```

The script uses `aapt2`, `javac --release 8`, `d8`, `zipalign` and `apksigner`. It generates a local development keystore in `signing/` on first run; that directory is gitignored and must never be committed. The signed release APK is written to `dist/DeepSeek-Voice-Lite-v<version>.apk`.

For a debuggable build with WebView DevTools and cleartext allowed for the local mock API:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1 -DebugBuild
```

### Run the web UI tests

Node.js 22+ and Chrome are required.

```bash
npm install
npm test
```

Set `CHROME_PATH` if Chrome is not in the default Windows location. Tests use `playwright-core` in headless mode, a 390×844 mobile viewport, a DOM-based mock bridge and a local mock API; screenshots go to the gitignored `artifacts/` directory. Currently 14 tests cover dark home/default voice, text mode, pending text without a key, hold/cancel/send, haptics count, permissions, specific speech errors, web search toggle/status/citations/persistence, DeepThink/Markdown, stop, API error/retry, history, a 320px small screen, and streaming scroll behavior (the page stays at the start of the answer instead of chasing output).

### Other test harnesses

- `tests/mock-api-server.cjs` — local HTTP server for chat SSE, `/models` and `/v1/tools/asr` (validates WAV headers and computes duration from PCM bytes). Start with `node tests/mock-api-server.cjs`.
- `tests/asr-client-test/com/deepseekvoice/lite/AsrClientIntegrationTest.java` — compiles the app's production `AsrClient.java` and `HttpErrors.java` on a plain JVM and uploads a generated WAV to the mock server over real HTTP. Needs `org.json:json:20240303` jar on the classpath.
- `tests/emulator.e2e.cjs` + `tests/cdp-client.cjs` — drives the Debug APK's real WebView through Chrome DevTools Protocol. Requires an Android emulator, debug APK installed, WebView debugging forwarded to `127.0.0.1:9222`, mock server reachable via `adb reverse tcp:8787 tcp:8787`, and `ANDROID_HOME` set. The script includes a no-microphone-frames fallback path.

## Pull request checklist

- [ ] I ran `npm test` and pasted the result (or explained why it could not run).
- [ ] If I changed native code, I ran `scripts/build-apk.ps1` successfully and verified the APK signature.
- [ ] I did not commit API keys, real chats, `signing/`, `.tools/`, `artifacts/`, `app/build/` or `node_modules/`.
- [ ] New behavior has a test or a clear manual test description (especially voice on a physical device).
- [ ] UI changes keep the dark minimal design and do not add ads, telemetry, login or cloud storage.
- [ ] I have the right to contribute the code/assets I added; third-party assets have their licenses added to `licenses/` and `THIRD_PARTY_NOTICES.md`.

## Code style

- Keep the native side pure Java 8-compatible (the build targets `--release 8`), no new Android/Java dependencies if avoidable.
- Web UI is plain HTML/CSS/JS with no build step; keep scripts offline (no CDN).
- Match the existing naming/style in the file you are editing; prefer small focused patches.
- Comments should explain why (especially threading, Android audio lifecycle and security decisions).
- Do not weaken the key security model: cleartext keys must not reach JavaScript, localStorage, logs or backups.
- Keep the app unofficial: do not use official DeepSeek logos/names in a way that suggests endorsement; keep the in-app and README disclaimer.

## Legal / licensing

- By contributing you agree that your contributions are licensed under the repository's MIT License.
- Third-party libraries remain under their own licenses; see `THIRD_PARTY_NOTICES.md` and `licenses/`.
- Never upload real users' API keys, audio recordings or chat logs in issues or fixtures.

## Communication

- Use GitHub Issues for bug reports and feature ideas.
- For security-sensitive findings (key handling, unintended network exposure), please avoid posting exploit details publicly before a fix is available; open an issue asking for private contact or use GitHub's private vulnerability reporting if enabled.
