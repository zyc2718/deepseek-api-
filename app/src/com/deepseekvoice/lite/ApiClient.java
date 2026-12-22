package com.deepseekvoice.lite;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.SSLException;

/**
 * Minimal DeepSeek chat client implemented with HttpURLConnection.
 * It supports the DeepSeek text models and streams replies back to the
 * WebView as chatDelta / chatSearch / chatDone / chatError events. When
 * webSearch is enabled it uses deepseek-flash with the server-side
 * deepseek_web_search tool (see the official Web Tools guide).
 */
final class ApiClient {
    interface EventSink {
        void emit(String event, JSONObject data);
    }

    private static final int CONNECT_TIMEOUT_MS = 20_000;
    private static final int READ_TIMEOUT_MS = 120_000;
    private static final int MAX_ERROR_BYTES = 24 * 1024;
    private static final int MAX_JSON_BYTES = 4 * 1024 * 1024;

    private final SettingsRepository repository;
    private final EventSink sink;
    private final ConcurrentHashMap<String, RequestHandle> requests = new ConcurrentHashMap<>();

    ApiClient(SettingsRepository repository, EventSink sink) {
        this.repository = repository;
        this.sink = sink;
    }

    private static final class RequestHandle {
        final String id;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        final AtomicBoolean finished = new AtomicBoolean(false);
        volatile HttpURLConnection connection;

        RequestHandle(String id) {
            this.id = id;
        }

        void disconnect() {
            HttpURLConnection current = connection;
            if (current != null) {
                try {
                    current.disconnect();
                } catch (Exception ignored) {
                    // Disconnecting is best effort; the cancelled flag is authoritative.
                }
            }
        }
    }

    private static final class StreamState {
        boolean gotContent;
        boolean gotReasoning;
        boolean citationsSent;
        String finishReason;
    }

    private static final class ApiProblem extends Exception {
        final String code;

        ApiProblem(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    private static JSONObject okObject() {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", true);
        } catch (JSONException ignored) {
            // Boolean values cannot fail to serialize.
        }
        return result;
    }

    private static JSONObject errorObject(String code, String message) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", false);
            result.put("error", code);
            result.put("message", message);
        } catch (JSONException ignored) {
            // String values cannot fail to serialize.
        }
        return result;
    }

    private static boolean validRequestId(String requestId) {
        return requestId != null && requestId.matches("[A-Za-z0-9_-]{1,96}");
    }

    JSONObject startChat(String requestId, String messagesJson, boolean thinking, boolean webSearch) {
        if (!validRequestId(requestId)) {
            return errorObject("invalid_request", "请求标识无效，请重试。");
        }
        if (requests.containsKey(requestId)) {
            return errorObject("duplicate_request", "这条消息正在发送，请稍候。");
        }
        String key = repository.getApiKey();
        if (key == null || key.isEmpty()) {
            return errorObject("missing_key", "尚未配置 API Key，请先在 API 设置中填写。");
        }
        String endpoint;
        try {
            endpoint = repository.getEndpoint("chat/completions");
        } catch (IllegalArgumentException e) {
            return errorObject("config_error", e.getMessage());
        }
        JSONArray incoming;
        try {
            incoming = new JSONArray(messagesJson == null ? "[]" : messagesJson);
        } catch (JSONException e) {
            return errorObject("invalid_messages", "消息格式有误，请重试。");
        }
        JSONArray messages = new JSONArray();
        try {
            for (int i = 0; i < incoming.length(); i++) {
                JSONObject source = incoming.optJSONObject(i);
                if (source == null) continue;
                String role = source.optString("role", "");
                if (!"user".equals(role) && !"assistant".equals(role)) continue;
                String content = source.optString("content", "");
                if (content.trim().isEmpty()) continue;
                JSONObject item = new JSONObject();
                item.put("role", role);
                item.put("content", content);
                messages.put(item);
            }
        } catch (JSONException e) {
            return errorObject("invalid_messages", "消息格式有误，请重试。");
        }
        if (messages.length() == 0) {
            return errorObject("invalid_messages", "没有可发送的消息。");
        }
        JSONObject body = new JSONObject();
        try {
            if (webSearch) {
                // Web search is a server-side tool available on deepseek-flash.
                // Explicitly toggle thinking so that "search" (off) and
                // "deep search" (on) are both selected up-front.
                body.put("model", "deepseek-flash");
                JSONObject thinkingMode = new JSONObject();
                thinkingMode.put("type", thinking ? "enabled" : "disabled");
                body.put("thinking", thinkingMode);
                JSONArray tools = new JSONArray();
                JSONObject webSearchTool = new JSONObject();
                webSearchTool.put("type", "deepseek_web_search");
                tools.put(webSearchTool);
                body.put("tools", tools);
            } else {
                body.put("model", thinking ? "deepseek-reasoner" : "deepseek-chat");
            }
            body.put("messages", messages);
            body.put("stream", true);
        } catch (JSONException e) {
            return errorObject("invalid_messages", "消息格式有误，请重试。");
        }

        RequestHandle handle = new RequestHandle(requestId);
        requests.put(requestId, handle);
        Thread worker = new Thread(() -> runChat(handle, endpoint, key, body), "dsw-chat-" + requestId);
        worker.setDaemon(true);
        worker.start();
        return okObject();
    }

    void cancelChat(String requestId) {
        if (requestId == null) return;
        RequestHandle handle = requests.remove(requestId);
        if (handle == null) return;
        handle.cancelled.set(true);
        handle.disconnect();
        emitChatDoneEvent(handle, "cancelled");
    }

    void cancelAll() {
        List<String> ids = new ArrayList<>(requests.keySet());
        for (String id : ids) {
            RequestHandle handle = requests.remove(id);
            if (handle == null) continue;
            handle.cancelled.set(true);
            handle.finished.set(true);
            handle.disconnect();
        }
    }

    private void runChat(RequestHandle handle, String endpoint, String key, JSONObject body) {
        HttpURLConnection connection = null;
        try {
            if (handle.cancelled.get()) return;
            URL url = new URL(endpoint);
            connection = (HttpURLConnection) url.openConnection();
            handle.connection = connection;
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + key);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("Accept", "text/event-stream");
            connection.setRequestProperty("User-Agent", "DeepSeekVoiceLite/1.0 (Android)");
            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(payload.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(payload);
                output.flush();
            }
            if (handle.cancelled.get()) return;
            int status = connection.getResponseCode();
            if (handle.cancelled.get()) return;
            if (status < 200 || status >= 300) {
                String errorBody = readLimited(connection.getErrorStream(), MAX_ERROR_BYTES);
                emitChatError(handle, "http_" + status, HttpErrors.message(status, errorBody));
                return;
            }
            String contentType = connection.getContentType();
            String lowerType = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
            try (InputStream input = connection.getInputStream()) {
                if (lowerType.contains("application/json")) {
                    String raw = readLimited(input, MAX_JSON_BYTES);
                    if (handle.cancelled.get()) return;
                    runNonStreamingResponse(handle, raw);
                } else {
                    runStreamingResponse(handle, input);
                }
            }
        } catch (ApiProblem problem) {
            if (!handle.cancelled.get()) emitChatError(handle, problem.code, problem.getMessage());
        } catch (SocketTimeoutException e) {
            if (!handle.cancelled.get()) emitChatError(handle, "timeout", "请求超时，请检查网络后重试。");
        } catch (UnknownHostException e) {
            if (!handle.cancelled.get()) emitChatError(handle, "network", "无法连接服务器，请检查网络或 API 地址。");
        } catch (SSLException e) {
            if (!handle.cancelled.get()) emitChatError(handle, "ssl", "HTTPS 安全连接失败，请检查 API 地址后重试。");
        } catch (IOException e) {
            if (!handle.cancelled.get()) emitChatError(handle, "network", "网络连接失败，请检查网络后重试。");
        } catch (Exception e) {
            if (!handle.cancelled.get()) emitChatError(handle, "error", "请求失败，请稍后重试。");
        } finally {
            if (connection != null) {
                try {
                    connection.disconnect();
                } catch (Exception ignored) {
                    // nothing to clean up
                }
            }
            requests.remove(handle.id, handle);
        }
    }

    private void runStreamingResponse(RequestHandle handle, InputStream input) throws IOException, ApiProblem {
        BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8));
        StreamState state = new StreamState();
        StringBuilder nonStreamBuffer = new StringBuilder();
        boolean sawSse = false;
        String firstLine = reader.readLine();
        if (firstLine != null && firstLine.startsWith("\uFEFF")) firstLine = firstLine.substring(1);
        String line = firstLine;
        while (line != null) {
            if (handle.cancelled.get()) return;
            String trimmed = line.trim();
            if (trimmed.startsWith("data:")) {
                sawSse = true;
                String payload = trimmed.substring(5).trim();
                if ("[DONE]".equals(payload)) {
                    line = null;
                    break;
                }
                if (!payload.isEmpty()) {
                    JSONObject chunk;
                    try {
                        chunk = new JSONObject(payload);
                    } catch (JSONException e) {
                        // Ignore a malformed keep-alive style chunk and wait
                        // for the next well-formed one.
                        line = reader.readLine();
                        continue;
                    }
                    consumeObject(chunk, state, handle);
                }
            } else if (trimmed.startsWith("event:") || trimmed.startsWith("id:") || trimmed.startsWith("retry:")
                    || trimmed.isEmpty() || trimmed.startsWith(":")) {
                // SSE comments / metadata / blank separators carry no content.
            } else if (!sawSse) {
                if (nonStreamBuffer.length() < MAX_JSON_BYTES) {
                    nonStreamBuffer.append(line).append('\n');
                }
            }
            line = reader.readLine();
        }
        if (handle.cancelled.get()) return;
        if (sawSse) {
            if (state.gotContent) {
                emitChatDone(handle, state.finishReason == null ? "stop" : state.finishReason);
            } else {
                emitChatError(handle, "empty_response",
                        state.gotReasoning ? "只收到了思考过程，没有收到最终回答。请重试。" : "没有收到回复，请重试。");
            }
            return;
        }
        String raw = nonStreamBuffer.toString().trim();
        if (raw.isEmpty()) {
            emitChatError(handle, "empty_response", "服务器没有返回内容，请稍后重试。");
            return;
        }
        JSONObject whole;
        try {
            whole = new JSONObject(raw);
        } catch (JSONException e) {
            throw new ApiProblem("parse", "服务器返回了无法解析的数据，请稍后重试。");
        }
        consumeObject(whole, state, handle);
        if (state.gotContent) {
            emitChatDone(handle, state.finishReason == null ? "stop" : state.finishReason);
        } else {
            emitChatError(handle, "empty_response",
                    state.gotReasoning ? "只收到了思考过程，没有收到最终回答。请重试。" : "没有收到回复，请重试。");
        }
    }

    private void runNonStreamingResponse(RequestHandle handle, String raw) throws ApiProblem {
        StreamState state = new StreamState();
        JSONObject whole;
        try {
            whole = new JSONObject(raw);
        } catch (JSONException e) {
            throw new ApiProblem("parse", "服务器返回了无法解析的数据，请稍后重试。");
        }
        consumeObject(whole, state, handle);
        if (state.gotContent) {
            emitChatDone(handle, state.finishReason == null ? "stop" : state.finishReason);
        } else {
            emitChatError(handle, "empty_response",
                    state.gotReasoning ? "只收到了思考过程，没有收到最终回答。请重试。" : "没有收到回复，请重试。");
        }
    }

    private void consumeObject(JSONObject object, StreamState state, RequestHandle handle) throws ApiProblem {
        if (object == null) return;
        if (object.has("error")) {
            throw new ApiProblem("api_error", HttpErrors.extractErrorMessage(object));
        }
        JSONArray choices = object.optJSONArray("choices");
        if (choices == null || choices.length() == 0) return;
        JSONObject choice = choices.optJSONObject(0);
        if (choice == null) return;
        JSONObject delta = choice.optJSONObject("delta");
        if (delta == null) delta = choice.optJSONObject("message");
        if (delta != null) {
            String reasoning = optionalText(delta, "reasoning_content");
            if (reasoning == null) reasoning = optionalText(delta, "reasoning");
            if (reasoning != null) {
                state.gotReasoning = true;
                emitDelta(handle, "reasoning", reasoning);
            }
            String content = optionalText(delta, "content");
            if (content != null) {
                state.gotContent = true;
                emitDelta(handle, "content", content);
            }
            JSONArray annotations = delta.optJSONArray("annotations");
            if (annotations != null && annotations.length() > 0) {
                emitCitations(handle, state, annotations);
            }
        }
        JSONObject toolEvent = choice.optJSONObject("server_tool_event");
        if (toolEvent != null) {
            handleServerToolEvent(handle, toolEvent);
        }
        String finish = optionalText(choice, "finish_reason");
        if (finish != null) state.finishReason = finish;
    }

    /**
     * Chat Completions streams search progress as choice.server_tool_event.
     * Forward just enough display data (queries, URLs, sources, page titles)
     * to the WebView; the actual searching/reading happens server-side.
     */
    private void handleServerToolEvent(RequestHandle handle, JSONObject event) {
        String type = event.optString("type", "");
        if (!"call_started".equals(type) && !"call_completed".equals(type)) return;
        JSONObject call = event.optJSONObject("call");
        if (call == null) return;
        JSONObject data = new JSONObject();
        try {
            data.put("requestId", handle.id);
            data.put("phase", "call_started".equals(type) ? "started" : "completed");
            data.put("step", event.optInt("step", 0));
            data.put("kind", call.optString("kind", ""));
            data.put("tool", call.optString("type", ""));
            JSONObject action = call.optJSONObject("action");
            if (action != null) {
                data.put("actionType", action.optString("type", ""));
                JSONArray queries = action.optJSONArray("queries");
                if (queries != null) data.put("queries", queries);
                String url = optionalText(action, "url");
                if (url != null) data.put("url", url);
            }
            if ("call_completed".equals(type)) {
                data.put("status", call.optString("status", ""));
                JSONArray sources = call.optJSONArray("sources");
                if (sources != null) data.put("sources", sources);
                JSONObject page = call.optJSONObject("page");
                if (page != null) data.put("page", page);
                JSONObject error = call.optJSONObject("error");
                if (error != null) data.put("errorCode", error.optString("code", ""));
            }
        } catch (JSONException e) {
            return;
        }
        emitChatSearch(handle, data);
    }

    /**
     * The last chunk carries message.annotations with url_citation entries.
     * There are no inline citation markers in Chat Completions content, so the
     * app renders these as a "sources" list underneath the answer.
     */
    private void emitCitations(RequestHandle handle, StreamState state, JSONArray annotations) {
        if (state.citationsSent) return;
        JSONArray citations = new JSONArray();
        for (int i = 0; i < annotations.length(); i++) {
            JSONObject annotation = annotations.optJSONObject(i);
            if (annotation == null || !"url_citation".equals(annotation.optString("type", ""))) continue;
            JSONObject citation = annotation.optJSONObject("url_citation");
            if (citation == null) continue;
            String url = optionalText(citation, "url");
            if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) continue;
            JSONObject item = new JSONObject();
            try {
                item.put("url", url);
                String title = optionalText(citation, "title");
                if (title != null) item.put("title", title);
            } catch (JSONException ignored) {
                continue;
            }
            citations.put(item);
        }
        if (citations.length() == 0) return;
        state.citationsSent = true;
        JSONObject data = new JSONObject();
        try {
            data.put("requestId", handle.id);
            data.put("phase", "citations");
            data.put("citations", citations);
        } catch (JSONException e) {
            return;
        }
        emitChatSearch(handle, data);
    }

    private void emitChatSearch(RequestHandle handle, JSONObject data) {
        if (handle.cancelled.get() || handle.finished.get()) return;
        sink.emit("chatSearch", data);
    }

    private static String optionalText(JSONObject object, String key) {
        if (object == null || !object.has(key) || object.isNull(key)) return null;
        Object value = object.opt(key);
        if (!(value instanceof String)) return null;
        String text = (String) value;
        return text.isEmpty() ? null : text;
    }

    private void emitDelta(RequestHandle handle, String kind, String text) {
        if (handle.cancelled.get() || handle.finished.get()) return;
        JSONObject data = new JSONObject();
        try {
            data.put("requestId", handle.id);
            data.put("kind", kind);
            data.put("text", text);
        } catch (JSONException e) {
            return;
        }
        sink.emit("chatDelta", data);
    }

    private void emitChatDone(RequestHandle handle, String finishReason) {
        if (handle.cancelled.get()) return;
        emitChatDoneEvent(handle, finishReason);
    }

    private void emitChatDoneEvent(RequestHandle handle, String finishReason) {
        if (!handle.finished.compareAndSet(false, true)) return;
        JSONObject data = new JSONObject();
        try {
            data.put("requestId", handle.id);
            data.put("finishReason", finishReason == null ? "stop" : finishReason);
        } catch (JSONException ignored) {
            // plain strings cannot fail
        }
        sink.emit("chatDone", data);
    }

    private void emitChatError(RequestHandle handle, String code, String message) {
        if (handle.cancelled.get()) return;
        if (!handle.finished.compareAndSet(false, true)) return;
        JSONObject data = new JSONObject();
        try {
            data.put("requestId", handle.id);
            data.put("code", code);
            data.put("message", message);
        } catch (JSONException ignored) {
            // plain strings cannot fail
        }
        sink.emit("chatError", data);
    }

    private static String readLimited(InputStream input, int maxBytes) throws IOException {
        if (input == null) return "";
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        boolean truncated = false;
        int read;
        while ((read = input.read(buffer)) != -1) {
            if (total + read > maxBytes) {
                int remaining = maxBytes - total;
                if (remaining > 0) output.write(buffer, 0, remaining);
                truncated = true;
                break;
            }
            output.write(buffer, 0, read);
            total += read;
        }
        String text = new String(output.toByteArray(), StandardCharsets.UTF_8);
        return truncated ? text + "…" : text;
    }

    /* ───────────────────────── connection test ───────────────────────── */

    JSONObject startTest(String requestId, String rawKey, String rawBaseUrl) {
        if (!validRequestId(requestId)) {
            return errorObject("invalid_request", "测试请求无效。");
        }
        String base;
        try {
            base = SettingsRepository.normalizeBaseUrl(rawBaseUrl);
        } catch (IllegalArgumentException e) {
            return errorObject("invalid_config", e.getMessage());
        }
        String key = rawKey == null ? "" : rawKey.trim();
        if (!key.isEmpty()) {
            if (key.regionMatches(true, 0, "bearer ", 0, 7)) {
                return errorObject("invalid_key", "只需填写 API Key 本身，不要包含 Bearer 前缀。");
            }
            for (int i = 0; i < key.length(); i++) {
                if (Character.isWhitespace(key.charAt(i))) {
                    return errorObject("invalid_key", "API Key 中不应包含空格或换行。");
                }
            }
        } else {
            key = repository.getApiKey();
        }
        if (key == null || key.isEmpty()) {
            return errorObject("missing_key", "请先填写 API Key。");
        }
        final String endpointBase = base;
        final String apiKey = key;
        Thread worker = new Thread(() -> runTest(requestId, endpointBase, apiKey), "dsw-test-" + requestId);
        worker.setDaemon(true);
        worker.start();
        return okObject();
    }

    private void runTest(String requestId, String base, String key) {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(base + "/models");
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(20_000);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + key);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", "DeepSeekVoiceLite/1.0 (Android)");
            int status = connection.getResponseCode();
            if (status >= 200 && status < 300) {
                String raw = readLimited(connection.getInputStream(), MAX_ERROR_BYTES);
                emitTest(requestId, true, describeModels(raw));
            } else {
                String raw = readLimited(connection.getErrorStream(), MAX_ERROR_BYTES);
                emitTest(requestId, false, HttpErrors.message(status, raw));
            }
        } catch (SocketTimeoutException e) {
            emitTest(requestId, false, "连接超时，请检查网络后重试。");
        } catch (UnknownHostException e) {
            emitTest(requestId, false, "无法连接服务器，请检查网络或 API 地址。");
        } catch (SSLException e) {
            emitTest(requestId, false, "HTTPS 安全连接失败，请检查 API 地址。");
        } catch (IOException e) {
            emitTest(requestId, false, "网络连接失败，请检查网络后重试。");
        } catch (Exception e) {
            emitTest(requestId, false, "测试失败，请稍后重试。");
        } finally {
            if (connection != null) {
                try {
                    connection.disconnect();
                } catch (Exception ignored) {
                    // nothing to clean up
                }
            }
        }
    }

    private static String describeModels(String raw) {
        try {
            JSONObject object = new JSONObject(raw);
            JSONArray data = object.optJSONArray("data");
            if (data != null && data.length() > 0) {
                List<String> names = new ArrayList<>();
                for (int i = 0; i < data.length() && names.size() < 4; i++) {
                    JSONObject item = data.optJSONObject(i);
                    if (item == null) continue;
                    String id = item.optString("id", "");
                    if (!id.isEmpty()) names.add(id);
                }
                if (!names.isEmpty()) {
                    return "连接成功 · 可用模型：" + joinNames(names);
                }
            }
        } catch (JSONException ignored) {
            // A proxy can return a non-standard but successful /models body.
        }
        return "连接成功，API 可以访问。";
    }

    private static String joinNames(List<String> names) {
        StringBuilder builder = new StringBuilder();
        for (int i = 0; i < names.size(); i++) {
            if (i > 0) builder.append("、");
            builder.append(names.get(i));
        }
        return builder.toString();
    }

    private void emitTest(String requestId, boolean ok, String message) {
        JSONObject data = new JSONObject();
        try {
            data.put("requestId", requestId);
            data.put("ok", ok);
            data.put("message", message);
        } catch (JSONException ignored) {
            return;
        }
        sink.emit("settingsTestResult", data);
    }
}
