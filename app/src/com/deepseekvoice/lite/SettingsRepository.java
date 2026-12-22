package com.deepseekvoice.lite;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.MalformedURLException;
import java.net.URL;
import java.util.Locale;

/**
 * Owns the API configuration. The API key never crosses into JavaScript:
 * the web layer only ever sees a boolean and a masked hint.
 */
final class SettingsRepository {
    static final String DEFAULT_BASE = "https://api.deepseek.com";
    private static final String PREFS = "deepseek_voice_lite_prefs";
    private static final String KEY_CIPHERTEXT = "api_key_ciphertext";
    private static final String KEY_IV = "api_key_iv";
    private static final String KEY_BASE = "api_base";

    private final SharedPreferences prefs;
    private final SecureStore secureStore = new SecureStore();

    SettingsRepository(Context context) {
        this.prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isLoopbackHost(String host) {
        return "localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host);
    }

    static String normalizeBaseUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) value = DEFAULT_BASE;
        URL url;
        try {
            url = new URL(value);
        } catch (MalformedURLException e) {
            throw new IllegalArgumentException("请输入有效的 API 地址，例如 https://api.deepseek.com");
        }
        String protocol = url.getProtocol().toLowerCase(Locale.ROOT);
        if (!"https".equals(protocol) && !"http".equals(protocol)) {
            throw new IllegalArgumentException("API 地址需要以 https:// 开头。");
        }
        if (url.getUserInfo() != null || url.getQuery() != null || url.getRef() != null) {
            throw new IllegalArgumentException("API 地址不能包含账号、查询参数或 # 片段。");
        }
        String host = url.getHost();
        if (host == null || host.isEmpty()) {
            throw new IllegalArgumentException("请输入有效的 API 地址。");
        }
        if ("http".equals(protocol) && !isLoopbackHost(host.toLowerCase(Locale.ROOT))) {
            throw new IllegalArgumentException("API 地址必须使用 HTTPS（仅本机调试地址可用 HTTP）。");
        }
        String path = url.getPath() == null ? "" : url.getPath();
        while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
        if (path.endsWith("/chat/completions")) {
            path = path.substring(0, path.length() - "/chat/completions".length());
        }
        if (path.endsWith("/models")) {
            path = path.substring(0, path.length() - "/models".length());
        }
        while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
        return protocol + "://" + url.getAuthority() + path;
    }

    synchronized String getBaseUrl() {
        String stored = prefs.getString(KEY_BASE, DEFAULT_BASE);
        try {
            return normalizeBaseUrl(stored);
        } catch (IllegalArgumentException e) {
            return DEFAULT_BASE;
        }
    }

    synchronized String getEndpoint(String suffix) {
        String base = getBaseUrl();
        String clean = suffix == null ? "" : suffix;
        while (clean.startsWith("/")) clean = clean.substring(1);
        return base + "/" + clean;
    }

    /**
     * DeepSeek's tools endpoints live under /v1/tools/asr. The default stored
     * base is https://api.deepseek.com (without /v1), while a custom or mock
     * base may already end in /v1.
     */
    synchronized String getAsrEndpoint() {
        String base = getBaseUrl();
        if (base.endsWith("/v1")) return base + "/tools/asr";
        return base + "/v1/tools/asr";
    }

    synchronized String getApiKey() {
        String ciphertext = prefs.getString(KEY_CIPHERTEXT, null);
        String iv = prefs.getString(KEY_IV, null);
        if (ciphertext == null || ciphertext.isEmpty() || iv == null || iv.isEmpty()) return null;
        try {
            String key = secureStore.decrypt(ciphertext, iv);
            return key == null || key.trim().isEmpty() ? null : key;
        } catch (Exception e) {
            // A restored backup can contain ciphertext without the device-bound
            // Keystore key. Treat that as "no key configured" and let the user
            // enter it again.
            prefs.edit().remove(KEY_CIPHERTEXT).remove(KEY_IV).apply();
            return null;
        }
    }

    synchronized JSONObject snapshot() {
        JSONObject result = new JSONObject();
        String key = getApiKey();
        try {
            result.put("hasKey", key != null);
            result.put("keyHint", key == null ? "" : hintForKey(key));
            result.put("baseUrl", getBaseUrl());
        } catch (JSONException ignored) {
            // Plain string values cannot fail to serialize.
        }
        return result;
    }

    synchronized JSONObject save(String rawKey, String rawBaseUrl, boolean clearKey) throws Exception {
        String base = normalizeBaseUrl(rawBaseUrl);
        String key = rawKey == null ? "" : rawKey.trim();
        if (!clearKey && !key.isEmpty()) {
            if (key.regionMatches(true, 0, "bearer ", 0, 7)) {
                throw new IllegalArgumentException("只需填写 API Key 本身，不要包含 Bearer 前缀。");
            }
            if (containsWhitespace(key)) {
                throw new IllegalArgumentException("API Key 中不应包含空格或换行。");
            }
        }
        SharedPreferences.Editor editor = prefs.edit();
        if (clearKey) {
            editor.remove(KEY_CIPHERTEXT).remove(KEY_IV);
        } else if (!key.isEmpty()) {
            SecureStore.Encrypted encrypted = secureStore.encrypt(key);
            editor.putString(KEY_CIPHERTEXT, encrypted.ciphertext);
            editor.putString(KEY_IV, encrypted.iv);
        }
        editor.putString(KEY_BASE, base);
        if (!editor.commit()) {
            throw new IOException("保存设置失败，请重试。");
        }
        return snapshot();
    }

    private static boolean containsWhitespace(String value) {
        for (int i = 0; i < value.length(); i++) {
            if (Character.isWhitespace(value.charAt(i))) return true;
        }
        return false;
    }

    private static String hintForKey(String key) {
        String tail = key.length() > 4 ? key.substring(key.length() - 4) : key;
        String prefix = key.startsWith("sk-") ? "sk-" : "";
        return prefix + "••••••••" + tail;
    }
}
