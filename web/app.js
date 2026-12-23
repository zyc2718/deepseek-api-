(function () {
  "use strict";

  const DEFAULT_BASE = "https://api.deepseek.com";
  const CHATS_KEY = "dsw.voice.chats.v1";
  const PREFS_KEY = "dsw.voice.prefs.v1";
  const CANCEL_DISTANCE = 64;
  const MIN_HOLD_MS = 320;
  const MAX_CONVERSATIONS = 60;
  const MAX_MESSAGES_PER_CONVERSATION = 200;
  const MAX_CONTEXT_MESSAGES = 40;
  const bridge = window.AndroidBridge || null;

  const state = {
    settings: { hasKey: false, keyHint: "", baseUrl: DEFAULT_BASE },
    runtime: { micGranted: false, speechAvailable: true, sdkInt: 0 },
    conversations: [],
    currentId: null,
    thinking: false,
    webSearch: false,
    inputMode: "voice",
    phase: "idle",
    activeRequest: null,
  };

  const prefs = { thinking: false, askedMic: false, webSearch: false };

  const ui = {
    initialized: false,
    drawerOpen: false,
    settingsOpen: false,
    hold: null,
    keyboardKey: null,
    speechText: "",
    pendingPrompt: null,
    micPromptReason: null,
    reasoningOverrides: new Map(),
    testInFlight: false,
    testRequestId: null,
    testTimeout: null,
    cancelPending: false,
    autoFollow: true,
    lastHoldEndedAt: 0,
    toastTimer: null,
    saveTimer: null,
    streamRaf: 0,
    modal: null,
    focusBeforeSettings: null,
  };

  const els = {};

  /* ───────────────────────── helpers ───────────────────────── */

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function parseJson(value, fallback) {
    if (value && typeof value === "object") return value;
    try {
      return JSON.parse(value);
    } catch (_) {
      return fallback === undefined ? null : fallback;
    }
  }

  function icon(name, extraClass) {
    return '<svg class="icon' + (extraClass ? " " + extraClass : "") + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  }

  function whale(extraClass) {
    return '<svg class="whale' + (extraClass ? " " + extraClass : "") + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-whale"/></svg>';
  }

  function pad2(number) {
    return String(number).padStart(2, "0");
  }

  function makeId(prefix) {
    return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function cleanId(raw, prefix) {
    return typeof raw === "string" && /^[A-Za-z0-9_-]{3,72}$/.test(raw) ? raw : makeId(prefix);
  }

  function finiteNumber(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  }

  function cleanString(value, fallback) {
    return typeof value === "string" ? value : fallback || "";
  }

  function safeHttpUrl(raw) {
    const value = String(raw == null ? "" : raw).trim();
    if (!/^https?:\/\//i.test(value)) return "";
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      return url.href;
    } catch (_) {
      return "";
    }
  }

  function ensureSearchState(message) {
    if (!message.search || typeof message.search !== "object") {
      message.search = { searching: false, queries: [], sources: [] };
    }
    if (!Array.isArray(message.search.queries)) message.search.queries = [];
    if (!Array.isArray(message.search.sources)) message.search.sources = [];
    return message.search;
  }

  function addSearchQuery(search, raw) {
    const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    if (!text || search.queries.length >= 12 || search.queries.includes(text)) return;
    search.queries.push(text);
  }

  function addSearchSource(search, raw) {
    if (!raw || typeof raw !== "object") return;
    const url = safeHttpUrl(raw.url);
    if (!url || search.sources.length >= 12 || search.sources.some((item) => item.url === url)) return;
    const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 300) : url;
    search.sources.push({ url, title });
  }

  function normalizeSearchState(raw) {
    const search = { searching: false, queries: [], sources: [] };
    if (!raw || typeof raw !== "object") return search;
    if (Array.isArray(raw.queries)) raw.queries.forEach((query) => addSearchQuery(search, query));
    if (Array.isArray(raw.sources)) raw.sources.forEach((source) => addSearchSource(search, source));
    return search;
  }

  function normalizeSettings(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      hasKey: !!source.hasKey,
      keyHint: typeof source.keyHint === "string" ? source.keyHint.slice(0, 64) : "",
      baseUrl: typeof source.baseUrl === "string" && source.baseUrl ? source.baseUrl : DEFAULT_BASE,
    };
  }

  function normalizeBaseUrl(raw) {
    const value = String(raw == null ? "" : raw).trim() || DEFAULT_BASE;
    let url;
    try {
      url = new URL(value);
    } catch (_) {
      return { ok: false, error: "请输入有效的 API 地址，例如 https://api.deepseek.com" };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false, error: "API 地址需要以 https:// 开头。" };
    }
    if (url.username || url.password || url.search || url.hash) {
      return { ok: false, error: "API 地址不能包含账号、查询参数或 # 片段。" };
    }
    const isLocal = ["localhost", "127.0.0.1", "10.0.2.2"].includes(url.hostname);
    if (url.protocol === "http:" && !isLocal) {
      return { ok: false, error: "API 地址必须使用 HTTPS（仅本机调试地址可用 HTTP）。" };
    }
    if (!url.hostname) {
      return { ok: false, error: "请输入有效的 API 地址。" };
    }
    let pathname = url.pathname.replace(/\/+$/, "");
    if (pathname.endsWith("/chat/completions")) pathname = pathname.slice(0, -"/chat/completions".length);
    if (pathname.endsWith("/models")) pathname = pathname.slice(0, -"/models".length);
    pathname = pathname.replace(/\/+$/, "");
    return { ok: true, value: url.protocol + "//" + url.host + pathname };
  }

  function makeTitle(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return "新对话";
    const points = Array.from(clean);
    return points.length > 22 ? points.slice(0, 22).join("") + "…" : clean;
  }

  function findConversation(id) {
    return state.conversations.find((conversation) => conversation.id === id) || null;
  }

  function currentConversation() {
    return state.currentId ? findConversation(state.currentId) : null;
  }

  function findMessage(conversation, messageId) {
    if (!conversation) return null;
    return conversation.messages.find((message) => message.id === messageId) || null;
  }

  function findRequestTargets(request) {
    if (!request) return { conversation: null, message: null };
    const conversation = findConversation(request.convId);
    return { conversation, message: findMessage(conversation, request.msgId) };
  }

  function isSpeechPhase(phase) {
    return phase === "holding" || phase === "cancel" || phase === "recognizing";
  }

  function isSpeechBusy() {
    return isSpeechPhase(state.phase);
  }

  function isGenerating() {
    return !!state.activeRequest;
  }

  /* ───────────────────────── persistence ───────────────────────── */

  function loadPrefs() {
    try {
      const stored = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
      prefs.thinking = !!stored.thinking;
      prefs.askedMic = !!stored.askedMic;
      prefs.webSearch = !!stored.webSearch;
    } catch (_) {
      prefs.thinking = false;
      prefs.askedMic = false;
      prefs.webSearch = false;
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ thinking: prefs.thinking, askedMic: prefs.askedMic, webSearch: prefs.webSearch }));
    } catch (_) {
      /* preference persistence is best-effort */
    }
  }

  function loadConversations() {
    let raw;
    try {
      raw = JSON.parse(localStorage.getItem(CHATS_KEY) || "[]");
    } catch (_) {
      return [];
    }
    if (!Array.isArray(raw)) return [];
    const cleaned = [];
    raw.forEach((source) => {
      if (!source || typeof source !== "object" || !Array.isArray(source.messages)) return;
      const now = Date.now();
      const conversation = {
        id: cleanId(source.id, "c"),
        title: typeof source.title === "string" && source.title.trim() ? source.title.trim().slice(0, 80) : "语音对话",
        createdAt: finiteNumber(source.createdAt, now),
        updatedAt: finiteNumber(source.updatedAt, finiteNumber(source.createdAt, now)),
        messages: [],
      };
      const usedIds = new Set();
      source.messages.forEach((rawMessage) => {
        if (!rawMessage || typeof rawMessage !== "object") return;
        if (rawMessage.role === "user") {
          const content = cleanString(rawMessage.content, "");
          if (!content.trim()) return;
          let id = cleanId(rawMessage.id, "u");
          if (usedIds.has(id)) id = makeId("u");
          usedIds.add(id);
          conversation.messages.push({
            id,
            role: "user",
            content,
            createdAt: finiteNumber(rawMessage.createdAt, conversation.createdAt),
          });
        } else if (rawMessage.role === "assistant") {
          let id = cleanId(rawMessage.id, "a");
          if (usedIds.has(id)) id = makeId("a");
          usedIds.add(id);
          const message = {
            id,
            role: "assistant",
            content: cleanString(rawMessage.content, ""),
            reasoning: cleanString(rawMessage.reasoning, ""),
            reasoningMs: finiteNumber(rawMessage.reasoningMs, null),
            status: ["done", "error", "streaming"].includes(rawMessage.status) ? rawMessage.status : "done",
            feedback: ["up", "down"].includes(rawMessage.feedback) ? rawMessage.feedback : null,
            createdAt: finiteNumber(rawMessage.createdAt, conversation.createdAt),
            finishReason: typeof rawMessage.finishReason === "string" ? rawMessage.finishReason : null,
            stopped: !!rawMessage.stopped,
            error: null,
            model: typeof rawMessage.model === "string" ? rawMessage.model.slice(0, 60) : undefined,
            webSearch: !!rawMessage.webSearch,
            search: normalizeSearchState(rawMessage.search),
          };
          if (rawMessage.error && typeof rawMessage.error === "object") {
            message.error = {
              code: cleanString(rawMessage.error.code, "error").slice(0, 60),
              message: cleanString(rawMessage.error.message, "请求失败，请稍后重试。").slice(0, 1200),
            };
          }
          if (message.status === "streaming") {
            message.status = "error";
            message.stopped = false;
            message.error = { code: "interrupted", message: "上次回复在生成过程中被中断，点击重试。" };
          }
          if (message.status === "error" && !message.error) {
            message.error = { code: "error", message: "请求失败，请稍后重试。" };
          }
          conversation.messages.push(message);
        }
      });
      if (!conversation.messages.length) return;
      if (conversation.messages.length > MAX_MESSAGES_PER_CONVERSATION) {
        conversation.messages = conversation.messages.slice(-MAX_MESSAGES_PER_CONVERSATION);
      }
      const firstUser = conversation.messages.find((message) => message.role === "user");
      if (conversation.title === "语音对话" && firstUser) conversation.title = makeTitle(firstUser.content);
      cleaned.push(conversation);
    });
    cleaned.sort((a, b) => b.updatedAt - a.updatedAt);
    return cleaned.slice(0, MAX_CONVERSATIONS);
  }

  function saveConversationsNow() {
    if (ui.saveTimer) {
      clearTimeout(ui.saveTimer);
      ui.saveTimer = null;
    }
    try {
      localStorage.setItem(CHATS_KEY, JSON.stringify(state.conversations));
    } catch (_) {
      showToast("本机存储空间不足，部分会话可能未保存");
    }
  }

  function scheduleConversationSave() {
    if (ui.saveTimer) return;
    ui.saveTimer = setTimeout(() => {
      ui.saveTimer = null;
      try {
        localStorage.setItem(CHATS_KEY, JSON.stringify(state.conversations));
      } catch (_) {
        showToast("本机存储空间不足，部分会话可能未保存");
      }
    }, 450);
  }

  /* ───────────────────────── markdown ───────────────────────── */

  const purifyConfig = {
    FORBID_TAGS: ["img", "video", "audio", "iframe", "form", "input", "button", "style", "link", "meta", "object", "embed", "svg", "math"],
    FORBID_ATTR: ["style", "srcset", "formaction"],
  };

  function renderMarkdown(text) {
    const source = String(text || "");
    try {
      if (!window.marked || typeof window.marked.parse !== "function" || !window.DOMPurify) throw new Error("markdown unavailable");
      const html = window.marked.parse(source, { gfm: true, breaks: true });
      return window.DOMPurify.sanitize(html, purifyConfig);
    } catch (_) {
      return "<p>" + escapeHtml(source).replace(/\n/g, "<br>") + "</p>";
    }
  }

  function enhanceRenderedContent(root) {
    if (!root) return;
    root.querySelectorAll(".markdown-body pre").forEach((pre) => {
      if (pre.parentElement && pre.parentElement.classList.contains("code-block")) return;
      const code = pre.querySelector("code");
      const languageClass = code ? Array.from(code.classList).find((name) => name.indexOf("language-") === 0) : "";
      const language = languageClass ? languageClass.slice("language-".length) : "";
      const wrapper = document.createElement("div");
      wrapper.className = "code-block";
      const head = document.createElement("div");
      head.className = "code-head";
      const label = document.createElement("span");
      label.textContent = language || "代码";
      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.className = "code-copy";
      copyButton.dataset.action = "copy-code";
      copyButton.setAttribute("aria-label", "复制代码");
      copyButton.innerHTML = icon("copy") + "<span>复制</span>";
      head.appendChild(label);
      head.appendChild(copyButton);
      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.appendChild(head);
      wrapper.appendChild(pre);
    });
    root.querySelectorAll(".markdown-body table").forEach((table) => {
      if (table.parentElement && table.parentElement.classList.contains("table-wrap")) return;
      const wrapper = document.createElement("div");
      wrapper.className = "table-wrap";
      table.parentNode.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    });
  }

  /* ───────────────────────── rendering ───────────────────────── */

  function isReasoningOpen(message) {
    if (ui.reasoningOverrides.has(message.id)) return !!ui.reasoningOverrides.get(message.id);
    return message.status === "streaming" && !message.content && !!message.reasoning;
  }

  function reasoningHtml(message) {
    const reasoning = message.reasoning || "";
    if (!reasoning) return "";
    const open = isReasoningOpen(message);
    const streaming = message.status === "streaming" && !message.content;
    const label = streaming ? "正在深度思考…" : "已深度思考";
    const seconds = message.reasoningMs ? Math.max(1, Math.round(message.reasoningMs / 1000)) : 0;
    const duration = !streaming && seconds >= 1 ? '<span class="reasoning-duration">用时 ' + seconds + " 秒</span>" : "";
    return (
      '<div class="reasoning' + (open ? " is-open" : "") + (streaming ? " is-streaming" : "") + '">' +
        '<button class="reasoning-toggle" type="button" data-action="toggle-reasoning" data-msg-id="' + escapeHtml(message.id) + '" aria-expanded="' + (open ? "true" : "false") + '">' +
          '<span class="reasoning-icon">' + icon("think") + "</span>" +
          '<span class="reasoning-label">' + label + duration + "</span>" +
          icon("chevron-right", "reasoning-chevron") +
        "</button>" +
        (open ? '<div class="reasoning-body">' + escapeHtml(reasoning) + "</div>" : "") +
      "</div>"
    );
  }

  function searchHost(url) {
    try {
      return new URL(url).hostname.replace(/^www\./i, "");
    } catch (_) {
      return "";
    }
  }

  function searchStatusHtml(message) {
    const search = message.search;
    if (!search) return "";
    const queries = Array.isArray(search.queries) ? search.queries : [];
    const sources = Array.isArray(search.sources) ? search.sources : [];
    const active = !!search.searching && message.status === "streaming";
    if (!active && !queries.length && !sources.length) return "";
    let text;
    if (active) {
      text = queries.length
        ? "正在联网搜索：" + queries.slice(0, 2).join(" · ") + (queries.length > 2 ? " …" : "")
        : "正在联网搜索…";
    } else if (sources.length) {
      text = "已联网搜索 · " + sources.length + " 个来源";
    } else {
      text = "已完成联网搜索";
    }
    return (
      '<div class="search-status' + (active ? " is-active" : "") + '" role="status">' +
        icon("globe") +
        '<span class="search-status-text">' + escapeHtml(text) + "</span>" +
      "</div>"
    );
  }

  function searchSourcesHtml(message) {
    const search = message.search;
    if (!search || !Array.isArray(search.sources) || !search.sources.length) return "";
    const items = search.sources.slice(0, 8).map((source) => {
      const host = searchHost(source.url);
      return (
        "<li>" +
          '<a href="' + escapeHtml(source.url) + '" rel="noopener noreferrer">' + escapeHtml(source.title || source.url) + "</a>" +
          (host ? '<span class="search-source-host">' + escapeHtml(host) + "</span>" : "") +
        "</li>"
      );
    }).join("");
    return (
      '<div class="search-sources" aria-label="网页来源">' +
        '<div class="search-sources-title">' + icon("globe") + "<span>来源</span></div>" +
        "<ol>" + items + "</ol>" +
      "</div>"
    );
  }

  function errorTitle(code) {
    const value = String(code || "");
    if (value === "http_401" || value === "http_403") return "API Key 校验失败";
    if (value === "http_402") return "账户余额不足";
    if (value === "http_429") return "请求过于频繁";
    if (value === "missing_key" || value === "config_error") return "API 配置有误";
    if (value === "timeout" || value === "network" || value === "ssl") return "网络连接失败";
    if (value === "interrupted") return "回复已中断";
    if (value === "empty_response") return "没有收到回复";
    if (value.indexOf("http_5") === 0) return "服务暂时不可用";
    return "回复失败";
  }

  function isAuthError(code) {
    return ["missing_key", "config_error", "http_401", "http_402", "http_403"].includes(code);
  }

  function actionButton(action, messageId, label, iconName, pressed) {
    return (
      '<button type="button" class="msg-action' + (pressed ? " is-active" : "") + '" data-action="' + action + '" data-msg-id="' + escapeHtml(messageId) + '" aria-label="' + escapeHtml(label) + '"' +
      (pressed === undefined ? "" : ' aria-pressed="' + (pressed ? "true" : "false") + '"') + ">" +
      icon(iconName) +
      "</button>"
    );
  }

  function messageHtml(message, conversation) {
    if (message.role === "user") {
      return '<div class="message-row user" data-msg-id="' + escapeHtml(message.id) + '"><div class="user-bubble">' + escapeHtml(message.content) + "</div></div>";
    }
    const isLast = conversation.messages[conversation.messages.length - 1].id === message.id;
    const streaming = message.status === "streaming";
    const hasContent = !!(message.content && message.content.length);
    let body = reasoningHtml(message) + searchStatusHtml(message);

    if (hasContent) {
      body += '<div class="markdown-body">' + renderMarkdown(message.content) + "</div>";
    } else if (streaming) {
      if (!message.reasoning) {
        body +=
          '<div class="typing-indicator" role="status" aria-label="DeepSeek 正在思考">' +
            '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>' +
          "</div>";
      }
    } else if (message.status === "done") {
      if (message.stopped) body += '<div class="stopped-note">已停止生成</div>';
      else if (!message.error) body += '<div class="stopped-note">没有收到回复，请重试。</div>';
    }

    if (hasContent && message.status === "done" && message.stopped) {
      body += '<div class="stopped-note">已停止生成</div>';
    }
    if (hasContent && message.status === "done" && message.finishReason === "length") {
      body += '<div class="finish-note">回答达到长度上限</div>';
    }

    if (message.status === "error") {
      const error = message.error || { code: "error", message: "请求失败，请稍后重试。" };
      let errorButtons = "";
      if (isLast) {
        if (isAuthError(error.code)) {
          errorButtons += '<button type="button" class="msg-error-btn" data-action="open-settings">API 设置</button>';
        }
        errorButtons += '<button type="button" class="msg-error-btn is-primary" data-action="retry" data-msg-id="' + escapeHtml(message.id) + '">重试</button>';
      }
      body +=
        '<div class="msg-error" role="alert">' +
          '<div class="msg-error-top">' +
            icon("alert", "msg-error-icon") +
            '<div class="msg-error-copy"><strong>' + escapeHtml(errorTitle(error.code)) + "</strong><span>" + escapeHtml(error.message) + "</span></div>" +
          "</div>" +
          (errorButtons ? '<div class="msg-error-actions">' + errorButtons + "</div>" : "") +
        "</div>";
    }

    body += searchSourcesHtml(message);

    let actions = "";
    if (message.status === "done" && hasContent) {
      actions =
        '<div class="msg-actions" role="group" aria-label="回复操作">' +
          actionButton("copy", message.id, "复制回复", "copy") +
          actionButton("share", message.id, "分享回复", "share") +
          (isLast && !state.activeRequest ? actionButton("regenerate", message.id, "重新生成", "refresh") : "") +
          actionButton("like", message.id, "有帮助", "thumb-up", message.feedback === "up") +
          actionButton("dislike", message.id, "没有帮助", "thumb-down", message.feedback === "down") +
        "</div>";
    }

    return (
      '<div class="message-row assistant" data-msg-id="' + escapeHtml(message.id) + '">' +
        '<div class="assistant-avatar" aria-hidden="true">' + whale() + "</div>" +
        '<div class="assistant-main">' + body + actions + "</div>" +
      "</div>"
    );
  }

  function renderHeader() {
    const conversation = currentConversation();
    const title = conversation ? conversation.title : "新对话";
    els.headerTitle.textContent = title;
    document.title = title + " · DeepSeek 语音版";
  }

  function renderHomeStatus() {
    const hasKey = !!state.settings.hasKey;
    els.apiSetupCard.hidden = hasKey;
    els.menuNotice.hidden = hasKey;
    els.settingsEntryStatus.textContent = hasKey
      ? "已配置 · " + (state.settings.keyHint || "密钥已保存")
      : "未配置 · 点击填写密钥";
  }

  function renderMessages(options) {
    const opts = options || {};
    const conversation = currentConversation();
    const hasMessages = !!(conversation && conversation.messages.length);
    els.homeView.hidden = hasMessages;
    els.chatView.hidden = !hasMessages;
    if (hasMessages) {
      els.messages.innerHTML = conversation.messages.map((message) => messageHtml(message, conversation)).join("");
      enhanceRenderedContent(els.messages);
    } else {
      els.messages.innerHTML = "";
    }
    if (opts.scroll) {
      ui.autoFollow = true;
      requestAnimationFrame(() => {
        if (!els.chatView.hidden) scrollToBottom("auto");
      });
    }
    requestAnimationFrame(updateScrollButton);
  }

  function updateScrollButton() {
    if (els.chatView.hidden) {
      els.scrollBottomBtn.hidden = true;
      return;
    }
    const gap = els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight;
    els.scrollBottomBtn.hidden = gap < 96;
  }

  function scrollToBottom(behavior) {
    if (els.chatView.hidden) return;
    const mode = behavior || "auto";
    if (mode === "smooth" && typeof els.messages.scrollTo === "function") {
      els.messages.scrollTo({ top: els.messages.scrollHeight, behavior: "smooth" });
    } else {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
    ui.autoFollow = true;
    requestAnimationFrame(updateScrollButton);
  }

  function replaceMessageElement(message) {
    const conversation = currentConversation();
    if (!conversation || !message) return;
    const previous = Array.from(els.messages.querySelectorAll(".message-row")).find((node) => node.dataset.msgId === message.id);
    if (!previous) {
      renderMessages({ scroll: false });
      return;
    }
    const holder = document.createElement("div");
    holder.innerHTML = messageHtml(message, conversation);
    const next = holder.firstElementChild;
    if (!next) return;
    enhanceRenderedContent(next);
    previous.replaceWith(next);
    // Never chase an answer that is still streaming: keep the viewport at the
    // start position of the new answer until the user scrolls manually.
    if (ui.autoFollow && !state.activeRequest) scrollToBottom("auto");
    requestAnimationFrame(updateScrollButton);
  }

  function renderDrawer() {
    if (!els.historyList) return;
    const previousScroll = els.historyList.scrollTop;
    const groups = groupConversations(state.conversations);
    els.clearAllBtn.hidden = state.conversations.length === 0;
    if (!state.conversations.length) {
      els.historyList.innerHTML =
        '<div class="history-empty">' +
          '<div class="history-empty-icon" aria-hidden="true">' + icon("chat") + "</div>" +
          "<strong>还没有历史会话</strong>" +
          "<span>按住说话，开始你的第一次对话</span>" +
        "</div>";
    } else {
      els.historyList.innerHTML = groups
        .map((group) => {
          return (
            '<div class="history-group-label">' + escapeHtml(group.label) + "</div>" +
            group.items
              .map((item) => {
                const conversation = item.conversation;
                const active = conversation.id === state.currentId;
                return (
                  '<div class="history-item' + (active ? " is-active" : "") + '" data-conv-id="' + escapeHtml(conversation.id) + '">' +
                    '<button class="history-main" type="button" data-history-open="' + escapeHtml(conversation.id) + '" aria-label="打开会话：' + escapeHtml(conversation.title) + '">' +
                      icon("chat", "history-icon") +
                      '<span class="history-copy"><span class="history-title">' + escapeHtml(conversation.title) + '</span><span class="history-time">' + escapeHtml(item.timeLabel) + "</span></span>" +
                    "</button>" +
                    '<button class="history-delete" type="button" data-history-delete="' + escapeHtml(conversation.id) + '" aria-label="删除会话：' + escapeHtml(conversation.title) + '">' +
                      icon("trash") +
                    "</button>" +
                  "</div>"
                );
              })
              .join("")
          );
        })
        .join("");
    }
    els.historyList.scrollTop = previousScroll;
  }

  function groupConversations(conversations) {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const buckets = [
      { key: "today", label: "今天", items: [] },
      { key: "yesterday", label: "昨天", items: [] },
      { key: "week", label: "7 天内", items: [] },
      { key: "earlier", label: "更早", items: [] },
    ];
    const sorted = conversations.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    sorted.forEach((conversation) => {
      const updated = new Date(conversation.updatedAt);
      const startUpdated = new Date(updated.getFullYear(), updated.getMonth(), updated.getDate()).getTime();
      const diff = Math.round((startToday - startUpdated) / 86400000);
      let bucket = buckets[3];
      if (diff <= 0) bucket = buckets[0];
      else if (diff === 1) bucket = buckets[1];
      else if (diff <= 7) bucket = buckets[2];
      let timeLabel;
      if (diff <= 1) {
        timeLabel = pad2(updated.getHours()) + ":" + pad2(updated.getMinutes());
      } else if (updated.getFullYear() === now.getFullYear()) {
        timeLabel = updated.getMonth() + 1 + "月" + updated.getDate() + "日";
      } else {
        timeLabel = updated.getFullYear() + "年" + (updated.getMonth() + 1) + "月" + updated.getDate() + "日";
      }
      bucket.items.push({ conversation, timeLabel });
    });
    return buckets.filter((bucket) => bucket.items.length);
  }

  function resizeTextInput() {
    const input = els.textInput;
    if (!input) return;
    input.style.height = "auto";
    const next = Math.min(Math.max(input.scrollHeight, 24), 112);
    input.style.height = next + "px";
    input.style.overflowY = input.scrollHeight > 112 ? "auto" : "hidden";
  }

  function syncSendButton() {
    if (!els.sendButton) return;
    const generating = state.phase === "generating";
    const hasText = els.textInput.value.trim().length > 0;
    const canSend = generating || (state.inputMode === "text" && !isSpeechBusy() && hasText);
    els.sendButton.disabled = !canSend;
    els.sendButton.classList.toggle("is-stop", generating);
    els.sendButton.setAttribute("aria-label", generating ? (ui.cancelPending ? "正在停止生成" : "停止生成") : "发送消息");
    const wanted = generating ? "stop" : "send";
    if (els.sendButton.dataset.icon !== wanted) {
      els.sendButton.innerHTML = icon(wanted);
      els.sendButton.dataset.icon = wanted;
    }
  }

  function renderComposer() {
    const button = els.talkButton;
    const phase = state.phase;
    const voiceMode = state.inputMode === "voice";
    els.app.dataset.inputMode = state.inputMode;
    els.voiceComposer.hidden = !voiceMode;
    els.textComposer.hidden = voiceMode;

    let cls = "is-idle";
    let iconHtml = icon("mic");
    let label = "按住说话";
    let side = "松开发送";
    let aria = "按住说话，松开发送";
    if (phase === "holding") {
      cls = "is-holding";
      iconHtml = icon("mic");
      label = "松开 发送";
      side = "上滑取消";
      aria = "正在聆听，松开即可发送，上滑可取消";
    } else if (phase === "cancel") {
      cls = "is-cancel";
      iconHtml = icon("mic-off");
      label = "松开 取消";
      side = "已上滑";
      aria = "已上滑，松开将取消发送";
    } else if (phase === "recognizing") {
      cls = "is-recognizing";
      iconHtml = '<span class="talk-spinner" aria-hidden="true"></span>';
      label = "正在识别…";
      side = "请稍候";
      aria = "正在识别语音，请稍候";
    } else if (phase === "generating") {
      cls = "is-generating";
      iconHtml = icon("stop");
      label = ui.cancelPending ? "正在停止…" : "停止生成";
      side = ui.cancelPending ? "" : "点击停止";
      aria = ui.cancelPending ? "正在停止生成" : "停止生成";
    }
    button.className = "talk-button " + cls;
    button.setAttribute("aria-label", aria);
    els.talkIcon.innerHTML = iconHtml;
    els.talkLabel.textContent = label;
    els.talkSide.textContent = side;
    els.talkSide.hidden = !side;

    const speechBusy = isSpeechBusy();
    if (els.toTextModeBtn) els.toTextModeBtn.disabled = speechBusy;
    if (els.toVoiceModeBtn) els.toVoiceModeBtn.disabled = speechBusy;
    syncSendButton();

    els.thinkToggle.classList.toggle("is-active", !!state.thinking);
    els.thinkToggle.setAttribute("aria-pressed", state.thinking ? "true" : "false");
    els.searchToggle.classList.toggle("is-active", !!state.webSearch);
    els.searchToggle.setAttribute("aria-pressed", state.webSearch ? "true" : "false");
    els.thinkR1.hidden = !!state.webSearch;
    els.modelTag.textContent = state.webSearch ? "deepseek-flash" : state.thinking ? "deepseek-reasoner" : "deepseek-chat";
    els.modelTag.classList.toggle("is-thinking", !!state.thinking);
    updateListeningPanel();
  }

  function setInputMode(mode, options) {
    const opts = options || {};
    if (mode !== "voice" && mode !== "text") return;
    if (isSpeechBusy()) return;
    if (state.inputMode === mode) {
      if (mode === "text" && opts.focus !== false) els.textInput.focus({ preventScroll: true });
      return;
    }
    if (state.inputMode === "text" && mode === "voice" && document.activeElement === els.textInput) {
      els.textInput.blur();
    }
    state.inputMode = mode;
    renderComposer();
    if (mode === "text") {
      resizeTextInput();
      if (opts.focus !== false) {
        try {
          els.textInput.focus({ preventScroll: true });
        } catch (_) {
          /* focus is best effort */
        }
      }
    }
  }

  function clearTextInput() {
    els.textInput.value = "";
    resizeTextInput();
    syncSendButton();
  }

  function sendTextMessage() {
    if (isSpeechBusy()) return;
    const text = els.textInput.value.trim();
    if (!text) return;
    if (state.activeRequest) {
      showToast("正在回复中，请稍候");
      return;
    }
    if (!state.settings.hasKey) {
      ui.pendingPrompt = text;
      clearTextInput();
      openSettings();
      showToast("请先填写 API Key，保存后将自动发送");
      return;
    }
    clearTextInput();
    submitPrompt(text, { source: "text" });
    if (state.inputMode === "text") {
      try {
        els.textInput.focus({ preventScroll: true });
      } catch (_) {
        /* keep typing without interruption when possible */
      }
    }
  }

  function updateListeningPanel() {
    const panel = els.listeningPanel;
    const phase = state.phase;
    if (!isSpeechPhase(phase)) {
      panel.hidden = true;
      panel.className = "listening-panel";
      return;
    }
    panel.hidden = false;
    panel.className = "listening-panel" + (phase === "cancel" ? " is-cancel" : phase === "recognizing" ? " is-processing" : "");
    const text = (ui.speechText || "").trim();
    let kicker = "正在聆听";
    let placeholder = "请开始说话…";
    if (phase === "cancel") {
      kicker = "松开手指，取消发送";
      placeholder = "已上滑，松开将取消";
    } else if (phase === "recognizing") {
      kicker = "正在识别…";
      placeholder = "正在整理你说的话…";
    }
    els.listeningKicker.textContent = kicker;
    els.listeningHint.textContent = "上滑取消";
    els.listeningHint.hidden = phase !== "holding";
    els.listeningText.textContent = text || placeholder;
    els.listeningText.classList.toggle("is-placeholder", !text);
  }

  function renderAll(options) {
    const opts = options || {};
    renderHeader();
    renderHomeStatus();
    renderMessages({ scroll: !!opts.scroll });
    renderComposer();
    if (ui.drawerOpen) renderDrawer();
  }

  /* ───────────────────────── speech input ───────────────────────── */

  function syncRuntimeFromBridge() {
    if (!bridge || typeof bridge.getRuntimeStatus !== "function") return state.runtime;
    try {
      const raw = parseJson(bridge.getRuntimeStatus(), null);
      if (raw && typeof raw === "object") {
        state.runtime.micGranted = !!raw.micGranted;
        state.runtime.speechAvailable = raw.speechAvailable !== false;
        state.runtime.sdkInt = finiteNumber(raw.sdkInt, state.runtime.sdkInt || 0);
      }
    } catch (_) {
      /* keep the last known state */
    }
    return state.runtime;
  }

  function updateStateBanner() {
    const banner = els.stateBanner;
    if (!banner) return;
    if (state.runtime.micGranted) {
      banner.hidden = true;
      banner.innerHTML = "";
      return;
    }
    banner.hidden = false;
    banner.className = "state-banner is-mic";
    banner.innerHTML =
      icon("mic", "state-banner-icon") +
      '<span class="state-banner-text">需要麦克风权限，才能按住说话</span>' +
      '<button class="state-banner-btn" type="button" data-banner-action="mic">允许</button>';
  }

  function requestMicPermission(reason) {
    ui.micPromptReason = reason || "user";
    prefs.askedMic = true;
    savePrefs();
    if (bridge && typeof bridge.requestMicPermission === "function") bridge.requestMicPermission();
  }

  function showPermissionDialog() {
    showModal({
      iconName: "mic",
      tone: "warning",
      title: "需要麦克风权限",
      message: "语音输入需要使用麦克风。请允许“DeepSeek 语音版”使用麦克风；如果系统不再弹出授权提示，可以到应用设置中手动开启。",
      actions: [
        { label: "去应用设置", primary: true, onClick: () => bridge.openAppSettings() },
        { label: "暂不" },
      ],
    });
  }

  function haptic(kind) {
    if (!bridge || typeof bridge.haptic !== "function") return;
    try {
      bridge.haptic(kind || "tap");
    } catch (_) {
      /* haptics are optional */
    }
  }

  function resetSpeechLocal() {
    ui.hold = null;
    ui.keyboardKey = null;
    ui.speechText = "";
    if (isSpeechPhase(state.phase)) state.phase = "idle";
    updateListeningPanel();
    renderComposer();
  }

  function cancelSpeech(reason, notify) {
    if (!isSpeechPhase(state.phase) && !ui.hold) return;
    try {
      if (bridge && typeof bridge.speechCancel === "function") bridge.speechCancel(reason || "cancelled");
    } catch (_) {
      /* native side may already be idle */
    }
    resetSpeechLocal();
    ui.lastHoldEndedAt = performance.now();
    if (notify) showToast("已取消发送");
  }

  function startHold(pointerId, startY) {
    state.phase = "holding";
    ui.hold = {
      pointerId,
      startY: typeof startY === "number" ? startY : null,
      startedAt: performance.now(),
      cancelArmed: false,
    };
    ui.speechText = "";
    renderComposer();
    haptic("start");
    try {
      bridge.speechStart();
    } catch (_) {
      resetSpeechLocal();
      showToast("无法启动语音识别，请重试");
    }
  }

  function finishHold(event, forcedCancel) {
    const hold = ui.hold;
    if (!hold) return;
    if (event && event.pointerId !== undefined && hold.pointerId !== event.pointerId) return;
    if (state.phase !== "holding" && state.phase !== "cancel") return;
    // One haptic pulse on release, matching the single pulse from startHold.
    haptic("end");
    if (typeof hold.pointerId === "number") {
      try {
        els.talkButton.releasePointerCapture(hold.pointerId);
      } catch (_) {
        /* pointer capture may already be released */
      }
    }
    const elapsed = performance.now() - hold.startedAt;
    const canceled = !!forcedCancel || state.phase === "cancel" || hold.cancelArmed;
    ui.hold = null;
    ui.keyboardKey = null;
    ui.lastHoldEndedAt = performance.now();
    if (canceled) {
      try {
        bridge.speechCancel("slide");
      } catch (_) {
        /* ignore */
      }
      state.phase = "idle";
      ui.speechText = "";
      updateListeningPanel();
      renderComposer();
      if (!forcedCancel) showToast("已取消发送");
      return;
    }
    if (elapsed < MIN_HOLD_MS) {
      try {
        bridge.speechCancel("too_short");
      } catch (_) {
        /* ignore */
      }
      state.phase = "idle";
      ui.speechText = "";
      updateListeningPanel();
      renderComposer();
      showToast("按住说话，松开发送");
      return;
    }
    state.phase = "recognizing";
    renderComposer();
    try {
      bridge.speechStop();
    } catch (_) {
      resetSpeechLocal();
      showToast("语音识别未响应，请重试");
    }
  }

  function onTalkPointerDown(event) {
    if (state.phase === "generating") return;
    if (state.phase !== "idle") {
      ui.lastHoldEndedAt = performance.now();
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.isPrimary === false) return;
    event.preventDefault();
    if (!state.settings.hasKey) {
      ui.lastHoldEndedAt = performance.now();
      showToast("请先填写 DeepSeek API Key，再按住说话");
      openSettings();
      return;
    }
    syncRuntimeFromBridge();
    updateStateBanner();
    if (!state.runtime.micGranted) {
      ui.lastHoldEndedAt = performance.now();
      requestMicPermission("user");
      return;
    }
    try {
      els.talkButton.setPointerCapture(event.pointerId);
    } catch (_) {
      /* best effort; window listeners provide a fallback */
    }
    startHold(event.pointerId, event.clientY);
  }

  function onTalkPointerMove(event) {
    if (!ui.hold || ui.hold.pointerId !== event.pointerId) return;
    if (state.phase !== "holding" && state.phase !== "cancel") return;
    if (ui.hold.startY == null) return;
    event.preventDefault();
    const armed = ui.hold.startY - event.clientY > CANCEL_DISTANCE;
    if (armed !== (state.phase === "cancel")) {
      ui.hold.cancelArmed = armed;
      state.phase = armed ? "cancel" : "holding";
      renderComposer();
    }
  }

  function onTalkPointerUp(event) {
    if (!ui.hold || ui.hold.pointerId !== event.pointerId) return;
    finishHold(event, false);
  }

  function onNativeSpeechPartial(data) {
    if (!isSpeechPhase(state.phase)) return;
    const text = data && typeof data.text === "string" ? data.text.trim() : "";
    if (!text) return;
    ui.speechText = text;
    updateListeningPanel();
  }

  function onNativeSpeechFinal(data) {
    if (!isSpeechPhase(state.phase)) return;
    const text = ((data && typeof data.text === "string" ? data.text : "") || ui.speechText || "").trim();
    ui.hold = null;
    ui.keyboardKey = null;
    ui.speechText = "";
    state.phase = "idle";
    updateListeningPanel();
    renderComposer();
    if (!text) {
      showToast("没有听清，请再试一次");
      return;
    }
    if (!state.settings.hasKey) {
      ui.pendingPrompt = text;
      showToast("已识别，请填写 API Key 后继续");
      openSettings();
      return;
    }
    submitPrompt(text, { source: "voice" });
  }

  function onNativeSpeechError(data) {
    if (data && data.code === "cancelled") {
      if (isSpeechPhase(state.phase)) resetSpeechLocal();
      return;
    }
    if (!isSpeechPhase(state.phase)) return;
    const code = data && typeof data.code === "string" ? data.code : "error";
    const message = data && typeof data.message === "string" ? data.message : "语音识别失败，请再试一次";
    ui.hold = null;
    ui.keyboardKey = null;
    ui.speechText = "";
    state.phase = "idle";
    updateListeningPanel();
    renderComposer();
    if (code === "permission") {
      state.runtime.micGranted = false;
      updateStateBanner();
      requestMicPermission("user");
      return;
    }
    if (code === "missing_key") {
      openSettings();
      return;
    }
    showToast(message);
  }

  /* ───────────────────────── chat requests ───────────────────────── */

  function buildApiMessages(conversation) {
    const list = [];
    conversation.messages.forEach((message) => {
      if (message.role !== "user" && message.role !== "assistant") return;
      if (message.status === "streaming") return;
      const content = typeof message.content === "string" ? message.content.trim() : "";
      if (!content) return;
      const last = list[list.length - 1];
      if (last && last.role === message.role) last.content += "\n\n" + content;
      else list.push({ role: message.role, content });
    });
    while (list.length && list[0].role !== "user") list.shift();
    if (list.length > MAX_CONTEXT_MESSAGES) list.splice(0, list.length - MAX_CONTEXT_MESSAGES);
    while (list.length && list[0].role !== "user") list.shift();
    return list;
  }

  function newConversation() {
    return {
      id: makeId("c"),
      title: "新对话",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
  }

  function failRequestImmediately(requestId, code, message) {
    const request = state.activeRequest;
    if (!request || request.id !== requestId) return;
    const target = findRequestTargets(request);
    if (target.message) {
      target.message.status = "error";
      target.message.error = { code: code || "error", message: message || "请求失败，请稍后重试。" };
      target.message.stopped = false;
      ensureSearchState(target.message).searching = false;
    }
    ui.autoFollow = false;
    state.activeRequest = null;
    ui.cancelPending = false;
    state.phase = "idle";
    saveConversationsNow();
    renderAll({ scroll: false });
  }

  function startAssistantRequest(conversation) {
    const now = Date.now();
    const message = {
      id: makeId("a"),
      role: "assistant",
      content: "",
      reasoning: "",
      reasoningMs: null,
      status: "streaming",
      feedback: null,
      createdAt: now,
      finishReason: null,
      stopped: false,
      error: null,
      model: state.webSearch ? "deepseek-flash" : state.thinking ? "deepseek-reasoner" : "deepseek-chat",
      webSearch: !!state.webSearch,
      search: { searching: false, queries: [], sources: [] },
    };
    conversation.messages.push(message);
    conversation.updatedAt = now;
    const requestId = makeId("r");
    state.activeRequest = {
      id: requestId,
      convId: conversation.id,
      msgId: message.id,
      startedAt: Date.now(),
      thinking: !!state.thinking,
      webSearch: !!state.webSearch,
      cancelRequested: false,
      cancelFallback: null,
    };
    state.phase = "generating";
    ui.autoFollow = true;
    ui.cancelPending = false;
    renderAll({ scroll: true });
    saveConversationsNow();

    let result = null;
    try {
      result = parseJson(bridge.startChat(requestId, JSON.stringify(buildApiMessages(conversation)), !!state.thinking, !!state.webSearch), null);
    } catch (_) {
      result = null;
    }
    if (!result || result.ok !== true) {
      const code = result && result.error ? String(result.error) : "config_error";
      const messageText = result && result.message ? String(result.message) : "无法发起请求，请检查 API 设置后重试。";
      failRequestImmediately(requestId, code, messageText);
    }
  }

  function submitPrompt(rawText, options) {
    const text = String(rawText == null ? "" : rawText).trim();
    if (!text) return;
    if (state.activeRequest) {
      showToast("正在回复中，请稍候");
      return;
    }
    if (!state.settings.hasKey) {
      ui.pendingPrompt = text;
      openSettings();
      showToast("请先填写 API Key，保存后将自动发送");
      return;
    }
    let conversation = currentConversation();
    if (!conversation) {
      conversation = newConversation();
      state.conversations.unshift(conversation);
      state.currentId = conversation.id;
      ui.reasoningOverrides.clear();
    }
    if (!conversation.messages.some((message) => message.role === "user")) {
      conversation.title = makeTitle(text);
    }
    const now = Date.now();
    conversation.messages.push({
      id: makeId("u"),
      role: "user",
      content: text,
      createdAt: now,
    });
    conversation.updatedAt = now;
    startAssistantRequest(conversation);
  }

  function regenerateMessage(messageId) {
    if (state.activeRequest) {
      showToast("正在回复中，请稍候");
      return;
    }
    const conversation = currentConversation();
    if (!conversation) return;
    const index = conversation.messages.findIndex((message) => message.id === messageId);
    if (index < 0) return;
    const message = conversation.messages[index];
    if (message.role !== "assistant" || index !== conversation.messages.length - 1) {
      showToast("只能重新生成最后一条回复");
      return;
    }
    if (!state.settings.hasKey) {
      openSettings();
      showToast("请先填写 API Key");
      return;
    }
    conversation.messages.splice(index, 1);
    ui.reasoningOverrides.delete(messageId);
    startAssistantRequest(conversation);
  }

  function stopGeneration() {
    const request = state.activeRequest;
    if (!request || request.cancelRequested) return;
    request.cancelRequested = true;
    ui.cancelPending = true;
    renderComposer();
    try {
      bridge.cancelChat(request.id);
    } catch (_) {
      /* fallback timer below finishes locally */
    }
    clearTimeout(request.cancelFallback);
    request.cancelFallback = setTimeout(() => finalizeLocalCancel(request.id), 2300);
  }

  function finalizeLocalCancel(requestId) {
    const request = state.activeRequest;
    if (!request || request.id !== requestId) return;
    clearTimeout(request.cancelFallback);
    const target = findRequestTargets(request);
    if (target.message && target.message.status === "streaming") {
      target.message.status = "done";
      target.message.stopped = true;
      target.message.finishReason = "cancelled";
      ensureSearchState(target.message).searching = false;
      if (target.message.reasoning && !target.message.reasoningMs) {
        target.message.reasoningMs = Date.now() - request.startedAt;
      }
    }
    if (target.conversation) target.conversation.updatedAt = Date.now();
    ui.autoFollow = false;
    state.activeRequest = null;
    ui.cancelPending = false;
    state.phase = "idle";
    saveConversationsNow();
    renderAll({ scroll: false });
  }

  function onNativeChatDelta(data) {
    const request = state.activeRequest;
    if (!request || !data || data.requestId !== request.id) return;
    const target = findRequestTargets(request);
    if (!target.message || target.message.status !== "streaming") return;
    const text = typeof data.text === "string" ? data.text : "";
    if (!text) return;
    if (data.kind === "reasoning") {
      target.message.reasoning = (target.message.reasoning || "") + text;
    } else {
      if (target.message.reasoning && !target.message.reasoningMs) {
        target.message.reasoningMs = Date.now() - request.startedAt;
      }
      target.message.content = (target.message.content || "") + text;
    }
    scheduleStreamUpdate();
    scheduleConversationSave();
  }

  function onNativeChatSearch(data) {
    const request = state.activeRequest;
    if (!request || !data || data.requestId !== request.id) return;
    const target = findRequestTargets(request);
    if (!target.message || target.message.status !== "streaming") return;
    const search = ensureSearchState(target.message);
    if (data.phase === "started") {
      search.searching = true;
      if (Array.isArray(data.queries)) data.queries.forEach((query) => addSearchQuery(search, query));
    } else if (data.phase === "completed") {
      search.searching = false;
      if (Array.isArray(data.sources)) data.sources.forEach((source) => addSearchSource(search, source));
      if (data.page) addSearchSource(search, data.page);
    } else if (data.phase === "citations") {
      if (Array.isArray(data.citations)) data.citations.forEach((citation) => addSearchSource(search, citation));
    }
    scheduleStreamUpdate();
    scheduleConversationSave();
  }

  function scheduleStreamUpdate() {
    if (ui.streamRaf) return;
    ui.streamRaf = requestAnimationFrame(() => {
      ui.streamRaf = 0;
      const request = state.activeRequest;
      if (!request) return;
      const target = findRequestTargets(request);
      if (target.message && target.conversation && target.conversation.id === state.currentId) {
        replaceMessageElement(target.message);
      }
    });
  }

  function onNativeChatDone(data) {
    const request = state.activeRequest;
    if (!request || !data || data.requestId !== request.id) return;
    clearTimeout(request.cancelFallback);
    const target = findRequestTargets(request);
    const message = target.message;
    const conversation = target.conversation;
    if (message) {
      ensureSearchState(message).searching = false;
      if (message.reasoning && !message.reasoningMs) message.reasoningMs = Date.now() - request.startedAt;
      if (message.status === "streaming") {
        const finishReason = typeof data.finishReason === "string" ? data.finishReason : request.cancelRequested ? "cancelled" : "stop";
        if (finishReason === "cancelled" || request.cancelRequested) {
          message.status = "done";
          message.stopped = true;
          message.finishReason = "cancelled";
        } else if ((message.content || "").trim().length) {
          message.status = "done";
          message.finishReason = finishReason;
        } else {
          message.status = "error";
          message.error = {
            code: "empty_response",
            message: message.reasoning && message.reasoning.trim() ? "只收到了思考过程，没有收到最终回答。请重试。" : "没有收到回复，请重试。",
          };
        }
      }
      if (conversation) conversation.updatedAt = Date.now();
    }
    ui.autoFollow = false;
    state.activeRequest = null;
    ui.cancelPending = false;
    state.phase = "idle";
    if (request.cancelRequested) showToast("已停止生成");
    if (message && conversation && conversation.id === state.currentId) replaceMessageElement(message);
    renderComposer();
    if (ui.drawerOpen) renderDrawer();
    saveConversationsNow();
  }

  function onNativeChatError(data) {
    const request = state.activeRequest;
    if (!request || !data || data.requestId !== request.id) return;
    if (request.cancelRequested) {
      finalizeLocalCancel(request.id);
      return;
    }
    clearTimeout(request.cancelFallback);
    const target = findRequestTargets(request);
    const message = target.message;
    const conversation = target.conversation;
    if (message) {
      ensureSearchState(message).searching = false;
      if (message.reasoning && !message.reasoningMs) message.reasoningMs = Date.now() - request.startedAt;
      message.status = "error";
      message.error = {
        code: typeof data.code === "string" ? data.code : "error",
        message: typeof data.message === "string" && data.message ? data.message : "请求失败，请稍后重试。",
      };
      message.stopped = false;
    }
    if (conversation) conversation.updatedAt = Date.now();
    ui.autoFollow = false;
    state.activeRequest = null;
    ui.cancelPending = false;
    state.phase = "idle";
    if (message && conversation && conversation.id === state.currentId) replaceMessageElement(message);
    renderComposer();
    if (ui.drawerOpen) renderDrawer();
    saveConversationsNow();
  }

  /* ───────────────────────── chat message actions ───────────────────────── */

  function handleMessagesClick(event) {
    const anchor = event.target.closest("a[href]");
    if (anchor) {
      event.preventDefault();
      const href = anchor.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) {
        try {
          bridge.openUrl(href);
        } catch (_) {
          showToast("无法打开这个链接");
        }
      } else {
        showToast("仅支持打开网页链接");
      }
      return;
    }
    const actionEl = event.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (action === "copy-code") {
      const code = actionEl.closest(".code-block")?.querySelector("pre code");
      if (!code) return;
      copyText(code.textContent || "");
      actionEl.classList.add("is-copied");
      const label = actionEl.querySelector("span");
      if (label) label.textContent = "已复制";
      setTimeout(() => {
        if (!actionEl.isConnected) return;
        actionEl.classList.remove("is-copied");
        if (label) label.textContent = "复制";
      }, 1600);
      return;
    }
    if (action === "open-settings") {
      openSettings();
      return;
    }
    const conversation = currentConversation();
    if (!conversation) return;
    const messageId = actionEl.dataset.msgId;
    const message = findMessage(conversation, messageId);
    if (action === "toggle-reasoning" && message) {
      ui.reasoningOverrides.set(message.id, !isReasoningOpen(message));
      replaceMessageElement(message);
      return;
    }
    if (action === "retry") {
      if (messageId) regenerateMessage(messageId);
      return;
    }
    if (!message) return;
    if (action === "copy") {
      copyText(message.content || "");
      return;
    }
    if (action === "share") {
      try {
        bridge.shareText(message.content || "");
      } catch (_) {
        showToast("无法调起分享");
      }
      return;
    }
    if (action === "regenerate") {
      regenerateMessage(message.id);
      return;
    }
    if (action === "like" || action === "dislike") {
      const wanted = action === "like" ? "up" : "down";
      message.feedback = message.feedback === wanted ? null : wanted;
      saveConversationsNow();
      replaceMessageElement(message);
    }
  }

  function copyText(text) {
    try {
      bridge.copyText(String(text || ""));
      showToast("已复制");
    } catch (_) {
      showToast("复制失败，请重试");
    }
  }

  function handleMessagesScroll() {
    const gap = els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight;
    ui.autoFollow = gap < 72;
    updateScrollButton();
  }

  /* ───────────────────────── drawer ───────────────────────── */

  function openDrawer() {
    if (ui.drawerOpen || ui.settingsOpen || isSpeechBusy() || !els.modalRoot.hidden) return;
    ui.drawerOpen = true;
    renderDrawer();
    els.historyList.scrollTop = 0;
    els.drawer.classList.add("is-open");
    els.drawerScrim.classList.add("is-open");
    els.drawer.removeAttribute("inert");
    els.drawer.setAttribute("aria-hidden", "false");
    els.menuBtn.setAttribute("aria-expanded", "true");
    syncBackgroundInert();
    setTimeout(() => {
      if (ui.drawerOpen) els.drawerCloseBtn.focus({ preventScroll: true });
    }, 330);
  }

  function closeDrawer(options) {
    const opts = options || {};
    if (!ui.drawerOpen) return;
    ui.drawerOpen = false;
    els.drawer.classList.remove("is-open");
    els.drawerScrim.classList.remove("is-open");
    els.drawer.setAttribute("inert", "");
    els.drawer.setAttribute("aria-hidden", "true");
    els.menuBtn.setAttribute("aria-expanded", "false");
    syncBackgroundInert();
    if (opts.restoreFocus !== false) els.menuBtn.focus({ preventScroll: true });
  }

  function newChat(options) {
    const opts = options || {};
    if (isSpeechBusy()) {
      showToast("正在识别语音，请稍候");
      return;
    }
    if (state.activeRequest) {
      showToast("正在回复中，请先点击底部按钮停止生成");
      return;
    }
    if (ui.drawerOpen) closeDrawer({ restoreFocus: opts.fromDrawer ? false : true });
    if (state.currentId === null && !currentConversation()) {
      if (!opts.fromDrawer) renderAll({ scroll: false });
      return;
    }
    state.currentId = null;
    ui.autoFollow = true;
    ui.reasoningOverrides.clear();
    renderAll({ scroll: false });
    requestAnimationFrame(() => {
      els.homeView.scrollTop = 0;
    });
  }

  function openConversation(conversationId) {
    if (isSpeechBusy()) {
      showToast("正在识别语音，请稍候");
      return;
    }
    if (conversationId === state.currentId) {
      closeDrawer();
      return;
    }
    if (state.activeRequest) {
      showToast("正在回复中，请先点击底部按钮停止生成");
      return;
    }
    const conversation = findConversation(conversationId);
    if (!conversation) return;
    state.currentId = conversationId;
    ui.autoFollow = true;
    closeDrawer({ restoreFocus: false });
    renderAll({ scroll: true });
    saveConversationsNow();
  }

  function askDeleteConversation(conversationId) {
    if (isSpeechBusy()) return;
    const conversation = findConversation(conversationId);
    if (!conversation) return;
    if (state.activeRequest && state.activeRequest.convId === conversationId) {
      showToast("正在回复中，请先停止生成");
      return;
    }
    showConfirm({
      iconName: "trash",
      tone: "danger",
      title: "删除这条会话？",
      message: "“" + conversation.title + "”及其中的全部消息将从本机移除，且无法恢复。",
      confirmLabel: "删除",
      onConfirm: () => deleteConversation(conversationId),
    });
  }

  function deleteConversation(conversationId) {
    const index = state.conversations.findIndex((conversation) => conversation.id === conversationId);
    if (index < 0) return;
    state.conversations.splice(index, 1);
    if (state.currentId === conversationId) state.currentId = null;
    saveConversationsNow();
    renderAll({ scroll: false });
    if (ui.drawerOpen) renderDrawer();
    showToast("会话已删除");
  }

  function askClearAll() {
    if (isSpeechBusy() || state.activeRequest || !state.conversations.length) {
      if (state.activeRequest) showToast("正在回复中，请先停止生成");
      return;
    }
    showConfirm({
      iconName: "trash",
      tone: "danger",
      title: "清空全部会话？",
      message: "所有历史会话都会从本机删除，且无法恢复。",
      confirmLabel: "全部清空",
      onConfirm: () => {
        state.conversations = [];
        state.currentId = null;
        ui.reasoningOverrides.clear();
        saveConversationsNow();
        renderAll({ scroll: false });
        if (ui.drawerOpen) renderDrawer();
        showToast("历史会话已清空");
      },
    });
  }

  function handleHistoryClick(event) {
    const deleteButton = event.target.closest("[data-history-delete]");
    if (deleteButton) {
      askDeleteConversation(deleteButton.dataset.historyDelete);
      return;
    }
    const openButton = event.target.closest("[data-history-open]");
    if (openButton) openConversation(openButton.dataset.historyOpen);
  }

  /* ───────────────────────── settings ───────────────────────── */

  function clearFieldError(field) {
    const errorEl = field === "apiKey" ? els.apiKeyError : els.baseUrlError;
    const shell = field === "apiKey" ? els.apiKeyShell : els.baseUrlShell;
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }
    if (shell) shell.classList.remove("is-error");
  }

  function showFieldError(field, message) {
    const errorEl = field === "apiKey" ? els.apiKeyError : els.baseUrlError;
    const shell = field === "apiKey" ? els.apiKeyShell : els.baseUrlShell;
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
    if (shell) shell.classList.add("is-error");
  }

  function clearAllFieldErrors() {
    clearFieldError("apiKey");
    clearFieldError("baseUrl");
  }

  function hideTestResult() {
    els.testResult.hidden = true;
    els.testResult.textContent = "";
    els.testResult.className = "test-result";
  }

  function showTestResult(ok, message) {
    els.testResult.hidden = false;
    els.testResult.className = "test-result " + (ok ? "is-success" : "is-error");
    els.testResult.innerHTML = icon(ok ? "check-circle" : "alert") + "<span>" + escapeHtml(message) + "</span>";
  }

  function setTestButtonsLoading(loading) {
    els.testBtn.disabled = loading;
    els.saveBtn.disabled = loading;
    els.testBtn.classList.toggle("is-loading", loading);
    els.testBtn.querySelector(".btn-label").textContent = loading ? "测试中…" : "测试连接";
  }

  function clearTestTimer() {
    if (ui.testTimeout) {
      clearTimeout(ui.testTimeout);
      ui.testTimeout = null;
    }
  }

  function resetTestUi() {
    clearTestTimer();
    ui.testInFlight = false;
    ui.testRequestId = null;
    setTestButtonsLoading(false);
    hideTestResult();
  }

  function validateSettingsForm() {
    clearAllFieldErrors();
    hideTestResult();
    const rawKey = els.apiKeyInput.value.trim();
    const rawBase = els.baseUrlInput.value.trim();
    let firstInvalid = null;
    if (rawKey) {
      if (/^bearer\s+/i.test(rawKey)) {
        showFieldError("apiKey", "只需填写 API Key 本身，不要包含 Bearer 前缀。");
        firstInvalid = firstInvalid || els.apiKeyInput;
      } else if (/\s/.test(rawKey)) {
        showFieldError("apiKey", "API Key 中不应包含空格或换行。");
        firstInvalid = firstInvalid || els.apiKeyInput;
      }
    } else if (!state.settings.hasKey) {
      showFieldError("apiKey", "请输入 API Key。");
      firstInvalid = firstInvalid || els.apiKeyInput;
    }
    const normalized = normalizeBaseUrl(rawBase);
    if (!normalized.ok) {
      showFieldError("baseUrl", normalized.error);
      firstInvalid = firstInvalid || els.baseUrlInput;
    }
    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: false });
      return null;
    }
    return { rawKey, rawBase, normalizedBase: normalized.value };
  }

  function showSettingsError(error) {
    const text = String(error || "保存失败，请重试。");
    if (/key|密钥/i.test(text)) {
      showFieldError("apiKey", text);
      els.apiKeyInput.focus({ preventScroll: false });
    } else if (/地址|url|https/i.test(text)) {
      showFieldError("baseUrl", text);
      els.baseUrlInput.focus({ preventScroll: false });
    } else {
      showTestResult(false, text);
    }
  }

  function openSettings() {
    if (ui.settingsOpen || isSpeechBusy() || !els.modalRoot.hidden) return;
    if (ui.drawerOpen) closeDrawer({ restoreFocus: false });
    ui.focusBeforeSettings = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    resetSettingsForm();
    ui.settingsOpen = true;
    els.settingsView.classList.add("is-open");
    els.settingsView.removeAttribute("inert");
    els.settingsView.setAttribute("aria-hidden", "false");
    syncBackgroundInert();
    setTimeout(() => {
      if (!ui.settingsOpen || !els.modalRoot.hidden) return;
      if (!state.settings.hasKey) els.apiKeyInput.focus({ preventScroll: true });
      else els.settingsBackBtn.focus({ preventScroll: true });
    }, 350);
  }

  function resetSettingsForm() {
    clearTestTimer();
    ui.testInFlight = false;
    ui.testRequestId = null;
    setTestButtonsLoading(false);
    hideTestResult();
    clearAllFieldErrors();
    els.apiKeyInput.value = "";
    els.apiKeyInput.type = "password";
    els.toggleKeyVisibility.setAttribute("aria-label", "显示 API Key");
    els.toggleKeyVisibility.querySelector("use").setAttribute("href", "#i-eye");
    els.baseUrlInput.value = state.settings.baseUrl || DEFAULT_BASE;
    els.savedKeyNote.hidden = !state.settings.hasKey;
    els.savedKeyNote.textContent = state.settings.hasKey ? "已保存 " + (state.settings.keyHint || "") : "";
    els.clearKeyBtn.hidden = !state.settings.hasKey;
    els.apiKeyInput.placeholder = state.settings.hasKey ? "输入新密钥以替换" : "sk-...";
    els.settingsView.querySelector(".settings-body").scrollTop = 0;
  }

  function closeSettings(options) {
    const opts = options || {};
    if (!ui.settingsOpen) return;
    clearTestTimer();
    ui.testRequestId = null;
    ui.testInFlight = false;
    ui.settingsOpen = false;
    els.settingsView.classList.remove("is-open");
    els.settingsView.setAttribute("aria-hidden", "true");
    els.settingsView.setAttribute("inert", "");
    if (document.activeElement && els.settingsView.contains(document.activeElement)) document.activeElement.blur();
    els.apiKeyInput.value = "";
    els.apiKeyInput.type = "password";
    if (!opts.keepPending) ui.pendingPrompt = null;
    syncBackgroundInert();
    if (opts.restoreFocus !== false) {
      const previous = ui.focusBeforeSettings;
      ui.focusBeforeSettings = null;
      if (previous && previous.isConnected && previous.getClientRects().length > 0 && !previous.closest("[inert]")) {
        previous.focus({ preventScroll: true });
      } else if (els.talkButton.getClientRects().length > 0 && !els.talkButton.closest("[inert]")) {
        els.talkButton.focus({ preventScroll: true });
      }
    }
  }

  function handleSettingsSubmit(event) {
    event.preventDefault();
    if (ui.testInFlight) return;
    const values = validateSettingsForm();
    if (!values) return;
    let result;
    try {
      result = parseJson(
        bridge.saveSettings(JSON.stringify({ apiKey: values.rawKey, baseUrl: values.rawBase || DEFAULT_BASE, clearKey: false })),
        null
      );
    } catch (_) {
      result = null;
    }
    if (!result || result.ok !== true) {
      showSettingsError(result && result.error ? result.error : "保存失败，请重试。");
      return;
    }
    state.settings = normalizeSettings(result.settings);
    els.apiKeyInput.value = "";
    const pending = ui.pendingPrompt;
    ui.pendingPrompt = null;
    renderAll({ scroll: false });
    if (ui.drawerOpen) renderDrawer();
    closeSettings({ restoreFocus: !pending });
    if (pending) {
      showToast("API 已保存，正在发送刚才的话…");
      setTimeout(() => submitPrompt(pending, { source: "pending" }), 140);
    } else {
      showToast("API 已保存，按住说话即可开始");
    }
  }

  function testConnection() {
    if (ui.testInFlight) return;
    const values = validateSettingsForm();
    if (!values) return;
    const requestId = makeId("t");
    let result;
    try {
      result = parseJson(bridge.startTest(requestId, values.rawKey, values.rawBase || DEFAULT_BASE), null);
    } catch (_) {
      result = null;
    }
    if (!result || result.ok !== true) {
      showTestResult(false, result && result.message ? result.message : "无法开始测试，请重试。");
      return;
    }
    ui.testInFlight = true;
    ui.testRequestId = requestId;
    hideTestResult();
    setTestButtonsLoading(true);
    clearTestTimer();
    ui.testTimeout = setTimeout(() => {
      if (ui.testRequestId === requestId) finishTest(requestId, false, "连接超时，请检查网络后重试。");
    }, 22000);
  }

  function finishTest(requestId, ok, message) {
    if (ui.testRequestId !== requestId) return;
    clearTestTimer();
    ui.testInFlight = false;
    ui.testRequestId = null;
    setTestButtonsLoading(false);
    showTestResult(!!ok, message || (ok ? "连接成功" : "连接失败，请检查设置后重试。"));
  }

  function removeSavedKey() {
    if (!state.settings.hasKey) return;
    showConfirm({
      iconName: "trash",
      tone: "danger",
      title: "移除已保存的 API Key？",
      message: "移除后需要重新填写 API Key，才能继续语音对话。历史会话不会被删除。",
      confirmLabel: "移除",
      onConfirm: () => {
        let result = null;
        try {
          result = parseJson(
            bridge.saveSettings(JSON.stringify({ apiKey: "", baseUrl: state.settings.baseUrl, clearKey: true })),
            null
          );
        } catch (_) {
          result = null;
        }
        if (!result || result.ok !== true) {
          showSettingsError(result && result.error ? result.error : "移除失败，请重试。");
          return;
        }
        state.settings = normalizeSettings(result.settings);
        els.apiKeyInput.value = "";
        els.savedKeyNote.hidden = true;
        els.savedKeyNote.textContent = "";
        els.clearKeyBtn.hidden = true;
        els.apiKeyInput.placeholder = "sk-...";
        renderAll({ scroll: false });
        if (ui.drawerOpen) renderDrawer();
        showToast("已移除 API Key");
        els.apiKeyInput.focus({ preventScroll: true });
      },
    });
  }

  /* ───────────────────────── modal / toast ───────────────────────── */

  function showToast(text, duration) {
    if (!els.toast) return;
    const message = String(text || "").trim();
    if (!message) return;
    els.toast.textContent = message;
    els.toast.classList.add("is-visible");
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => {
      els.toast.classList.remove("is-visible");
    }, typeof duration === "number" ? duration : 2300);
  }

  function showModal(config) {
    if (!els.modalRoot) return;
    if (ui.modal) closeModal({ restoreFocus: false });
    const options = config || {};
    const actions = Array.isArray(options.actions) ? options.actions : [{ label: "知道了", primary: true }];
    ui.modal = { actions, lastFocus: document.activeElement && document.activeElement !== document.body ? document.activeElement : null };
    els.modalRoot.innerHTML =
      '<div class="modal-scrim" data-modal-dismiss="true"></div>' +
      '<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="modalTitle" aria-describedby="modalMessage" tabindex="-1">' +
        '<div class="modal-icon' + (options.tone ? " is-" + options.tone : "") + '">' + icon(options.iconName || "info") + "</div>" +
        '<h2 id="modalTitle" class="modal-title">' + escapeHtml(options.title || "") + "</h2>" +
        '<p id="modalMessage" class="modal-message">' + escapeHtml(options.message || "") + "</p>" +
        '<div class="modal-actions">' +
          actions
            .map((action, index) => {
              const cls = "modal-btn" + (action.danger ? " is-danger" : action.primary ? " is-primary" : "");
              return '<button type="button" class="' + cls + '" data-modal-index="' + index + '">' + escapeHtml(action.label) + "</button>";
            })
            .join("") +
        "</div>" +
      "</div>";
    els.modalRoot.hidden = false;
    syncBackgroundInert();
    const card = els.modalRoot.querySelector(".modal-card");
    if (card) card.focus({ preventScroll: true });
  }

  function closeModal(options) {
    const opts = options || {};
    if (!ui.modal) return;
    const previous = ui.modal.lastFocus;
    ui.modal = null;
    els.modalRoot.hidden = true;
    els.modalRoot.innerHTML = "";
    syncBackgroundInert();
    if (opts.restoreFocus !== false && previous && previous.isConnected && previous.getClientRects().length > 0 && !previous.closest("[inert]")) {
      try {
        previous.focus({ preventScroll: true });
      } catch (_) {
        /* ignore */
      }
    }
  }

  function chooseModalAction(index) {
    if (!ui.modal) return;
    const action = ui.modal.actions[index];
    if (!action) return;
    const previous = ui.modal.lastFocus;
    ui.modal = null;
    els.modalRoot.hidden = true;
    els.modalRoot.innerHTML = "";
    syncBackgroundInert();
    if (typeof action.onClick === "function") action.onClick();
    if (previous && !action.onClick && previous.isConnected && previous.getClientRects().length > 0 && !previous.closest("[inert]")) {
      try {
        previous.focus({ preventScroll: true });
      } catch (_) {
        /* ignore */
      }
    }
  }

  function showConfirm(config) {
    const options = config || {};
    showModal({
      iconName: options.iconName || "alert",
      tone: options.tone || "danger",
      title: options.title || "请确认",
      message: options.message || "",
      actions: [
        { label: options.cancelLabel || "取消" },
        { label: options.confirmLabel || "确定", danger: options.danger !== false, primary: options.danger === false, onClick: options.onConfirm },
      ],
    });
  }

  function trapModalFocus(event) {
    if (event.key !== "Tab" || els.modalRoot.hidden) return;
    const focusable = Array.from(els.modalRoot.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"))
      .filter((node) => !node.disabled && node.getClientRects().length > 0);
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !els.modalRoot.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !els.modalRoot.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ───────────────────────── native events / back ───────────────────────── */

  function onNativeEvent(eventName, rawData) {
    const data = rawData && typeof rawData === "object" ? rawData : {};
    switch (eventName) {
      case "chatDelta":
        onNativeChatDelta(data);
        break;
      case "chatSearch":
        onNativeChatSearch(data);
        break;
      case "chatDone":
        onNativeChatDone(data);
        break;
      case "chatError":
        onNativeChatError(data);
        break;
      case "speechPartial":
        onNativeSpeechPartial(data);
        break;
      case "speechFinal":
        onNativeSpeechFinal(data);
        break;
      case "speechError":
        onNativeSpeechError(data);
        break;
      case "micPermission": {
        const wasGranted = state.runtime.micGranted;
        state.runtime.micGranted = !!data.granted;
        if (typeof data.speechAvailable === "boolean") state.runtime.speechAvailable = data.speechAvailable;
        updateStateBanner();
        const reason = ui.micPromptReason;
        ui.micPromptReason = null;
        if (state.runtime.micGranted) {
          if (!wasGranted) showToast("麦克风已开启，按住说话吧");
        } else if (reason === "user") {
          showPermissionDialog();
        }
        break;
      }
      case "settingsTestResult":
        if (data.requestId && data.requestId === ui.testRequestId) {
          finishTest(data.requestId, !!data.ok, data.message || (data.ok ? "连接成功" : "连接失败"));
        }
        break;
      case "hostResume": {
        const before = state.runtime.micGranted;
        syncRuntimeFromBridge();
        updateStateBanner();
        if (!before && state.runtime.micGranted) showToast("麦克风已开启，按住说话吧");
        break;
      }
      default:
        break;
    }
  }

  function handleBack() {
    if (!els.modalRoot.hidden) {
      closeModal();
      return true;
    }
    if (ui.settingsOpen) {
      closeSettings();
      return true;
    }
    if (ui.drawerOpen) {
      closeDrawer();
      return true;
    }
    if (isSpeechPhase(state.phase)) {
      cancelSpeech("back", false);
      return true;
    }
    return false;
  }

  /* ───────────────────────── inert / focus helpers ───────────────────────── */

  function setInert(node, inert) {
    if (!node) return;
    if (inert) node.setAttribute("inert", "");
    else node.removeAttribute("inert");
    try {
      node.inert = inert;
    } catch (_) {
      /* older engines use the attribute only */
    }
  }

  function syncBackgroundInert() {
    const modalOpen = !!ui.modal;
    const backgroundLocked = modalOpen || ui.settingsOpen || ui.drawerOpen;
    setInert(els.topbar, backgroundLocked);
    setInert(els.mainArea, backgroundLocked);
    setInert(els.composer, backgroundLocked);
    setInert(els.stateBanner, backgroundLocked);
    setInert(els.drawer, modalOpen || ui.settingsOpen || !ui.drawerOpen);
    setInert(els.drawerScrim, modalOpen || ui.settingsOpen || !ui.drawerOpen);
    setInert(els.settingsView, modalOpen || !ui.settingsOpen);
  }

  /* ───────────────────────── events / boot ───────────────────────── */

  function cacheElements() {
    [
      "app", "headerTitle", "menuBtn", "menuNotice", "newChatBtn", "homeView", "apiSetupCard",
      "chatView", "messages", "scrollBottomBtn", "composer", "listeningPanel", "listeningKicker", "listeningHint", "listeningText",
      "voiceComposer", "textComposer", "toTextModeBtn", "toVoiceModeBtn", "textInput", "sendButton",
      "talkButton", "talkIcon", "talkLabel", "talkSide", "thinkToggle", "searchToggle", "thinkR1", "modelTag", "drawerScrim", "drawer", "drawerCloseBtn",
      "drawerNewChatBtn", "clearAllBtn", "historyList", "settingsBtn", "settingsEntryStatus", "settingsView", "settingsBackBtn",
      "settingsForm", "apiKeyInput", "apiKeyShell", "apiKeyError", "savedKeyNote", "toggleKeyVisibility", "getKeyBtn", "baseUrlInput",
      "baseUrlShell", "baseUrlError", "testResult", "testBtn", "saveBtn", "clearKeyBtn", "modalRoot", "toast",
    ].forEach((id) => {
      els[id] = document.getElementById(id);
    });
    els.topbar = document.querySelector(".topbar");
    els.mainArea = document.querySelector(".main-area");
    els.homeInner = els.homeView.querySelector(".home-inner");
  }

  function createStateBanner() {
    const banner = document.createElement("div");
    banner.id = "stateBanner";
    banner.className = "state-banner";
    banner.hidden = true;
    els.mainArea.parentNode.insertBefore(banner, els.mainArea);
    els.stateBanner = banner;
    banner.addEventListener("click", (event) => {
      const button = event.target.closest("[data-banner-action]");
      if (!button) return;
      syncRuntimeFromBridge();
      if (state.runtime.micGranted) {
        updateStateBanner();
        return;
      }
      requestMicPermission("user");
    });
  }

  function maybeAutoRequestMic() {
    if (state.runtime.micGranted || prefs.askedMic || !ui.initialized) return;
    if (!state.runtime.speechAvailable) return;
    requestMicPermission("auto");
  }

  function bindEvents() {
    els.menuBtn.addEventListener("click", openDrawer);
    els.newChatBtn.addEventListener("click", () => newChat({}));
    els.drawerCloseBtn.addEventListener("click", () => closeDrawer());
    els.drawerScrim.addEventListener("click", () => closeDrawer());
    els.drawerNewChatBtn.addEventListener("click", () => newChat({ fromDrawer: true }));
    els.historyList.addEventListener("click", handleHistoryClick);
    els.clearAllBtn.addEventListener("click", askClearAll);
    els.settingsBtn.addEventListener("click", () => {
      if (ui.settingsOpen) return;
      closeDrawer({ restoreFocus: false });
      openSettings();
    });
    els.apiSetupCard.addEventListener("click", openSettings);
    els.settingsBackBtn.addEventListener("click", () => closeSettings());
    els.settingsForm.addEventListener("submit", handleSettingsSubmit);
    els.testBtn.addEventListener("click", testConnection);
    els.clearKeyBtn.addEventListener("click", removeSavedKey);
    els.getKeyBtn.addEventListener("click", () => {
      try {
        bridge.openUrl("https://platform.deepseek.com/api_keys");
      } catch (_) {
        showToast("无法打开网页");
      }
    });
    els.toggleKeyVisibility.addEventListener("click", () => {
      const showing = els.apiKeyInput.type === "text";
      els.apiKeyInput.type = showing ? "password" : "text";
      els.toggleKeyVisibility.setAttribute("aria-label", showing ? "显示 API Key" : "隐藏 API Key");
      els.toggleKeyVisibility.querySelector("use").setAttribute("href", showing ? "#i-eye" : "#i-eye-off");
    });
    els.apiKeyInput.addEventListener("input", () => {
      clearFieldError("apiKey");
      hideTestResult();
    });
    els.baseUrlInput.addEventListener("input", () => {
      clearFieldError("baseUrl");
      hideTestResult();
    });

    els.thinkToggle.addEventListener("click", () => {
      if (isSpeechBusy()) return;
      state.thinking = !state.thinking;
      prefs.thinking = state.thinking;
      savePrefs();
      renderComposer();
      showToast(
        state.thinking
          ? state.webSearch ? "已开启深度思考搜索 · deepseek-flash" : "已开启深度思考 · deepseek-reasoner"
          : state.webSearch ? "已切换为联网搜索 · deepseek-flash" : "已切换为快速回答 · deepseek-chat"
      );
    });

    els.searchToggle.addEventListener("click", () => {
      if (isSpeechBusy()) return;
      state.webSearch = !state.webSearch;
      prefs.webSearch = state.webSearch;
      savePrefs();
      renderComposer();
      showToast(state.webSearch ? "已开启联网搜索 · deepseek-flash" : "已关闭联网搜索");
    });

    els.talkButton.addEventListener("pointerdown", onTalkPointerDown);
    els.talkButton.addEventListener("pointermove", onTalkPointerMove);
    els.talkButton.addEventListener("pointerup", onTalkPointerUp);
    els.talkButton.addEventListener("pointercancel", (event) => {
      if (ui.hold && event.pointerId === ui.hold.pointerId) cancelSpeech("pointercancel", false);
    });
    els.talkButton.addEventListener("lostpointercapture", (event) => {
      if (ui.hold && ui.hold.pointerId === event.pointerId && (state.phase === "holding" || state.phase === "cancel")) {
        cancelSpeech("capture_lost", false);
      }
    });
    els.talkButton.addEventListener("click", () => {
      if (state.phase === "generating") {
        stopGeneration();
        return;
      }
      if (performance.now() - ui.lastHoldEndedAt < 650) return;
      if (state.phase === "idle") showToast("按住说话，松开发送");
    });
    els.talkButton.addEventListener("keydown", (event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      if (event.repeat) {
        if (isSpeechBusy() || state.phase === "generating") event.preventDefault();
        return;
      }
      if (state.phase === "generating") {
        event.preventDefault();
        ui.keyboardKey = event.key;
        stopGeneration();
        return;
      }
      if (state.phase !== "idle") {
        ui.lastHoldEndedAt = performance.now();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      if (!state.settings.hasKey) {
        ui.lastHoldEndedAt = performance.now();
        showToast("请先填写 DeepSeek API Key，再按住说话");
        openSettings();
        return;
      }
      syncRuntimeFromBridge();
      updateStateBanner();
      if (!state.runtime.micGranted) {
        ui.lastHoldEndedAt = performance.now();
        requestMicPermission("user");
        return;
      }
      ui.keyboardKey = event.key;
      ui.lastHoldEndedAt = 0;
      startHold("keyboard", null);
    });
    els.talkButton.addEventListener("keyup", (event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      if (ui.keyboardKey !== event.key) return;
      event.preventDefault();
      const key = ui.keyboardKey;
      ui.keyboardKey = null;
      if (ui.hold && ui.hold.pointerId === "keyboard" && key === event.key) finishHold({ pointerId: "keyboard" }, false);
    });

    window.addEventListener("pointerup", (event) => {
      if (ui.hold && ui.hold.pointerId === event.pointerId) onTalkPointerUp(event);
    });
    window.addEventListener("pointercancel", (event) => {
      if (ui.hold && ui.hold.pointerId === event.pointerId) cancelSpeech("pointercancel", false);
    });
    window.addEventListener("blur", () => {
      if (isSpeechPhase(state.phase)) cancelSpeech("window_blur", false);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (isSpeechPhase(state.phase)) cancelSpeech("hidden", false);
      } else if (ui.initialized) {
        const before = state.runtime.micGranted;
        syncRuntimeFromBridge();
        updateStateBanner();
        if (!before && state.runtime.micGranted) showToast("麦克风已开启，按住说话吧");
      }
    });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (!els.modalRoot.hidden) {
          event.preventDefault();
          closeModal();
        } else if (ui.settingsOpen) {
          event.preventDefault();
          closeSettings();
        } else if (ui.drawerOpen) {
          event.preventDefault();
          closeDrawer();
        } else if (isSpeechPhase(state.phase)) {
          event.preventDefault();
          cancelSpeech("escape", true);
        }
      }
      trapModalFocus(event);
    });
    els.modalRoot.addEventListener("click", (event) => {
      const button = event.target.closest("[data-modal-index]");
      if (button) {
        chooseModalAction(Number(button.dataset.modalIndex));
        return;
      }
      if (event.target.matches("[data-modal-dismiss]")) closeModal();
    });
    els.messages.addEventListener("click", handleMessagesClick);
    els.messages.addEventListener("scroll", handleMessagesScroll, { passive: true });
    els.scrollBottomBtn.addEventListener("click", () => scrollToBottom("smooth"));
    els.toTextModeBtn.addEventListener("click", () => setInputMode("text", { focus: true }));
    els.toVoiceModeBtn.addEventListener("click", () => setInputMode("voice"));
    els.textComposer.addEventListener("submit", (event) => {
      event.preventDefault();
      if (state.phase === "generating") {
        stopGeneration();
        return;
      }
      sendTextMessage();
    });
    els.textInput.addEventListener("input", () => {
      resizeTextInput();
      syncSendButton();
    });
    els.textInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey) return;
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (state.phase === "generating") {
        showToast("正在回复中，请稍候");
        return;
      }
      sendTextMessage();
    });
    window.addEventListener("resize", () => {
      if (!els.chatView.hidden && ui.autoFollow && !state.activeRequest) {
        requestAnimationFrame(() => scrollToBottom("auto"));
      }
    });
    els.composer.addEventListener("contextmenu", (event) => {
      if (event.target.closest(".talk-button")) event.preventDefault();
    });
    window.addEventListener("pagehide", saveConversationsNow);
  }

  function showFatalBridgeMissing() {
    showModal({
      iconName: "info",
      tone: "",
      title: "请在应用内打开",
      message: "这是 DeepSeek 语音版的界面预览。请安装并打开安卓 APK，才能使用麦克风、API 设置与真实对话。",
      actions: [{ label: "知道了", primary: true }],
    });
  }

  function boot() {
    cacheElements();
    window.__native = { handle: onNativeEvent };
    window.__handleBack = handleBack;
    if (!bridge) {
      createStateBanner();
      bindEvents();
      updateStateBanner();
      showFatalBridgeMissing();
      return;
    }
    loadPrefs();
    state.thinking = !!prefs.thinking;
    state.webSearch = !!prefs.webSearch;
    createStateBanner();
    bindEvents();
    let bootData = null;
    try {
      bootData = parseJson(bridge.getBootstrap(), null);
    } catch (_) {
      bootData = null;
    }
    if (!bootData || typeof bootData !== "object") {
      showModal({
        iconName: "alert",
        tone: "danger",
        title: "应用初始化失败",
        message: "无法连接到本地服务。请重新加载应用后再试。",
        actions: [{ label: "重新加载", primary: true, onClick: () => window.location.reload() }, { label: "关闭" }],
      });
      return;
    }
    state.settings = normalizeSettings(bootData.settings);
    state.runtime.micGranted = !!bootData.micGranted;
    state.runtime.speechAvailable = bootData.speechAvailable !== false;
    state.runtime.sdkInt = finiteNumber(bootData.sdkInt, 0);
    state.conversations = loadConversations();
    state.currentId = null;
    state.inputMode = "voice";
    ui.initialized = true;
    syncBackgroundInert();
    renderDrawer();
    renderAll({ scroll: false });
    updateStateBanner();
    maybeAutoRequestMic();
  }

  boot();
})();
