/**
 * A faithful in-browser stand-in for the Android Java bridge, used by the
 * headless Chrome UI tests. It is never shipped in the APK.
 */
function installMock(config) {
  const cfg = config || {};
  const responses = cfg.chatChunks || [
    { kind: "content", text: "你好！我是 DeepSeek，很高兴和你聊天。\n\n你可以继续按住说话，我会认真听。", delay: 20 },
  ];
  let requestSeed = 0;
  const mock = {
    settings: {
      hasKey: !!cfg.hasKey,
      keyHint: cfg.hasKey ? (cfg.keyHint || "sk-••••••••7f3a") : "",
      baseUrl: cfg.baseUrl || "https://api.deepseek.com",
    },
    runtime: {
      micGranted: cfg.micGranted !== false,
      speechAvailable: cfg.speechAvailable !== false,
      sdkInt: 35,
    },
    speech: { active: false, startedAt: 0, partialTimers: [], stopTimer: null },
    chatCalls: [],
    testCalls: [],
    copied: [],
    shared: [],
    openedUrls: [],
    hapticCalls: [],
    speechEvents: [],
    appSettingsOpened: 0,
    speechSettingsOpened: 0,
    activeChatId: null,
    cancelledChatIds: new Set(),
    timers: new Set(),
    emit(event, data, delay) {
      const fire = () => {
        if (window.__native && typeof window.__native.handle === "function") {
          window.__native.handle(event, JSON.parse(JSON.stringify(data || {})));
        }
      };
      if (delay) {
        const timer = setTimeout(() => {
          mock.timers.delete(timer);
          fire();
        }, delay);
        mock.timers.add(timer);
      } else {
        fire();
      }
    },
    later(fn, delay) {
      const timer = setTimeout(() => {
        mock.timers.delete(timer);
        fn();
      }, delay);
      mock.timers.add(timer);
      return timer;
    },
    resetSpeech() {
      mock.speech.partialTimers.forEach(clearTimeout);
      mock.speech.partialTimers = [];
      if (mock.speech.stopTimer) clearTimeout(mock.speech.stopTimer);
      mock.speech.stopTimer = null;
      mock.speech.active = false;
    },
    saveSettings(payload) {
      let data;
      try {
        data = JSON.parse(payload || "{}");
      } catch (_) {
        return JSON.stringify({ ok: false, error: "保存设置失败，请重试。" });
      }
      const rawKey = String(data.apiKey || "").trim();
      let base = String(data.baseUrl || "").trim() || "https://api.deepseek.com";
      if (/^bearer\s+/i.test(rawKey)) return JSON.stringify({ ok: false, error: "只需填写 API Key 本身，不要包含 Bearer 前缀。" });
      if (/\s/.test(rawKey)) return JSON.stringify({ ok: false, error: "API Key 中不应包含空格或换行。" });
      let valid = false;
      try {
        const url = new URL(base);
        const isLocal = ["localhost", "127.0.0.1", "10.0.2.2"].includes(url.hostname);
        if ((url.protocol === "https:" || (url.protocol === "http:" && isLocal)) && !url.username && !url.search && !url.hash) valid = true;
      } catch (_) {
        valid = false;
      }
      if (!valid) return JSON.stringify({ ok: false, error: "请输入有效的 API 地址，例如 https://api.deepseek.com" });
      const parsed = new URL(base);
      let path = parsed.pathname.replace(/\/+$/, "");
      if (path.endsWith("/chat/completions")) path = path.slice(0, -"/chat/completions".length);
      if (path.endsWith("/models")) path = path.slice(0, -"/models".length);
      path = path.replace(/\/+$/, "");
      base = parsed.protocol + "//" + parsed.host + path;
      if (data.clearKey) {
        mock.settings.hasKey = false;
        mock.settings.keyHint = "";
      } else if (rawKey) {
        mock.settings.hasKey = true;
        const tail = rawKey.length > 4 ? rawKey.slice(-4) : rawKey;
        mock.settings.keyHint = (rawKey.startsWith("sk-") ? "sk-" : "") + "••••••••" + tail;
      }
      mock.settings.baseUrl = base;
      return JSON.stringify({ ok: true, settings: JSON.parse(JSON.stringify(mock.settings)) });
    },
    startTest(requestId, rawKey, base) {
      mock.testCalls.push({ requestId, rawKey, base });
      const outcome = cfg.testOutcome || "success";
      if (outcome === "hang") return JSON.stringify({ ok: true });
      mock.later(() => {
        if (outcome === "success") {
          mock.emit("settingsTestResult", {
            requestId,
            ok: true,
            message: "连接成功 · 可用模型：deepseek-chat、deepseek-reasoner",
          });
        } else {
          mock.emit("settingsTestResult", {
            requestId,
            ok: false,
            message: outcome === "unauthorized" ? "API Key 无效或已过期，请到 API 设置中检查。" : "网络连接失败，请检查网络后重试。",
          });
        }
      }, cfg.testDelay || 35);
      return JSON.stringify({ ok: true });
    },
    startChat(requestId, messagesJson, thinking, webSearch) {
      let messages = [];
      try {
        messages = JSON.parse(messagesJson || "[]");
      } catch (_) {
        return JSON.stringify({ ok: false, error: "invalid_messages", message: "消息格式有误，请重试。" });
      }
      mock.chatCalls.push({ id: requestId, messages, thinking: !!thinking, webSearch: !!webSearch });
      if (cfg.startChatError) {
        return JSON.stringify({ ok: false, error: cfg.startChatError, message: cfg.startChatErrorMessage || "无法发起请求，请检查 API 设置后重试。" });
      }
      mock.activeChatId = requestId;
      mock.cancelledChatIds.delete(requestId);
      const mode = cfg.chatMode || "auto";
      if (mode === "manual") return JSON.stringify({ ok: true });
      let elapsed = 0;
      const chunks = cfg.chatChunks || responses;
      chunks.forEach((chunk) => {
        elapsed += chunk.delay == null ? 25 : chunk.delay;
        mock.later(() => {
          if (mock.cancelledChatIds.has(requestId)) return;
          mock.emit("chatDelta", { requestId, kind: chunk.kind || "content", text: chunk.text || "" });
        }, elapsed);
      });
      if (mode === "hang") return JSON.stringify({ ok: true });
      if (mode === "error") {
        elapsed += cfg.errorDelay == null ? 60 : cfg.errorDelay;
        mock.later(() => {
          if (mock.cancelledChatIds.has(requestId)) return;
          mock.emit("chatError", {
            requestId,
            code: cfg.errorCode || "http_401",
            message: cfg.errorMessage || "API Key 无效或已过期，请到 API 设置中检查。",
          });
        }, elapsed);
      } else {
        elapsed += cfg.doneDelay == null ? 30 : cfg.doneDelay;
        mock.later(() => {
          if (mock.cancelledChatIds.has(requestId)) return;
          mock.emit("chatDone", { requestId, finishReason: cfg.finishReason || "stop" });
        }, elapsed);
      }
      return JSON.stringify({ ok: true });
    },
    cancelChat(requestId) {
      mock.cancelledChatIds.add(requestId);
      mock.speechEvents.push("cancelChat");
      mock.later(() => {
        mock.emit("chatDone", { requestId, finishReason: "cancelled" });
      }, 25);
    },
    requestMicPermission() {
      mock.later(() => {
        const granted = cfg.micDenyRequest ? false : true;
        mock.runtime.micGranted = granted;
        mock.emit("micPermission", { granted, speechAvailable: mock.runtime.speechAvailable });
      }, 20);
    },
    speechStart() {
      mock.speechEvents.push("start");
      mock.resetSpeech();
      if (cfg.speechStartError) {
        mock.later(() => mock.emit("speechError", cfg.speechStartError, 25));
        return;
      }
      mock.speech.active = true;
      mock.speech.startedAt = Date.now();
      const partials = cfg.partials || (cfg.finalText ? [String(cfg.finalText).slice(0, Math.max(1, Math.ceil(cfg.finalText.length / 2))), cfg.finalText] : []);
      let elapsed = 0;
      partials.forEach((text) => {
        elapsed += 55;
        const timer = setTimeout(() => {
          if (!mock.speech.active) return;
          mock.emit("speechPartial", { text });
        }, elapsed);
        mock.speech.partialTimers.push(timer);
      });
    },
    speechStop() {
      mock.speechEvents.push("stop");
      mock.speech.active = false;
      mock.speech.partialTimers.forEach(clearTimeout);
      mock.speech.partialTimers = [];
      if (cfg.ignoreSpeechStop) return;
      mock.speech.stopTimer = setTimeout(() => {
        mock.speech.stopTimer = null;
        if (cfg.speechStopError) {
          mock.emit("speechError", cfg.speechStopError);
          return;
        }
        mock.emit("speechFinal", { text: cfg.finalText == null ? "帮我写一段简洁的自我介绍" : cfg.finalText });
      }, cfg.finalDelay == null ? 50 : cfg.finalDelay);
    },
    speechCancel(reason) {
      mock.speechEvents.push("cancel:" + reason);
      mock.resetSpeech();
    },
    copyText(text) {
      mock.copied.push(String(text));
    },
    shareText(text) {
      mock.shared.push(String(text));
    },
    openUrl(url) {
      mock.openedUrls.push(url);
    },
    openAppSettings() {
      mock.appSettingsOpened++;
    },
    openSpeechSettings() {
      mock.speechSettingsOpened++;
    },
    haptic(kind) {
      mock.hapticCalls.push(kind);
    },
    getBootstrap() {
      return JSON.stringify({
        settings: JSON.parse(JSON.stringify(mock.settings)),
        micGranted: mock.runtime.micGranted,
        speechAvailable: mock.runtime.speechAvailable,
        sdkInt: mock.runtime.sdkInt,
      });
    },
    getRuntimeStatus() {
      return JSON.stringify(mock.runtime);
    },
  };
  window.__mock = mock;
  window.AndroidBridge = {
    getBootstrap: () => mock.getBootstrap(),
    getRuntimeStatus: () => mock.getRuntimeStatus(),
    saveSettings: (payload) => mock.saveSettings(payload),
    startTest: (requestId, rawKey, base) => mock.startTest(requestId, rawKey, base),
    startChat: (requestId, messagesJson, thinking, webSearch) => mock.startChat(requestId, messagesJson, thinking, webSearch),
    cancelChat: (requestId) => mock.cancelChat(requestId),
    requestMicPermission: () => mock.requestMicPermission(),
    speechStart: () => mock.speechStart(),
    speechStop: () => mock.speechStop(),
    speechCancel: (reason) => mock.speechCancel(reason),
    copyText: (text) => mock.copyText(text),
    shareText: (text) => mock.shareText(text),
    openUrl: (url) => mock.openUrl(url),
    openAppSettings: () => mock.openAppSettings(),
    openSpeechSettings: () => mock.openSpeechSettings(),
    haptic: (kind) => mock.haptic(kind),
  };
}

module.exports = { installMock };
