package com.deepseekvoice.lite;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Shared friendly error copy for chat, model listing and speech-to-text.
 * Pure Java + org.json so it can be exercised on a regular JVM as well.
 */
final class HttpErrors {
    private HttpErrors() {
    }

    static String message(int status, String rawBody) {
        String detail = extractServerMessage(rawBody);
        switch (status) {
            case 400:
                return "请求有误" + (detail.isEmpty() ? "，请稍后重试。" : "：" + detail);
            case 401:
                return "API Key 无效或已过期，请到 API 设置中检查。";
            case 402:
                return "DeepSeek 账户余额不足，请充值后再试。";
            case 403:
                return "没有权限访问该接口，请检查 API Key。";
            case 404:
                return "接口地址不存在，请检查 API 地址。";
            case 408:
                return "上传超时，请检查网络后重试。";
            case 413:
                return "上传内容过大，请缩短后重试。";
            case 422:
                return "请求参数有误" + (detail.isEmpty() ? "。" : "：" + detail);
            case 429:
                return "请求过于频繁，请稍后再试。";
            case 500:
            case 502:
            case 503:
                return "DeepSeek 服务暂时繁忙，请稍后重试。";
            case 504:
                return "DeepSeek 服务响应超时，请稍后重试。";
            default:
                return "请求失败（HTTP " + status + "）" + (detail.isEmpty() ? "，请稍后重试。" : "：" + detail);
        }
    }

    static String extractErrorMessage(JSONObject object) {
        Object error = object.opt("error");
        if (error instanceof JSONObject) {
            String message = ((JSONObject) error).optString("message", "");
            if (!message.isEmpty()) return truncate(cleanWhitespace(message), 360);
        } else if (error instanceof String && !((String) error).isEmpty()) {
            return truncate(cleanWhitespace((String) error), 360);
        }
        String message = object.optString("message", "");
        return message.isEmpty() ? "请求失败，请稍后重试。" : truncate(cleanWhitespace(message), 360);
    }

    private static String extractServerMessage(String rawBody) {
        if (rawBody == null) return "";
        String trimmed = rawBody.trim();
        if (trimmed.isEmpty()) return "";
        try {
            JSONObject object = new JSONObject(trimmed);
            Object error = object.opt("error");
            if (error instanceof JSONObject) {
                String message = ((JSONObject) error).optString("message", "");
                if (!message.isEmpty()) return truncate(cleanWhitespace(message), 240);
            } else if (error instanceof String) {
                return truncate(cleanWhitespace((String) error), 240);
            }
            String message = object.optString("message", "");
            if (!message.isEmpty()) return truncate(cleanWhitespace(message), 240);
        } catch (JSONException ignored) {
            // Most gateway errors are HTML or plain text.
        }
        String plain = stripTags(trimmed);
        return truncate(cleanWhitespace(plain), 240);
    }

    private static String stripTags(String value) {
        StringBuilder out = new StringBuilder(value.length());
        boolean insideTag = false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '<') insideTag = true;
            else if (c == '>') insideTag = false;
            else if (!insideTag) out.append(c);
        }
        return out.toString();
    }

    private static String cleanWhitespace(String value) {
        return value.replaceAll("\\s+", " ").trim();
    }

    private static String truncate(String value, int max) {
        if (value.length() <= max) return value;
        return value.substring(0, max) + "…";
    }
}
