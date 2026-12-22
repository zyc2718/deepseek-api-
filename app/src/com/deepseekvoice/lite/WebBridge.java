package com.deepseekvoice.lite;

import android.app.Activity;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The only bridge exposed to the local WebView. The API key lives exclusively
 * on the native side and is never returned to JavaScript.
 */
final class WebBridge {
    interface Host {
        void openExternal(String url);
        void openAppSettings();
        void openSpeechSettings();
        void copyToClipboard(String text);
        void shareText(String text);
        void haptic(String kind);
    }

    private final Activity activity;
    private final WebView webView;
    private final SettingsRepository repository;
    private final Host host;
    private final AtomicBoolean destroyed = new AtomicBoolean(false);

    private ApiClient apiClient;
    private SpeechController speechController;

    WebBridge(Activity activity, WebView webView, SettingsRepository repository, Host host) {
        this.activity = activity;
        this.webView = webView;
        this.repository = repository;
        this.host = host;
    }

    void attach(ApiClient apiClient, SpeechController speechController) {
        this.apiClient = apiClient;
        this.speechController = speechController;
    }

    void destroy() {
        destroyed.set(true);
        apiClient = null;
        speechController = null;
    }

    private static String errorResult(String message) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", false);
            result.put("error", message == null ? "操作失败，请重试。" : message);
        } catch (JSONException ignored) {
            // String values cannot fail to serialize.
        }
        return result.toString();
    }

    @JavascriptInterface
    public String getBootstrap() {
        JSONObject result = new JSONObject();
        try {
            result.put("settings", repository.snapshot());
            if (speechController != null) {
                JSONObject runtime = speechController.runtimeStatus();
                result.put("micGranted", runtime.optBoolean("micGranted", false));
                result.put("speechAvailable", runtime.optBoolean("speechAvailable", false));
                result.put("sdkInt", runtime.optInt("sdkInt", 0));
            }
        } catch (JSONException ignored) {
            // All values are primitives or JSONObjects.
        }
        return result.toString();
    }

    @JavascriptInterface
    public String getRuntimeStatus() {
        if (speechController == null) return "{}";
        return speechController.runtimeStatus().toString();
    }

    @JavascriptInterface
    public String saveSettings(String payloadJson) {
        try {
            JSONObject payload = new JSONObject(payloadJson == null ? "{}" : payloadJson);
            String rawKey = payload.optString("apiKey", "");
            String rawBase = payload.optString("baseUrl", "");
            boolean clearKey = payload.optBoolean("clearKey", false);
            JSONObject settings = repository.save(rawKey, rawBase, clearKey);
            JSONObject result = new JSONObject();
            result.put("ok", true);
            result.put("settings", settings);
            return result.toString();
        } catch (IllegalArgumentException e) {
            return errorResult(e.getMessage());
        } catch (Exception e) {
            return errorResult("保存设置失败，请重试。");
        }
    }

    @JavascriptInterface
    public String startChat(String requestId, String messagesJson, boolean thinking, boolean webSearch) {
        if (apiClient == null) {
            JSONObject result = new JSONObject();
            try {
                result.put("ok", false);
                result.put("error", "missing_key");
                result.put("message", "服务尚未就绪，请重试。");
            } catch (JSONException ignored) {
                // Primitive values cannot fail to serialize.
            }
            return result.toString();
        }
        return apiClient.startChat(requestId, messagesJson, thinking, webSearch).toString();
    }

    @JavascriptInterface
    public void cancelChat(String requestId) {
        if (apiClient != null) apiClient.cancelChat(requestId);
    }

    @JavascriptInterface
    public String startTest(String requestId, String rawKey, String baseUrl) {
        if (apiClient == null) return errorResult("服务尚未就绪，请重试。");
        return apiClient.startTest(requestId, rawKey, baseUrl).toString();
    }

    @JavascriptInterface
    public void speechStart() {
        if (speechController != null) speechController.startListening();
    }

    @JavascriptInterface
    public void speechStop() {
        if (speechController != null) speechController.stopListening();
    }

    @JavascriptInterface
    public void speechCancel(String reason) {
        if (speechController != null) speechController.cancelListening();
    }

    @JavascriptInterface
    public void requestMicPermission() {
        if (speechController != null) speechController.requestMicPermission();
    }

    @JavascriptInterface
    public void openUrl(String url) {
        if (url == null || url.length() > 2048) return;
        Uri uri;
        try {
            uri = Uri.parse(url);
        } catch (Exception e) {
            return;
        }
        String scheme = uri.getScheme();
        if (scheme == null) return;
        scheme = scheme.toLowerCase(java.util.Locale.ROOT);
        if (!"https".equals(scheme) && !"http".equals(scheme)) return;
        if (uri.getHost() == null || uri.getHost().isEmpty()) return;
        host.openExternal(uri.toString());
    }

    @JavascriptInterface
    public void openAppSettings() {
        host.openAppSettings();
    }

    @JavascriptInterface
    public void openSpeechSettings() {
        host.openSpeechSettings();
    }

    @JavascriptInterface
    public void copyText(String text) {
        if (text == null) return;
        host.copyToClipboard(text);
    }

    @JavascriptInterface
    public void shareText(String text) {
        if (text == null) return;
        host.shareText(text);
    }

    @JavascriptInterface
    public void haptic(String kind) {
        host.haptic(kind == null ? "tap" : kind);
    }

    /** Called from native worker threads; always hops to the UI thread. */
    void emit(String event, JSONObject data) {
        if (destroyed.get() || event == null) return;
        final String script;
        try {
            JSONObject payload = data == null ? new JSONObject() : data;
            script = "(function(){try{var e=" + JSONObject.quote(event) + ";var d=JSON.parse("
                    + JSONObject.quote(payload.toString())
                    + ");if(window.__native&&typeof window.__native.handle==='function'){window.__native.handle(e,d);}}catch(_e){}})();";
        } catch (Exception e) {
            return;
        }
        webView.post(() -> {
            if (destroyed.get()) return;
            try {
                webView.evaluateJavascript(script, null);
            } catch (Exception ignored) {
                // The Activity / WebView may be tearing down.
            }
        });
    }
}
