/**
 * Minimal Chrome DevTools Protocol client for the app's real WebView.
 * Used by the emulator end-to-end check; no test dependency is bundled in the APK.
 */
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.resolve(__dirname, "..");
const SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(ROOT, ".tools", "android-sdk");
const ADB = process.env.ADB_PATH || path.join(SDK, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb");

function adbEnv() {
  const tmp = process.env.DSW_TEST_TMP || path.join(ROOT, ".tools", "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  return {
    ...process.env,
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
  };
}

function adb(args, options) {
  return execFileSync(ADB, args, { env: adbEnv(), encoding: options && options.buffer ? "buffer" : "utf8", maxBuffer: 32 * 1024 * 1024 });
}

async function connect(port) {
  const debuggingPort = port || 9222;
  const targets = await (await fetch("http://127.0.0.1:" + debuggingPort + "/json/list")).json();
  const target = targets.find((item) => item.url && item.url.includes("index.html"));
  if (!target) throw new Error("No app WebView target found on port " + debuggingPort);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  const problems = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      problems.push("EXCEPTION " + JSON.stringify(message.params.exceptionDetails && message.params.exceptionDetails.text || message.params));
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      problems.push("CONSOLE_ERROR " + message.params.args.map((arg) => arg.value || arg.description || "").join(" "));
    }
  };
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error("Evaluation failed: " + JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send("Runtime.enable");
  await send("Log.enable");
  return { send, evaluate, problems, close: () => ws.close(), target };
}

async function waitFor(check, timeoutMs, label, intervalMs) {
  const deadline = Date.now() + (timeoutMs || 10000);
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs || 120));
  }
  throw new Error("Timed out waiting for " + (label || "condition") + (lastError ? ": " + lastError.message : ""));
}

function deviceScreenshot(name) {
  const remote = "/sdcard/" + name + ".png";
  adb(["shell", "screencap", "-p", remote]);
  const local = path.join(ROOT, "artifacts", name + ".png");
  adb(["pull", remote, local]);
  return local;
}

module.exports = { ROOT, ADB, adb, adbEnv, connect, waitFor, deviceScreenshot };
