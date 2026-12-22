/**
 * Real Android emulator end-to-end verification for v1.1.
 *
 * Prerequisites: debug APK installed/running, WebView debugging forwarded on
 * 9222, and tests/mock-api-server.cjs reachable through `adb reverse tcp:8787`.
 * The test uses the real AudioRecord + WAV upload path of SpeechController.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, adb, connect, waitFor, deviceScreenshot } = require("./cdp-client.cjs");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const KEY = "sk-emulator-test-1234";
const BASE = "http://127.0.0.1:8787/v1";
const API_LOG = path.join(ROOT, ".tools", "mock-api.out.log");
const EXPECTED_TRANSCRIPT = "请用三句话解释量子纠缠";

function apiEntries() {
  try {
    return fs.readFileSync(API_LOG, "utf8").split(/\r?\n/).filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  } catch (_) {
    return [];
  }
}

async function click(cdp, selector, index) {
  const ok = await cdp.evaluate(
    `(function(){var nodes=document.querySelectorAll(${JSON.stringify(selector)});var el=nodes[${index || 0}];if(!el)return false;el.click();return true;})()`
  );
  assert.equal(ok, true, "clickable selector " + selector);
}

async function main() {
  const pid = adb(["shell", "pidof", "com.deepseekvoice.lite"]).trim();
  assert.match(pid, /^\d+$/, "app process is running");
  adb(["forward", "tcp:9222", "localabstract:webview_devtools_remote_" + pid]);
  const cdp = await connect(9222);
  const passed = [];
  const record = (name, detail) => {
    passed.push(name);
    console.log("PASS  " + name + (detail ? "  " + detail : ""));
  };

  try {
    const bootstrap = JSON.parse(await cdp.evaluate("AndroidBridge.getBootstrap()"));
    assert.equal(bootstrap.micGranted, true, "microphone permission granted");
    assert.equal(bootstrap.settings.hasKey, false, "fresh install has no API key");
    const home = await cdp.evaluate(`({
      title: document.querySelector('.hero-title').textContent,
      subtitle: document.querySelector('.hero-subtitle').textContent,
      suggestions: document.querySelectorAll('.suggestion-card, #suggestionList, .home-bottom').length,
      voiceHidden: document.getElementById('voiceComposer').hidden,
      textHidden: document.getElementById('textComposer').hidden,
      textInputExists: !!document.getElementById('textInput'),
      bg: getComputedStyle(document.body).backgroundColor,
      mode: document.getElementById('app').dataset.inputMode
    })`);
    assert.equal(home.title, "deepseek");
    assert.equal(home.suggestions, 0);
    assert.equal(home.voiceHidden, false);
    assert.equal(home.textHidden, true);
    assert.equal(home.textInputExists, true);
    assert.equal(home.bg, "rgb(0, 0, 0)");
    assert.equal(home.mode, "voice");
    assert.equal(await cdp.evaluate("document.fonts.check('800 24px Nunito')"), true);
    record("dark minimal home, default voice mode, no suggestion cards", "text input exists but hidden");

    // API settings: real Keystore save + /models test.
    await click(cdp, "#apiSetupCard");
    await waitFor(() => cdp.evaluate("document.getElementById('settingsView').classList.contains('is-open')"), 3000, "settings opens");
    await sleep(500);
    await cdp.evaluate(`(function(){
      var k=document.getElementById('apiKeyInput'); k.value=${JSON.stringify(KEY)}; k.dispatchEvent(new Event('input',{bubbles:true}));
      var b=document.getElementById('baseUrlInput'); b.value=${JSON.stringify(BASE)}; b.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await click(cdp, "#testBtn");
    await waitFor(() => cdp.evaluate("document.querySelector('.test-result.is-success')!==null"), 8000, "native /models test succeeds");
    assert.match(await cdp.evaluate("document.getElementById('testResult').innerText"), /deepseek-reasoner/);
    deviceScreenshot("device-v11-settings");
    await click(cdp, "#saveBtn");
    await waitFor(() => cdp.evaluate("!document.getElementById('settingsView').classList.contains('is-open')"), 3000, "settings closes");
    await sleep(250);
    const saved = JSON.parse(await cdp.evaluate("AndroidBridge.getBootstrap()"));
    assert.equal(saved.settings.hasKey, true);
    assert.equal(saved.settings.keyHint, "sk-••••••••1234");
    assert.equal(saved.settings.baseUrl, BASE);
    assert.equal(await cdp.evaluate("document.body.innerText.includes(" + JSON.stringify(KEY) + ")"), false);
    assert.equal(await cdp.evaluate("JSON.stringify(localStorage).includes(" + JSON.stringify(KEY) + ")"), false);
    const prefsXml = adb(["shell", "run-as", "com.deepseekvoice.lite", "cat", "shared_prefs/deepseek_voice_lite_prefs.xml"]);
    assert.equal(prefsXml.includes(KEY), false);
    assert.match(prefsXml, /api_key_ciphertext/);
    assert.match(prefsXml, /api_key_iv/);
    record("settings test + encrypted save", "/models succeeded, Keystore ciphertext only");

    // Real hold-to-talk. On a microphone-capable device this runs
    // AudioRecord -> WAV -> multipart -> /v1/tools/asr -> transcript -> chat.
    // Headless emulators often expose a recording device that never delivers
    // PCM frames; in that case we assert the friendly too-short recovery and
    // keep testing the rest of the app. The exact upload code is covered by
    // tests/asr-client-test on a JVM against the same mock server.
    const talk = await cdp.evaluate("(function(){var r=document.getElementById('talkButton').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: talk.x, y: talk.y, id: 1, radiusX: 2, radiusY: 2, force: 1 }] });
    await sleep(450);
    const holding = await cdp.evaluate("({cls:document.getElementById('talkButton').className,label:document.getElementById('talkLabel').textContent,panel:!document.getElementById('listeningPanel').hidden,kicker:document.getElementById('listeningKicker').textContent})");
    assert.equal(holding.cls, "talk-button is-holding");
    assert.equal(holding.label, "松开 发送");
    assert.equal(holding.panel, true);
    assert.equal(holding.kicker, "正在聆听");
    await sleep(1250);
    deviceScreenshot("device-v11-listening");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(120);
    const recognizing = await cdp.evaluate("({cls:document.getElementById('talkButton').className,label:document.getElementById('talkLabel').textContent})");
    assert.match(recognizing.cls, /is-recognizing/);
    assert.equal(recognizing.label, "正在识别…");
    console.log("VOICE_STATE_AFTER_RELEASE " + JSON.stringify(recognizing));

    const settled = await waitFor(async () => {
      const status = await cdp.evaluate("({bubbles:document.querySelectorAll('.user-bubble').length,cls:document.getElementById('talkButton').className,toast:document.getElementById('toast').textContent,toastVisible:document.getElementById('toast').classList.contains('is-visible')})");
      if (status.bubbles === 1) return { ok: true };
      if (status.cls.includes("is-idle") && status.toastVisible) return { ok: false, toast: status.toast };
      return null;
    }, 22000, "ASR transcript or no-audio recovery", 150);
    let voiceOutcome = "";
    let voiceMode = "asr";
    if (settled.ok) {
      voiceOutcome = await cdp.evaluate("document.querySelector('.user-bubble').innerText");
      assert.equal(voiceOutcome, EXPECTED_TRANSCRIPT);
      await waitFor(() => cdp.evaluate("document.querySelectorAll('.message-row.assistant .msg-actions').length===1 && document.getElementById('talkButton').classList.contains('is-idle')"), 15000, "chat reply after voice transcript completes", 200);
      assert.match(await cdp.evaluate("document.querySelector('.message-row.assistant .markdown-body').innerText"), /DeepSeek 语音版/);
      let entries = apiEntries();
      const asrEntry = [...entries].reverse().find((entry) => entry.method === "POST" && entry.path === "/v1/tools/asr");
      assert.ok(asrEntry, "native POST /v1/tools/asr received");
      assert.equal(asrEntry.authorization, "Bearer " + KEY);
      assert.ok(asrEntry.wav, "uploaded file is a valid PCM WAV");
      assert.equal(asrEntry.wav.format, 1);
      assert.equal(asrEntry.wav.channels, 1);
      assert.equal(asrEntry.wav.sampleRate, 16000);
      assert.equal(asrEntry.wav.bits, 16);
      assert.ok(asrEntry.wav.durationMs > 500 && asrEntry.wav.durationMs < 3500, "recorded audio duration looks right: " + asrEntry.wav.durationMs + "ms");
      assert.ok(asrEntry.wav.dataBytes > 16000, "PCM payload contains roughly 1-2 seconds of audio");
      const voiceChat = [...entries].reverse().find((entry) => entry.method === "POST" && entry.path === "/v1/chat/completions");
      assert.ok(voiceChat, "chat request after ASR transcript");
      assert.equal(voiceChat.authorization, "Bearer " + KEY);
      assert.equal(voiceChat.messages[0].content, EXPECTED_TRANSCRIPT);
      deviceScreenshot("device-v11-voice-result");
      record("real AudioRecord -> WAV -> DeepSeek ASR upload -> transcript -> chat", "16 kHz/16-bit mono, " + asrEntry.wav.durationMs + "ms, transcript='" + voiceOutcome + "'");
    } else if (settled.toast.includes("录音时间太短")) {
      voiceMode = "mic-no-frames";
      console.log("VOICE_EMULATOR_MIC_UNAVAILABLE " + JSON.stringify(settled));
      const asrLog = apiEntries().filter((entry) => entry.path && entry.path.includes("/tools/asr")).slice(-2);
      console.log("ASR_REQUESTS_DURING_EMULATOR_ATTEMPT " + JSON.stringify(asrLog));
      record("real hold UI + friendly no-audio recovery on this emulator", "emulator delivers no microphone PCM frames; exact upload code covered by host JVM test");
      await sleep(250);
    } else {
      throw new Error("unexpected voice failure toast: " + settled.toast);
    }
    const baseline = await cdp.evaluate("({bubbles:document.querySelectorAll('.user-bubble').length,actions:document.querySelectorAll('.message-row.assistant .msg-actions').length})");

    // Text input mode on device: keyboard toggle, typed draft, send, reply.
    await click(cdp, "#toTextModeBtn");
    await waitFor(() => cdp.evaluate("document.getElementById('textComposer').hidden===false && document.activeElement && document.activeElement.id==='textInput'"), 2000, "text mode focused");
    assert.equal(await cdp.evaluate("document.getElementById('voiceComposer').hidden"), true);
    await cdp.send("Input.insertText", { text: "这是文字输入测试" });
    const typed = await cdp.evaluate("document.getElementById('textInput').value");
    assert.equal(typed, "这是文字输入测试", "CDP text insertion reached the textarea (real input event)");
    await sleep(200);
    deviceScreenshot("device-v11-text-mode");
    await click(cdp, "#sendButton");
    await waitFor(() => cdp.evaluate("document.querySelectorAll('.user-bubble').length===" + (baseline.bubbles + 1)), 3000, "new user bubble from text input appears");
    assert.equal(await cdp.evaluate("document.querySelectorAll('.user-bubble')[document.querySelectorAll('.user-bubble').length-1].innerText"), "这是文字输入测试");
    assert.equal(await cdp.evaluate("document.getElementById('textInput').value"), "");
    await waitFor(() => cdp.evaluate("document.querySelectorAll('.message-row.assistant .msg-actions').length===" + (baseline.actions + 1) + " && document.getElementById('talkButton').classList.contains('is-idle')"), 15000, "reply to typed message completes", 200);
    const entries = apiEntries();
    const textChat = [...entries].reverse().find((entry) => entry.method === "POST" && entry.path === "/v1/chat/completions");
    assert.equal(textChat.messages.at(-1).content, "这是文字输入测试");
    deviceScreenshot("device-v11-text-reply");
    record("text input mode on device", "textarea receives typed text, send button works, reply completes");

    // History drawer + real Activity.onBackPressed.
    await click(cdp, "#menuBtn");
    await waitFor(() => cdp.evaluate("document.getElementById('drawer').classList.contains('is-open')"), 2500, "drawer opens");
    await sleep(380);
    assert.equal(await cdp.evaluate("document.querySelectorAll('.history-item').length"), 1);
    deviceScreenshot("device-v11-drawer");
    adb(["shell", "input", "keyevent", "KEYCODE_BACK"]);
    await waitFor(() => cdp.evaluate("!document.getElementById('drawer').classList.contains('is-open')"), 3000, "hardware back closes drawer");
    assert.match(adb(["shell", "dumpsys", "window"]).split(/\r?\n/).find((line) => line.includes("mCurrentFocus=")) || "", /com\.deepseekvoice\.lite\/com\.deepseekvoice\.lite\.MainActivity/);
    record("history + hardware back", "one local conversation, back closes drawer without leaving the Activity");

    const logcat = adb(["logcat", "-d", "-t", "1600"]);
    const fatal = logcat.split(/\r?\n/).filter((line) => /FATAL EXCEPTION|AndroidRuntime:.*com\.deepseekvoice\.lite/.test(line));
    assert.deepEqual(fatal, [], "no native crash during E2E");
    assert.deepEqual(cdp.problems, [], "no JS exceptions or console errors in the real WebView");
    console.log("\nEMULATOR E2E PASSED: " + passed.length + " groups");
    console.log(JSON.stringify({ passed, voiceMode, voiceOutcome }, null, 2));
  } finally {
    cdp.close();
  }
}

main().catch((error) => {
  console.error("EMULATOR E2E FAILED");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
