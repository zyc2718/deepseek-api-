/**
 * Tiny local DeepSeek-compatible API used only to verify the native HTTP
 * client on an Android emulator. It is never bundled in the APK.
 */
const http = require("node:http");
const crypto = require("node:crypto");

const PORT = Number(process.env.MOCK_API_PORT || 8787);
const HOST = "127.0.0.1";
const VALID_KEY_SHA256 = crypto.createHash("sha256").update("sk-emulator-test-1234").digest("hex");

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readRaw(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > (maxBytes || 2_000_000)) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

async function readBody(req) {
  return (await readRaw(req, 2_000_000)).toString("utf8");
}

function logRequest(entry) {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));
}

function authorized(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return { ok: false, key: "" };
  const key = header.slice(7).trim();
  return { ok: crypto.createHash("sha256").update(key).digest("hex") === VALID_KEY_SHA256, key };
}

/**
 * Parses the 16-bit PCM WAV the app's recorder (SpeechController) uploads.
 * Returns null when the bytes or format are not a valid mono/stereo PCM WAV.
 */
function inspectWav(data) {
  if (!Buffer.isBuffer(data) || data.length < 44) return null;
  if (data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WAVE") return null;
  let offset = 12;
  let fmt = null;
  let dataBytes = 0;
  while (offset + 8 <= data.length) {
    const id = data.toString("ascii", offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    if (id === "fmt " && offset + 8 + 16 <= data.length) {
      fmt = {
        format: data.readUInt16LE(offset + 8),
        channels: data.readUInt16LE(offset + 10),
        sampleRate: data.readUInt32LE(offset + 12),
        byteRate: data.readUInt32LE(offset + 16),
        blockAlign: data.readUInt16LE(offset + 20),
        bits: data.readUInt16LE(offset + 22),
      };
    } else if (id === "data") {
      dataBytes = Math.min(size, Math.max(0, data.length - (offset + 8)));
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (!fmt || fmt.format !== 1 || ![1, 2].includes(fmt.channels) || fmt.bits !== 16 || ![8000, 16000, 22050, 24000, 32000, 44100, 48000].includes(fmt.sampleRate)) return null;
  if (dataBytes <= 0) return null;
  const durationMs = Math.round((dataBytes / fmt.byteRate) * 1000);
  return { ...fmt, dataBytes, durationMs };
}

function extractMultipartFile(raw, boundary) {
  const delimiter = Buffer.from("--" + boundary);
  const headerEnd = Buffer.from("\r\n\r\n");
  let position = raw.indexOf(delimiter);
  while (position >= 0) {
    const partStart = position + delimiter.length;
    const next = raw.indexOf(delimiter, partStart);
    if (next < 0) break;
    let part = raw.subarray(partStart, next);
    if (part[0] === 13 && part[1] === 10) part = part.subarray(2);
    const split = part.indexOf(headerEnd);
    if (split >= 0) {
      const headers = part.subarray(0, split).toString("latin1");
      if (/name="file"/i.test(headers)) {
        let bytes = part.subarray(split + 4);
        if (bytes.length >= 2 && bytes[bytes.length - 2] === 13 && bytes[bytes.length - 1] === 10) {
          bytes = bytes.subarray(0, bytes.length - 2);
        }
        return { headers, bytes };
      }
    }
    position = next;
  }
  return null;
}

async function handleAsr(req, res) {
  const raw = await readRaw(req, 9 * 1024 * 1024);
  const keyInfo = authorized(req);
  const contentType = req.headers["content-type"] || "";
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = match ? (match[1] || match[2]).trim() : "";
  const file = boundary ? extractMultipartFile(raw, boundary) : null;
  const wav = file ? inspectWav(file.bytes) : null;
  logRequest({
    method: req.method,
    path: req.url,
    authorization: req.headers.authorization || "",
    contentType,
    multipartBytes: raw.length,
    fileBytes: file ? file.bytes.length : 0,
    wav,
  });
  if (!keyInfo.ok) {
    sendJson(res, 401, { error: { message: "Authentication Fails, Your api key is invalid" } });
    return;
  }
  if (!file || !wav) {
    sendJson(res, 400, { error: { message: "audio must be a 16-bit PCM WAV file in the 'file' field" } });
    return;
  }
  sendJson(res, 200, {
    request_id: "asr-local-test",
    text: process.env.MOCK_ASR_TEXT || "请用三句话解释量子纠缠",
    duration_ms: wav.durationMs,
  });
}

function sseChunk(res, delta, finishReason) {
  const payload = {
    id: "chatcmpl-local-test",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "deepseek-chat",
    choices: [{ index: 0, delta, logprobs: null, finish_reason: finishReason || null }],
  };
  res.write("data: " + JSON.stringify(payload) + "\n\n");
}

async function streamReply(req, res, body) {
  const keyInfo = authorized(req);
  const model = body.model || "deepseek-chat";
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const prompt = lastUser && typeof lastUser.content === "string" ? lastUser.content : "";

  logRequest({
    method: req.method,
    path: req.url,
    authorization: req.headers.authorization || "",
    model,
    stream: !!body.stream,
    tools: Array.isArray(body.tools) ? body.tools : undefined,
    thinking: body.thinking,
    messages,
  });

  if (!keyInfo.ok) {
    sendJson(res, 401, {
      error: { message: "Authentication Fails, Your api key is invalid", type: "authentication_error", code: "invalid_request_error" },
    });
    return;
  }
  if (body.stream !== true) {
    sendJson(res, 200, {
      id: "chatcmpl-local-test",
      object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: "非流式测试回复" }, finish_reason: "stop" }],
    });
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
  });
  let closed = false;
  req.on("close", () => { closed = true; });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  try {
    sseChunk(res, { role: "assistant", content: "" }, null);
    if (model === "deepseek-reasoner") {
      const reasoning = "先确认用户的问题，再组织一个清晰、简短的答案。这里展示的是深度思考模式下的推理内容。";
      for (let i = 0; i < reasoning.length; i += 12) {
        if (closed) return;
        sseChunk(res, { reasoning_content: reasoning.slice(i, i + 12) }, null);
        await sleep(70);
      }
    }

    let answer;
    if (prompt.includes("慢速")) {
      answer = "这是一条用于验证停止生成功能的慢速回复。它会被分成很多小段依次到达，每一段之间都有停顿，因此你有足够的时间点击停止按钮。";
    } else if (prompt.includes("名单")) {
      answer = [
        "## 周末短途旅行清单",
        "",
        "为你整理了一份**轻量又实用**的出行清单：",
        "",
        "1. 证件与支付工具",
        "2. 换洗衣物与舒适的鞋",
        "3. 充电器、充电宝和耳机",
        "",
        "```text",
        "出发前检查：身份证 / 车票 / 酒店地址 / 天气",
        "```",
        "",
        "| 类别 | 必备物品 |",
        "| --- | --- |",
        "| 电子设备 | 手机、充电宝 |",
        "| 日常用品 | 水杯、纸巾、雨伞 |",
        "",
        "祝你旅途愉快！",
      ].join("\n");
    } else {
      answer = "你好！我是 **DeepSeek 语音版**。\n\n这是通过本机模拟 API 返回的真实流式回复：\n\n- 你的 API Key 加密保存在设备中\n- 对话内容只保存在本机\n- 按住底部按钮说话，松开即可发送\n\n希望这次体验对你有所帮助。";
    }

    const step = prompt.includes("慢速") ? 6 : 16;
    for (let i = 0; i < answer.length; i += step) {
      if (closed) return;
      sseChunk(res, { content: answer.slice(i, i + step) }, null);
      await sleep(prompt.includes("慢速") ? 420 : 65);
    }
    if (closed) return;
    sseChunk(res, {}, "stop");
    res.write("data: [DONE]\n\n");
    res.end();
  } catch (error) {
    if (!res.writableEnded) res.end();
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") {
      sendJson(res, 200, { ok: true, service: "deepseek-emulator-mock" });
      return;
    }
    if (req.method === "GET" && (req.url === "/v1/models" || req.url === "/models")) {
      const keyInfo = authorized(req);
      logRequest({ method: req.method, path: req.url, authorization: req.headers.authorization || "" });
      if (!keyInfo.ok) {
        sendJson(res, 401, { error: { message: "Authentication Fails, Your api key is invalid" } });
        return;
      }
      sendJson(res, 200, {
        object: "list",
        data: [
          { id: "deepseek-chat", object: "model", owned_by: "deepseek" },
          { id: "deepseek-reasoner", object: "model", owned_by: "deepseek" },
          { id: "deepseek-flash", object: "model", owned_by: "deepseek" },
        ],
      });
      return;
    }
    if (req.method === "POST" && (req.url === "/v1/chat/completions" || req.url === "/chat/completions")) {
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch (_) {
        sendJson(res, 400, { error: { message: "Invalid JSON" } });
        return;
      }
      await streamReply(req, res, body);
      return;
    }
    if (req.method === "POST" && (req.url === "/v1/tools/asr" || req.url === "/tools/asr")) {
      await handleAsr(req, res);
      return;
    }
    sendJson(res, 404, { error: { message: "Not found" } });
  } catch (error) {
    if (!res.headersSent) sendJson(res, 500, { error: { message: String(error && error.message || error) } });
    else if (!res.writableEnded) res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log("MOCK_API_READY http://" + HOST + ":" + PORT);
});
