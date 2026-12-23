const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const ROOT = path.resolve(__dirname, "..");
let chromium;
try {
  ({ chromium } = require("playwright-core"));
} catch (_) {
  ({ chromium } = require(path.join(ROOT, ".tools", "webtest", "node_modules", "playwright-core")));
}
const { installMock } = require("./mock-bridge.cjs");

const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PAGE_URL = pathToFileURL(path.join(ROOT, "web", "index.html")).href;
const SHOTS = path.join(ROOT, "artifacts", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function newApp(browser, config, viewport) {
  const context = await browser.newContext({
    viewport: viewport || { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "zh-CN",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push("PAGEERROR: " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push("CONSOLE: " + message.text());
  });
  await page.addInitScript(installMock, config || {});
  await page.goto(PAGE_URL, { waitUntil: "load" });
  await page.waitForFunction(() => window.__native && window.__mock && document.getElementById("voiceComposer") && document.getElementById("textInput"));
  await page.waitForTimeout(80);
  return { context, page, errors };
}

function expectNoErrors(errors, label) {
  assert.deepEqual(errors, [], label + " produced page errors");
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function switchToText(page) {
  if (!(await page.locator("#textComposer").isVisible())) {
    await page.locator("#toTextModeBtn").click();
    await page.waitForFunction(() => document.getElementById("textComposer").hidden === false && document.getElementById("voiceComposer").hidden === true);
  }
  await page.locator("#textInput").waitFor({ state: "visible" });
}

async function switchToVoice(page) {
  if (!(await page.locator("#voiceComposer").isVisible())) {
    await page.locator("#toVoiceModeBtn").click();
    await page.waitForFunction(() => document.getElementById("voiceComposer").hidden === false && document.getElementById("textComposer").hidden === true);
  }
}

async function typeAndSend(page, text, via) {
  await switchToText(page);
  await page.locator("#textInput").fill(text);
  if (via === "enter") await page.locator("#textInput").press("Enter");
  else await page.locator("#sendButton").click();
}

async function talkDown(page) {
  const box = await page.locator("#talkButton").boundingBox();
  assert.ok(box, "talk button has a layout box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  return { x, y, box };
}

async function waitForChatDone(page, expectedCalls) {
  await page.waitForFunction(
    (expected) => window.__mock.chatCalls.length === expected
      && document.getElementById("talkButton").classList.contains("is-idle")
      && document.querySelectorAll(".message-row.assistant .msg-actions").length >= 1,
    expectedCalls,
    { timeout: 7000 }
  );
}

async function fillSettingsAndSave(page, key, base) {
  await page.locator("#apiKeyInput").fill(key);
  if (base != null) await page.locator("#baseUrlInput").fill(base);
  await page.locator("#saveBtn").click();
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ["--allow-file-access-from-files", "--font-render-hinting=none"],
  });
  let passed = 0;
  async function test(name, fn) {
    const started = Date.now();
    try {
      await fn();
      passed++;
      console.log("PASS  " + name + "  (" + (Date.now() - started) + " ms)");
    } catch (error) {
      console.error("FAIL  " + name);
      console.error(error && error.stack ? error.stack : error);
      throw error;
    }
  }

  try {
    await test("首页：黑色极简、默认语音输入、无示例提问", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: false, micGranted: true });
      assert.equal(await page.locator(".hero-title").textContent(), "deepseek");
      assert.equal(await page.locator(".hero-subtitle").textContent(), "按住说话，或切换到文字输入");
      assert.equal(await page.locator("#headerTitle").textContent(), "新对话");
      assert.equal(await page.locator("#homeView").isVisible(), true);
      assert.equal(await page.locator("#chatView").isVisible(), false);
      assert.equal(await page.locator("#suggestionList, .suggestion-card, .home-bottom").count(), 0);
      assert.equal((await page.evaluate(() => document.body.innerText)).includes("试试这样问"), false);
      const colors = await page.evaluate(() => ({
        html: getComputedStyle(document.documentElement).backgroundColor,
        body: getComputedStyle(document.body).backgroundColor,
        app: getComputedStyle(document.getElementById("app")).backgroundColor,
        home: getComputedStyle(document.getElementById("homeView")).backgroundColor,
      }));
      assert.deepEqual(colors, { html: "rgb(0, 0, 0)", body: "rgb(0, 0, 0)", app: "rgb(0, 0, 0)", home: "rgb(0, 0, 0)" });
      assert.equal(await page.locator("#voiceComposer").isVisible(), true);
      assert.equal(await page.locator("#textComposer").isVisible(), false);
      assert.equal(await page.locator("#textInput").count(), 1, "text input exists in the DOM");
      assert.equal(await page.locator("#textInput").isVisible(), false, "text input stays hidden while voice mode is default");
      assert.equal(await page.locator("#talkLabel").textContent(), "按住说话");
      assert.equal(await page.locator("#app").getAttribute("data-input-mode"), "voice");
      assert.equal(await page.locator("#apiSetupCard").isVisible(), true);
      assert.equal((await page.locator("#apiSetupCard").textContent()).trim(), "连接 DeepSeek API");
      assert.equal(await page.locator("#apiReadyChip").count(), 0);
      await shot(page, "v11-01-home.png");
      expectNoErrors(errors, "dark home");
      await context.close();
    });

    await test("文字模式：默认隐藏、切换、输入发送、回车发送、切回语音", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: true, chatMode: "manual" });
      await page.locator("#toTextModeBtn").click();
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === "textInput");
      assert.equal(await page.locator("#textComposer").isVisible(), true);
      assert.equal(await page.locator("#voiceComposer").isVisible(), false);
      assert.equal(await page.locator("#sendButton").isDisabled(), true);
      assert.equal(await page.locator("#textInput").getAttribute("placeholder"), "输入消息…");
      assert.equal(await page.locator("#app").getAttribute("data-input-mode"), "text");

      await page.locator("#textInput").fill("你好，DeepSeek");
      await page.waitForFunction(() => document.getElementById("sendButton").disabled === false);
      await sleep(180);
      await shot(page, "v11-02-text-mode.png");
      await page.locator("#sendButton").click();
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1);
      const firstId = await page.evaluate(() => window.__mock.chatCalls[0].id);
      assert.equal(await page.locator(".user-bubble").textContent(), "你好，DeepSeek");
      assert.equal(await page.locator("#textInput").inputValue(), "");
      assert.match(await page.locator("#sendButton").getAttribute("class"), /is-stop/);
      assert.equal(await page.locator("#sendButton").isDisabled(), false);
      assert.equal(await page.locator("#sendButton").getAttribute("aria-label"), "停止生成");
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-generating");
      assert.equal(await page.locator("#talkButton").evaluate((el) => el.offsetParent === null), true, "the hidden voice button mirrors the generating state");
      assert.equal(await page.locator(".message-row.assistant .typing-indicator").count(), 1);
      const call = await page.evaluate(() => window.__mock.chatCalls[0]);
      assert.equal(call.messages.length, 1);
      assert.equal(call.messages[0].content, "你好，DeepSeek");
      assert.equal(call.thinking, false);

      await page.evaluate(({ id }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "你好！这是文字输入得到的回复。" });
        window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" });
      }, { id: firstId });
      await waitForChatDone(page, 1);
      assert.match(await page.locator(".message-row.assistant .markdown-body").innerText(), /文字输入得到的回复/);
      assert.equal(await page.locator("#sendButton").getAttribute("class"), "send-button");
      assert.equal(await page.locator("#sendButton").isDisabled(), true);
      assert.equal(await page.locator("#textInput").inputValue(), "");
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), "textInput", "focus stays in the text box for consecutive messages");

      await page.locator("#textInput").fill("第一行");
      await page.locator("#textInput").press("Shift+Enter");
      await page.keyboard.type("第二行");
      assert.equal(await page.locator("#textInput").inputValue(), "第一行\n第二行");
      const grown = await page.locator("#textInput").evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(grown > 38, "textarea auto-grows for a multiline draft");
      await page.locator("#textInput").press("Enter");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 2);
      const secondId = await page.evaluate(() => window.__mock.chatCalls[1].id);
      assert.equal(await page.locator(".user-bubble").count(), 2);
      assert.equal(await page.locator(".user-bubble").nth(1).textContent(), "第一行\n第二行");
      const secondCall = await page.evaluate(() => window.__mock.chatCalls[1]);
      assert.equal(secondCall.messages[1].role, "assistant");
      assert.equal(secondCall.messages.length, 3, "multi-turn context is sent on the second message");
      assert.equal(secondCall.messages[2].content, "第一行\n第二行");
      await page.evaluate(({ id }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "收到两行文字。" });
        window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" });
      }, { id: secondId });
      await page.waitForFunction(() => document.querySelectorAll(".message-row.assistant .msg-actions").length === 2 && document.getElementById("talkButton").classList.contains("is-idle"));
      assert.equal(await page.locator("#sendButton").getAttribute("class"), "send-button");
      assert.equal(await page.locator("#sendButton").isDisabled(), true);

      await page.locator("#toVoiceModeBtn").click();
      await page.waitForFunction(() => document.getElementById("voiceComposer").hidden === false && document.getElementById("textComposer").hidden === true);
      assert.equal(await page.locator("#talkLabel").textContent(), "按住说话");
      assert.equal(await page.locator("#app").getAttribute("data-input-mode"), "voice");
      assert.equal(await page.locator("#textInput").evaluate((el) => el.offsetParent === null), true);
      expectNoErrors(errors, "text mode");
      await context.close();
    });

    await test("文字输入无 Key：打开设置，保存后自动发送草稿", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: false, micGranted: true, chatChunks: [{ kind: "content", text: "当然可以，下面是一段简洁的自我介绍。", delay: 25 }] });
      await typeAndSend(page, "帮我写一段简洁的自我介绍", "button");
      await page.locator(".settings-view.is-open").waitFor();
      assert.equal(await page.evaluate(() => window.__mock.chatCalls.length), 0);
      assert.equal(await page.locator("#textInput").inputValue(), "", "pending text is held natively in app state, not left in the box");
      await page.waitForTimeout(450);
      await fillSettingsAndSave(page, "sk-pending-test-key-7788", "https://api.deepseek.com/");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1, null, { timeout: 3500 });
      await waitForChatDone(page, 1);
      assert.equal(await page.locator(".user-bubble").textContent(), "帮我写一段简洁的自我介绍");
      assert.match(await page.locator(".message-row.assistant .markdown-body").innerText(), /自我介绍/);
      assert.equal(await page.locator(".settings-view.is-open").count(), 0);
      assert.equal(await page.locator("#apiSetupCard").evaluate((el) => el.hidden), true);
      assert.equal(await page.locator("#apiReadyChip").count(), 0);
      expectNoErrors(errors, "pending text prompt");
      await context.close();
    });

    await test("按住说话：上滑取消、松开识别并自动发送、按钮状态", async () => {
      const finalText = "请用三句话介绍一下 DeepSeek";
      const { context, page, errors } = await newApp(browser, {
        hasKey: true,
        micGranted: true,
        finalText,
        partials: [],
        finalDelay: 70,
        chatChunks: [
          { kind: "content", text: "DeepSeek 是一家专注", delay: 240 },
          { kind: "content", text: "人工智能研究的公司。\n\n它致力于探索 AGI 的本质。", delay: 120 },
        ],
        doneDelay: 80,
      });
      let pos = await talkDown(page);
      await page.waitForTimeout(180);
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-holding");
      assert.equal(await page.locator("#talkLabel").textContent(), "松开 发送");
      assert.equal(await page.locator("#listeningPanel").isVisible(), true);
      assert.equal(await page.locator("#listeningKicker").textContent(), "正在聆听");
      assert.deepEqual(await page.evaluate(() => window.__mock.hapticCalls), ["start"], "press vibrates exactly once");
      await page.mouse.move(pos.x, pos.y - 96, { steps: 4 });
      await page.waitForTimeout(30);
      assert.match(await page.locator("#talkButton").getAttribute("class"), /is-cancel/);
      assert.equal(await page.locator("#talkLabel").textContent(), "松开 取消");
      assert.match(await page.locator("#listeningKicker").textContent(), /取消/);
      assert.equal(await page.locator("#listeningHint").isVisible(), false);
      await page.mouse.move(pos.x, pos.y, { steps: 4 });
      await page.waitForTimeout(30);
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-holding");
      assert.deepEqual(await page.evaluate(() => window.__mock.hapticCalls), ["start"], "moving the finger does not add haptics");
      await page.mouse.move(pos.x, pos.y - 96, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(50);
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-idle");
      assert.equal(await page.locator("#listeningPanel").isVisible(), false);
      assert.equal(await page.evaluate(() => window.__mock.chatCalls.length), 0);
      assert.ok((await page.evaluate(() => window.__mock.speechEvents)).includes("cancel:slide"));
      assert.equal(await page.locator("#toast").textContent(), "已取消发送");
      assert.deepEqual(await page.evaluate(() => window.__mock.hapticCalls), ["start", "end"], "release vibrates exactly once even when cancelled");

      pos = await talkDown(page);
      await page.waitForTimeout(380);
      assert.deepEqual(await page.evaluate(() => window.__mock.hapticCalls), ["start", "end", "start"]);
      assert.equal(await page.locator("#listeningPanel").isVisible(), true);
      assert.equal(await page.locator("#listeningText").textContent(), "请开始说话…");
      assert.equal(await page.locator("#listeningText").evaluate((el) => el.classList.contains("is-placeholder")), true);
      await shot(page, "v11-03-listening.png");
      await page.mouse.up();
      await page.waitForTimeout(15);
      assert.deepEqual(await page.evaluate(() => window.__mock.hapticCalls), ["start", "end", "start", "end"], "send release vibrates exactly once");
      assert.match(await page.locator("#talkButton").getAttribute("class"), /is-recognizing/);
      assert.equal(await page.locator("#talkLabel").textContent(), "正在识别…");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1);
      assert.match(await page.locator("#talkButton").getAttribute("class"), /is-generating/);
      assert.equal(await page.locator("#talkLabel").textContent(), "停止生成");
      assert.equal(await page.locator(".user-bubble").textContent(), finalText);
      assert.equal(await page.locator(".message-row.assistant .markdown-body").count(), 0);
      assert.equal(await page.locator(".typing-indicator").count(), 1);
      const call = await page.evaluate(() => window.__mock.chatCalls[0]);
      assert.equal(call.messages.length, 1);
      assert.equal(call.messages[0].content, finalText);
      await waitForChatDone(page, 1);
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-idle");
      assert.match(await page.locator(".message-row.assistant .markdown-body").innerText(), /人工智能研究的公司/);
      assert.equal(await page.locator(".msg-actions .msg-action").count(), 5);
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.chats.v1") || "[]"));
      assert.equal(stored.length, 1);
      assert.equal(stored[0].messages.length, 2);
      assert.equal(stored[0].messages[1].status, "done");
      assert.deepEqual(await page.evaluate(() => window.__mock.hapticCalls), ["start", "end", "start", "end"], "no extra haptics during recognition or generation");
      expectNoErrors(errors, "hold to talk");
      await context.close();
    });

    await test("无 Key 时按住说话：先打开 API 设置，不启动录音；保存后可用", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: false, micGranted: true, finalText: "请介绍一下你自己", partials: [], finalDelay: 50 });
      const pos = await talkDown(page);
      await page.waitForTimeout(300);
      assert.equal(await page.locator(".settings-view.is-open").count(), 1);
      assert.equal(await page.evaluate(() => window.__mock.speechEvents.includes("start")), false, "no recording without an API key");
      assert.match(await page.locator("#toast").textContent(), /API Key/);
      await page.mouse.up();
      await page.locator("#settingsBackBtn").click();
      await page.waitForFunction(() => !document.getElementById("settingsView").classList.contains("is-open"));
      await page.locator("#apiSetupCard").click();
      await page.locator(".settings-view.is-open").waitFor();
      await page.waitForTimeout(420);
      await fillSettingsAndSave(page, "sk-voice-key-2233", "https://api.deepseek.com");
      await page.waitForFunction(() => !document.getElementById("settingsView").classList.contains("is-open"));
      await page.waitForFunction(() => window.AndroidBridge && JSON.parse(AndroidBridge.getBootstrap()).settings.hasKey === true);
      const box = await page.locator("#talkButton").boundingBox();
      assert.ok(box, "talk button visible after configuration");
      const down = await talkDown(page);
      await page.waitForTimeout(380);
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-holding");
      await page.mouse.up();
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1, null, { timeout: 3000 });
      await waitForChatDone(page, 1);
      assert.equal(await page.locator(".user-bubble").textContent(), "请介绍一下你自己");
      assert.ok((await page.evaluate(() => window.__mock.speechEvents)).filter((event) => event === "start").length === 1);
      assert.equal(await page.locator(".settings-view.is-open").count(), 0);
      expectNoErrors(errors, "voice without key");
      await context.close();
    });

    await test("麦克风权限拒绝：提示、去设置、授权后恢复", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: false, micDenyRequest: true });
      await page.waitForFunction(() => !document.getElementById("stateBanner").hidden);
      assert.match(await page.locator("#stateBanner").innerText(), /麦克风权限/);
      assert.equal(await page.locator("[data-banner-action]").textContent(), "允许");
      await page.locator("[data-banner-action]").click();
      await page.locator(".modal-card").waitFor({ timeout: 2000 });
      assert.match(await page.locator("#modalTitle").textContent(), /需要麦克风权限/);
      await page.locator(".modal-btn.is-primary").click();
      await page.waitForFunction(() => window.__mock.appSettingsOpened === 1);
      await page.waitForFunction(() => document.getElementById("modalRoot").hidden === true);
      assert.equal(await page.locator("#stateBanner").isVisible(), true);
      await page.evaluate(() => {
        window.__mock.runtime.micGranted = true;
        window.__mock.emit("micPermission", { granted: true, speechAvailable: true });
      });
      await page.waitForFunction(() => document.getElementById("stateBanner").hidden === true);
      assert.match(await page.locator("#toast").textContent(), /麦克风已开启/);
      expectNoErrors(errors, "permission");
      await context.close();
    });

    await test("语音识别失败提示具体原因并恢复待机，不会误显示未听清", async () => {
      const { context, page, errors } = await newApp(browser, {
        hasKey: true,
        micGranted: true,
        finalText: "不该发送的文字",
        partials: [],
        speechStopError: { code: "http_402", message: "DeepSeek 账户余额不足，请充值后再试。" },
      });
      const pos = await talkDown(page);
      await page.waitForTimeout(380);
      await page.mouse.up();
      await page.waitForFunction(() => document.getElementById("talkButton").classList.contains("is-idle"), null, { timeout: 2500 });
      assert.match(await page.locator("#toast").textContent(), /余额不足/);
      assert.equal((await page.locator("#toast").textContent()).includes("没有听清"), false);
      assert.equal(await page.locator(".user-bubble").count(), 0);
      assert.equal(await page.evaluate(() => window.__mock.chatCalls.length), 0);
      assert.equal(await page.locator("#listeningPanel").isVisible(), false);
      assert.equal(await page.locator("#talkLabel").textContent(), "按住说话");
      await page.waitForFunction(() => window.__mock.speechEvents.includes("stop"));
      expectNoErrors(errors, "speech error");
      await context.close();
    });

    await test("联网搜索：开关、请求参数、搜索状态、来源引用与持久化", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: true, chatMode: "manual" });
      assert.equal(await page.locator("#searchToggle").getAttribute("aria-pressed"), "false");
      assert.equal(await page.locator("#modelTag").textContent(), "deepseek-chat");
      assert.equal(await page.locator("#thinkR1").isVisible(), true);

      await page.locator("#searchToggle").click();
      assert.equal(await page.locator("#searchToggle").getAttribute("aria-pressed"), "true");
      assert.match(await page.locator("#searchToggle").getAttribute("class"), /is-active/);
      assert.equal(await page.locator("#modelTag").textContent(), "deepseek-flash");
      assert.equal(await page.locator("#thinkR1").isVisible(), false);
      assert.match(await page.locator("#toast").textContent(), /已开启联网搜索/);
      const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.prefs.v1") || "{}"));
      assert.equal(prefs.webSearch, true);

      await typeAndSend(page, "今天有哪些科技新闻？", "button");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1);
      const call = await page.evaluate(() => window.__mock.chatCalls[0]);
      assert.equal(call.webSearch, true, "search flag reaches the native bridge");
      assert.equal(call.thinking, false);
      assert.equal(call.messages[0].content, "今天有哪些科技新闻？");
      const firstId = call.id;

      await page.evaluate(({ id }) => {
        window.__mock.emit("chatSearch", {
          requestId: id, phase: "started", kind: "search", actionType: "search",
          queries: ["今日科技新闻", "2026年12月 科技 新闻"],
        });
      }, { id: firstId });
      await page.waitForFunction(() => {
        const element = document.querySelector(".search-status");
        return !!element && element.classList.contains("is-active") && element.innerText.includes("正在联网搜索");
      });
      assert.match(await page.locator(".search-status").innerText(), /今日科技新闻/);
      assert.equal(await page.locator(".search-sources").count(), 0);
      await shot(page, "v12-search-streaming.png");

      await page.evaluate(({ id }) => {
        window.__mock.emit("chatSearch", {
          requestId: id, phase: "completed", kind: "search", status: "completed",
          sources: [
            { url: "https://example.com/news", title: "今日科技新闻示例" },
            { url: "javascript:alert(1)", title: "不安全的来源" },
          ],
        });
      }, { id: firstId });
      await page.waitForFunction(() => {
        const element = document.querySelector(".search-status");
        return !!element && !element.classList.contains("is-active");
      });
      await page.evaluate(({ id }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "这是结合联网搜索结果整理的回答。" });
        window.__mock.emit("chatSearch", {
          requestId: id, phase: "citations",
          citations: [
            { url: "https://example.com/news", title: "今日科技新闻示例" },
            { url: "https://another.example.org/story", title: "另一条来源" },
            { url: "javascript:alert(2)", title: "不安全的引用" },
          ],
        });
        window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" });
      }, { id: firstId });
      await waitForChatDone(page, 1);

      const answerRow = page.locator(".message-row.assistant").last();
      assert.match(await answerRow.locator(".markdown-body").innerText(), /结合联网搜索结果/);
      assert.match(await answerRow.locator(".search-status").innerText(), /已联网搜索 · 2 个来源/);
      assert.equal(await answerRow.locator(".search-sources a").count(), 2, "citations and sources are de-duplicated and unsafe URLs are dropped");
      assert.deepEqual(
        await answerRow.locator(".search-sources a").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href"))),
        ["https://example.com/news", "https://another.example.org/story"]
      );
      assert.equal(await answerRow.locator(".search-source-host").first().innerText(), "example.com");
      await answerRow.locator(".search-sources a").first().click();
      assert.equal(await page.evaluate(() => window.__mock.openedUrls.slice(-1)[0]), "https://example.com/news");
      await shot(page, "v12-search-sources.png");

      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.chats.v1") || "[]")[0].messages.at(-1));
      assert.equal(stored.webSearch, true);
      assert.equal(stored.search.searching, false);
      assert.equal(stored.search.queries.length, 2);
      assert.equal(stored.search.sources.length, 2, "sources persist with the local assistant message");

      await page.locator("#thinkToggle").click();
      assert.equal(await page.locator("#thinkToggle").getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator("#searchToggle").getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator("#modelTag").textContent(), "deepseek-flash");
      assert.equal(await page.locator("#thinkR1").isVisible(), false);
      assert.match(await page.locator("#toast").textContent(), /深度思考搜索/);

      await typeAndSend(page, "再查一下这条新闻", "enter");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 2);
      const secondCall = await page.evaluate(() => window.__mock.chatCalls[1]);
      assert.equal(secondCall.webSearch, true);
      assert.equal(secondCall.thinking, true);
      await page.evaluate(({ id }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "补充回答。" });
        window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" });
      }, { id: secondCall.id });
      await waitForChatDone(page, 2);

      await page.locator("#searchToggle").click();
      assert.equal(await page.locator("#searchToggle").getAttribute("aria-pressed"), "false");
      assert.equal(await page.locator("#modelTag").textContent(), "deepseek-reasoner", "turning search off restores the original reasoning model choice");
      assert.equal(await page.locator("#thinkR1").isVisible(), true);
      assert.match(await page.locator("#toast").textContent(), /已关闭联网搜索/);
      const prefsOff = await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.prefs.v1") || "{}"));
      assert.equal(prefsOff.webSearch, false);
      expectNoErrors(errors, "web search");
      await context.close();
    });

    await test("深度思考：推理折叠、Markdown、代码复制、安全过滤、反馈、重新生成", async () => {
      const richText = [
        "## 周末计划",
        "",
        "这是一段**加粗文字**与 `inline code`。",
        "",
        "- 第一项",
        "- 第二项",
        "",
        "```js",
        "const x = 1;",
        "console.log(x);",
        "```",
        "",
        "| 名称 | 值 |",
        "| --- | --- |",
        "| A | 1 |",
        "",
        "<script>window.__xss = 1;</script>",
        "<img src=x onerror=\"window.__xss = 2\">",
        "",
        "[DeepSeek](https://www.deepseek.com)",
      ].join("\n");
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: true, chatMode: "manual" });
      await page.locator("#thinkToggle").click();
      assert.equal(await page.locator("#thinkToggle").getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator("#modelTag").textContent(), "deepseek-reasoner");
      const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.prefs.v1") || "{}"));
      assert.equal(prefs.thinking, true);

      await typeAndSend(page, "用三句话解释一下量子纠缠", "button");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1);
      const firstId = await page.evaluate(() => window.__mock.chatCalls[0].id);
      const call = await page.evaluate(() => window.__mock.chatCalls[0]);
      assert.equal(call.thinking, true);
      assert.equal(call.messages.length, 1);
      assert.match(call.messages[0].content, /量子纠缠/);
      assert.match(await page.locator("#talkButton").getAttribute("class"), /is-generating/);

      await page.evaluate(({ id }) => window.__mock.emit("chatDelta", { requestId: id, kind: "reasoning", text: "先梳理问题的关键，再给出通俗解释。" }), { id: firstId });
      await page.waitForFunction(() => document.querySelector(".reasoning") !== null);
      await page.waitForTimeout(50);
      assert.equal(await page.locator(".reasoning").getAttribute("class"), "reasoning is-open is-streaming");
      assert.match(await page.locator(".reasoning-label").textContent(), /正在深度思考/);
      assert.match(await page.locator(".reasoning-body").innerText(), /先梳理问题/);
      assert.equal(await page.locator(".markdown-body").count(), 0);
      await shot(page, "v11-04-thinking-streaming.png");

      await page.evaluate(({ id, text }) => window.__mock.emit("chatDelta", { requestId: id, kind: "content", text }), { id: firstId, text: richText });
      await page.waitForFunction(() => document.querySelectorAll(".markdown-body").length > 0);
      await page.waitForTimeout(80);
      assert.equal((await page.locator(".reasoning").getAttribute("class")).includes("is-open"), false, "reasoning collapses once the answer starts");
      assert.equal(await page.locator(".markdown-body h2").innerText(), "周末计划");
      assert.equal(await page.locator(".markdown-body strong").innerText(), "加粗文字");
      assert.equal(await page.locator(".markdown-body .code-block").count(), 1);
      assert.match(await page.locator(".code-head").innerText(), /js/i);
      assert.equal(await page.locator(".markdown-body .table-wrap table").count(), 1);
      assert.equal(await page.locator(".markdown-body script, .markdown-body img").count(), 0);
      assert.equal(await page.evaluate(() => window.__xss), undefined);
      assert.equal(await page.locator(".msg-actions").count(), 0, "actions wait for completion");

      await page.locator(".reasoning-toggle").click();
      await page.waitForFunction(() => document.querySelector(".reasoning").classList.contains("is-open"));
      assert.match(await page.locator(".reasoning-body").innerText(), /先梳理问题的关键/);
      await page.evaluate(({ id }) => window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" }), { id: firstId });
      await page.waitForFunction(() => document.getElementById("talkButton").classList.contains("is-idle") && document.querySelectorAll(".msg-actions").length === 1);
      assert.match(await page.locator(".reasoning-label").textContent(), /已深度思考/);
      assert.match(await page.locator(".reasoning-label").textContent(), /用时 \d+ 秒/);
      assert.equal(await page.locator(".reasoning").getAttribute("class"), "reasoning is-open");
      assert.equal(await page.locator(".msg-actions .msg-action").count(), 5);
      await shot(page, "v11-05-thinking-answer.png");

      await page.locator(".code-copy").click();
      await page.waitForFunction(() => document.querySelector(".code-copy").textContent.includes("已复制"));
      assert.match(await page.evaluate(() => window.__mock.copied.slice(-1)[0]), /const x = 1;/);
      await page.locator(".msg-action[data-action='like']").click();
      assert.equal(await page.locator(".msg-action[data-action='like']").getAttribute("aria-pressed"), "true");
      await page.locator(".msg-action[data-action='dislike']").click();
      assert.equal(await page.locator(".msg-action[data-action='like']").getAttribute("aria-pressed"), "false");
      assert.equal(await page.locator(".msg-action[data-action='dislike']").getAttribute("aria-pressed"), "true");
      await page.locator(".msg-action[data-action='copy']").click();
      assert.match(await page.evaluate(() => window.__mock.copied.slice(-1)[0]), /周末计划/);
      await page.locator(".msg-action[data-action='share']").click();
      assert.equal(await page.evaluate(() => window.__mock.shared.length), 1);
      await page.locator(".markdown-body a").click();
      assert.equal(await page.evaluate(() => window.__mock.openedUrls.slice(-1)[0]), "https://www.deepseek.com");

      await page.locator(".msg-action[data-action='regenerate']").click();
      await page.waitForFunction(() => window.__mock.chatCalls.length === 2);
      const secondId = await page.evaluate(() => window.__mock.chatCalls[1].id);
      const secondCall = await page.evaluate(() => window.__mock.chatCalls[1]);
      assert.equal(secondCall.thinking, true);
      assert.equal(secondCall.messages.length, 1, "old answer is not sent back on regenerate");
      assert.equal(await page.locator(".message-row.assistant").count(), 1);
      assert.equal(await page.locator(".reasoning").count(), 0);
      await page.evaluate(({ id }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "reasoning", text: "重新组织答案。" });
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "新的回答。" });
        window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" });
      }, { id: secondId });
      await page.waitForFunction(() => document.getElementById("talkButton").classList.contains("is-idle") && document.querySelector(".message-row.assistant .markdown-body")?.innerText.includes("新的回答"));
      assert.equal(await page.locator(".reasoning").getAttribute("class"), "reasoning");
      expectNoErrors(errors, "thinking");
      await context.close();
    });

    await test("停止生成：文字模式点击停止，保留已收到内容并显示已停止生成", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: true, chatMode: "manual" });
      await typeAndSend(page, "讲一个长一点的故事", "button");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1);
      const id = await page.evaluate(() => window.__mock.chatCalls[0].id);
      await page.evaluate(({ id }) => window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "从前，有一只小鲸鱼，" }), { id });
      await page.waitForFunction(() => document.querySelector(".markdown-body")?.innerText.includes("小鲸鱼"));
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-generating");
      assert.equal(await page.locator("#sendButton").getAttribute("class"), "send-button is-stop");
      await page.locator("#sendButton").click();
      await page.waitForFunction(() => document.getElementById("talkButton").classList.contains("is-idle"), null, { timeout: 3000 });
      assert.equal(await page.locator("#sendButton").getAttribute("class"), "send-button");
      assert.equal(await page.locator("#sendButton").isDisabled(), true);
      assert.match(await page.locator("#toast").textContent(), /已停止生成/);
      assert.equal(await page.locator(".stopped-note").textContent(), "已停止生成");
      assert.match(await page.locator(".message-row.assistant .markdown-body").innerText(), /小鲸鱼/);
      assert.equal(await page.locator(".msg-actions").count(), 1);
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.chats.v1") || "[]")[0].messages.at(-1));
      assert.equal(stored.stopped, true);
      assert.equal(stored.status, "done");
      await page.locator("#toVoiceModeBtn").click();
      await page.waitForFunction(() => document.getElementById("voiceComposer").hidden === false);
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-idle");
      assert.equal(await page.evaluate(() => window.__mock.speechEvents.includes("start")), false);
      await shot(page, "v11-06-stopped-voice-mode.png");
      expectNoErrors(errors, "stop");
      await context.close();
    });

    await test("API 错误：内联提示、API 设置入口、重试成功", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: true, chatMode: "manual" });
      await typeAndSend(page, "给我一个简单健康的今日食谱", "button");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1);
      const firstId = await page.evaluate(() => window.__mock.chatCalls[0].id);
      await page.evaluate(({ id }) => window.__mock.emit("chatError", { requestId: id, code: "http_401", message: "API Key 无效或已过期，请到 API 设置中检查。" }), { id: firstId });
      await page.locator(".msg-error").waitFor();
      assert.equal(await page.locator("#talkButton").getAttribute("class"), "talk-button is-idle");
      assert.equal(await page.locator("#sendButton").getAttribute("class"), "send-button");
      assert.equal(await page.locator("#sendButton").isDisabled(), true);
      assert.equal(await page.locator(".msg-error-copy strong").textContent(), "API Key 校验失败");
      assert.match(await page.locator(".msg-error-copy span").textContent(), /无效或已过期/);
      assert.equal(await page.locator(".msg-error-actions .msg-error-btn").count(), 2);
      await page.locator(".msg-error-actions .msg-error-btn").first().click();
      await page.locator(".settings-view.is-open").waitFor();
      await page.locator("#settingsBackBtn").click();
      await page.waitForFunction(() => !document.getElementById("settingsView").classList.contains("is-open"));
      assert.equal(await page.locator(".msg-error").count(), 1);
      await page.locator(".msg-error-btn.is-primary").click();
      await page.waitForFunction(() => window.__mock.chatCalls.length === 2);
      const secondId = await page.evaluate(() => window.__mock.chatCalls[1].id);
      assert.equal(await page.locator(".msg-error").count(), 0);
      await page.evaluate(({ id }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "重试成功了。" });
        window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" });
      }, { id: secondId });
      await page.waitForFunction(() => document.querySelector(".message-row.assistant .markdown-body")?.innerText.includes("重试成功了"));
      assert.equal(await page.locator(".message-row.assistant").count(), 1);
      assert.equal(await page.locator(".msg-error").count(), 0);
      expectNoErrors(errors, "api error");
      await context.close();
    });

    await test("历史会话：抽屉、切换、删除、清空与返回键", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: true, chatChunks: [{ kind: "content", text: "这是测试回复。", delay: 20 }], doneDelay: 20 });
      await typeAndSend(page, "第一段对话", "enter");
      await waitForChatDone(page, 1);
      assert.equal(await page.locator(".user-bubble").textContent(), "第一段对话");
      await page.locator("#newChatBtn").click();
      await page.waitForFunction(() => document.getElementById("homeView").hidden === false);
      assert.equal(await page.locator("#suggestionList, .home-bottom").count(), 0);
      await typeAndSend(page, "第二段对话", "button");
      await waitForChatDone(page, 2);
      const titles = await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.chats.v1") || "[]").map((c) => c.title));
      assert.equal(titles.length, 2);

      await page.locator("#menuBtn").click();
      await page.locator(".drawer.is-open").waitFor();
      await page.waitForTimeout(380);
      assert.equal(await page.locator(".history-item").count(), 2);
      assert.equal(await page.locator(".history-item.is-active").count(), 1);
      assert.match(await page.locator(".history-group-label").first().textContent(), /今天/);
      await shot(page, "v11-07-drawer.png");
      assert.equal(await page.evaluate(() => window.__handleBack()), true);
      await page.waitForFunction(() => !document.getElementById("drawer").classList.contains("is-open"));
      assert.equal(await page.evaluate(() => window.__handleBack()), false);

      await page.locator("#menuBtn").click();
      await page.locator(".drawer.is-open").waitFor();
      await page.waitForTimeout(380);
      await page.locator(".history-item:not(.is-active) .history-main").click();
      await page.waitForFunction(() => !document.getElementById("drawer").classList.contains("is-open") && document.getElementById("chatView").hidden === false);
      assert.equal(await page.locator(".user-bubble").textContent(), "第一段对话");

      await page.locator("#menuBtn").click();
      await page.locator(".drawer.is-open").waitFor();
      await page.waitForTimeout(380);
      await page.locator(".history-delete").first().click();
      await page.locator(".modal-card").waitFor();
      assert.match(await page.locator("#modalTitle").textContent(), /删除这条会话/);
      await page.locator(".modal-btn.is-danger").click();
      await page.waitForFunction(() => document.querySelectorAll(".history-item").length === 1);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("dsw.voice.chats.v1") || "[]").length), 1);

      await page.locator("#clearAllBtn").click();
      await page.locator(".modal-card").waitFor();
      assert.match(await page.locator("#modalTitle").textContent(), /清空全部会话/);
      await page.locator(".modal-btn.is-danger").click();
      await page.waitForFunction(() => document.querySelector(".history-empty") !== null);
      assert.equal(await page.locator(".history-item").count(), 0);
      await page.locator("#drawerCloseBtn").click();
      await page.waitForFunction(() => !document.getElementById("drawer").classList.contains("is-open"));
      assert.equal(await page.locator("#homeView").isVisible(), true);
      assert.equal(await page.locator(".hero-title").textContent(), "deepseek");
      expectNoErrors(errors, "history");
      await context.close();
    });

    await test("流式输出不自动下滚：视图停在回答开始位置", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: true, micGranted: true, chatMode: "manual" });
      const longAnswer = Array.from({ length: 70 }, (_, index) => "这是第 " + (index + 1) + " 段较长的历史回答，用来把会话滚动区域撑到超过一屏。").join("\n\n");
      await typeAndSend(page, "先给我一段很长的回答", "button");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 1);
      const firstId = await page.evaluate(() => window.__mock.chatCalls[0].id);
      await page.evaluate(({ id, text }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text });
        window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" });
      }, { id: firstId, text: longAnswer });
      await waitForChatDone(page, 1);
      assert.ok(await page.locator("#messages").evaluate((el) => el.scrollHeight > el.clientHeight + 300), "first answer makes the message area scrollable");

      await typeAndSend(page, "第二问：从这一段回答开始看", "button");
      await page.waitForFunction(() => window.__mock.chatCalls.length === 2);
      const secondId = await page.evaluate(() => window.__mock.chatCalls[1].id);
      await page.waitForTimeout(120); // allow the one-time scroll to the new answer's start
      const before = await page.locator("#messages").evaluate((el) => ({
        top: el.scrollTop,
        height: el.scrollHeight,
        client: el.clientHeight,
      }));
      assert.ok(before.height - before.top - before.client < 72, "after sending, view starts at the new answer position near the bottom");

      await page.evaluate(({ id }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text: "这是第二段回答的开头。" });
      }, { id: secondId });
      await page.waitForFunction(() => Array.from(document.querySelectorAll(".message-row.assistant")).at(-1)?.innerText.includes("第二段回答的开头"));
      const afterFirstChunk = await page.locator("#messages").evaluate((el) => el.scrollTop);
      assert.ok(afterFirstChunk <= before.top + 1, "streaming the next text does not move the page down");

      const more = "随后输出继续增长，但页面应该停留在回答开始的位置。\n\n" + Array.from({ length: 35 }, (_, index) => "追加内容 " + (index + 1)).join("\n\n");
      await page.evaluate(({ id, text }) => {
        window.__mock.emit("chatDelta", { requestId: id, kind: "content", text });
      }, { id: secondId, text: more });
      await page.waitForFunction(() => {
        const rows = document.querySelectorAll(".message-row.assistant");
        return rows.length >= 2 && rows[rows.length - 1].innerText.includes("追加内容 35");
      });
      const afterLongChunk = await page.locator("#messages").evaluate((el) => ({
        top: el.scrollTop,
        height: el.scrollHeight,
        client: el.clientHeight,
      }));
      assert.ok(afterLongChunk.top <= before.top + 1, "growing output leaves the viewport at the answer start");
      assert.ok(afterLongChunk.height - afterLongChunk.top - afterLongChunk.client > 200, "new output extends below the visible area without scrolling");
      assert.equal(await page.locator("#scrollBottomBtn").isVisible(), true, "the manual jump-to-bottom button is offered");

      await page.evaluate(({ id }) => window.__mock.emit("chatDone", { requestId: id, finishReason: "stop" }), { id: secondId });
      await waitForChatDone(page, 2);
      const afterDone = await page.locator("#messages").evaluate((el) => el.scrollTop);
      assert.ok(afterDone <= before.top + 1, "completing the answer also does not jump to the bottom");
      expectNoErrors(errors, "streaming scroll");
      await context.close();
    });

    await test("小屏 320×640：黑色主页无横向溢出，文字与设置可操作", async () => {
      const { context, page, errors } = await newApp(browser, { hasKey: false, micGranted: true }, { width: 320, height: 640 });
      const metrics = await page.evaluate(() => ({
        innerWidth: window.innerWidth,
        docWidth: document.documentElement.scrollWidth,
        talkVisible: !!document.getElementById("talkButton").getClientRects().length,
        offenders: Array.from(document.querySelectorAll("*")).filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return rect.width > 0 && style.visibility !== "hidden" && rect.right > window.innerWidth + 1;
        }).length,
      }));
      assert.ok(metrics.docWidth <= metrics.innerWidth, "no horizontal document overflow");
      assert.equal(metrics.offenders, 0, "no visible element overflows horizontally");
      assert.equal(metrics.talkVisible, true);
      const box = await page.locator("#talkButton").boundingBox();
      assert.ok(box.y + box.height <= 640, "talk button remains inside the viewport");
      await shot(page, "v11-08-home-small.png");
      await switchToText(page);
      await page.locator("#textInput").fill("小屏文字测试");
      await page.waitForFunction(() => document.getElementById("sendButton").disabled === false);
      assert.equal(await page.locator("#sendButton").isVisible(), true);
      const sendBox = await page.locator("#sendButton").boundingBox();
      assert.ok(sendBox.x + sendBox.width <= 320 && sendBox.y + sendBox.height <= 640);
      await page.locator("#toVoiceModeBtn").click();
      await page.waitForFunction(() => document.getElementById("voiceComposer").hidden === false);
      await page.locator("#apiSetupCard").click();
      await page.locator(".settings-view.is-open").waitFor();
      await page.locator("#saveBtn").scrollIntoViewIfNeeded();
      assert.equal(await page.locator("#saveBtn").isVisible(), true);
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      assert.equal(noOverflow, true);
      await shot(page, "v11-09-settings-small.png");
      expectNoErrors(errors, "small screen");
      await context.close();
    });

    console.log("\nALL PASSED: " + passed + " UI tests");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error("TEST RUN FAILED");
  process.exitCode = 1;
});
