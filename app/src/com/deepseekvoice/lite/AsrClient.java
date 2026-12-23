package com.deepseekvoice.lite;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;

import javax.net.ssl.SSLException;

/**
 * Uploads a 16 kHz mono 16-bit PCM WAV to DeepSeek's speech-to-text tool and
 * parses the transcript. Pure Java + org.json, with no Android dependencies,
 * so the exact upload code can be verified by the host-side integration test.
 */
final class AsrClient {
    private static final int MAX_RESPONSE_BYTES = 1024 * 1024;

    private AsrClient() {
    }

    static final class UploadHandle {
        private volatile HttpURLConnection connection;
        private volatile boolean cancelled;

        void attach(HttpURLConnection value) {
            connection = value;
            if (cancelled) disconnect(value);
        }

        void detach() {
            connection = null;
        }

        void cancel() {
            cancelled = true;
            disconnect(connection);
        }

        boolean isCancelled() {
            return cancelled;
        }

        private static void disconnect(HttpURLConnection value) {
            if (value == null) return;
            try {
                value.disconnect();
            } catch (Exception ignored) {
                // Disconnecting is best effort.
            }
        }
    }

    static final class Result {
        final boolean ok;
        final String text;
        final long durationMs;
        final String code;
        final String message;

        private Result(boolean ok, String text, long durationMs, String code, String message) {
            this.ok = ok;
            this.text = text;
            this.durationMs = durationMs;
            this.code = code;
            this.message = message;
        }

        static Result success(String text, long durationMs) {
            return new Result(true, text, durationMs, "", "");
        }

        static Result error(String code, String message) {
            return new Result(false, "", 0L, code == null ? "error" : code, message == null ? "" : message);
        }
    }

    static Result transcribe(String endpoint, String apiKey, byte[] wav, UploadHandle handle) {
        if (wav == null || wav.length < 45) {
            return Result.error("invalid_audio", "没有可上传的录音，请重试。");
        }
        if (handle != null && handle.isCancelled()) return Result.error("cancelled", "");
        String boundary = "----DeepSeekVoice" + Long.toHexString(System.nanoTime());
        byte[] multipart = buildMultipart(boundary, wav);
        HttpURLConnection connection = null;
        boolean reusable = false;
        try {
            URL url = new URL(endpoint);
            connection = (HttpURLConnection) url.openConnection();
            if (handle != null) handle.attach(connection);
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(20_000);
            connection.setReadTimeout(120_000);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + apiKey);
            connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", "DeepSeekVoiceLite/1.1 (Android)");
            connection.setFixedLengthStreamingMode(multipart.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(multipart);
                output.flush();
            }
            if (handle != null && handle.isCancelled()) return Result.error("cancelled", "");
            int status = connection.getResponseCode();
            if (handle != null && handle.isCancelled()) return Result.error("cancelled", "");
            if (status < 200 || status >= 300) {
                String rawError = readLimited(connection.getErrorStream(), 16 * 1024);
                return Result.error("http_" + status, HttpErrors.message(status, rawError));
            }
            String raw;
            try (InputStream input = connection.getInputStream()) {
                raw = readLimited(input, MAX_RESPONSE_BYTES);
            }
            // The response was consumed completely. Leave the underlying
            // keep-alive connection in HttpURLConnection's pool so the next
            // utterance can skip a fresh TCP + TLS handshake.
            reusable = true;
            if (handle != null && handle.isCancelled()) return Result.error("cancelled", "");
            JSONObject object;
            try {
                object = new JSONObject(raw);
            } catch (JSONException e) {
                return Result.error("parse", "语音识别返回了无法解析的数据，请重试。");
            }
            String text = object.optString("text", "").trim();
            long durationMs = object.optLong("duration_ms", 0L);
            if (text.isEmpty()) {
                return Result.error("no_match", "没有听清，请靠近麦克风再说一次，或改用文字输入。");
            }
            return Result.success(text, durationMs);
        } catch (SocketTimeoutException e) {
            return Result.error("timeout", "语音识别超时，请检查网络后重试。");
        } catch (UnknownHostException e) {
            return Result.error("network", "无法连接服务器，请检查网络或 API 地址。");
        } catch (SSLException e) {
            return Result.error("ssl", "HTTPS 安全连接失败，请检查 API 地址。");
        } catch (IOException e) {
            if (handle != null && handle.isCancelled()) return Result.error("cancelled", "");
            return Result.error("network", "网络连接失败，请检查网络后重试。");
        } catch (Exception e) {
            if (handle != null && handle.isCancelled()) return Result.error("cancelled", "");
            return Result.error("error", "语音识别失败，请稍后重试。");
        } finally {
            if (handle != null) handle.detach();
            if (connection != null && !reusable) {
                try {
                    connection.disconnect();
                } catch (Exception ignored) {
                    // Nothing to clean up.
                }
            }
        }
    }

    static byte[] buildWav(byte[] pcm) {
        return buildWav(pcm, 16000);
    }

    static byte[] buildWav(byte[] pcm, int sampleRate) {
        ByteArrayOutputStream wav = new ByteArrayOutputStream(pcm.length + 44);
        writeAscii(wav, "RIFF");
        writeIntLE(wav, 36 + pcm.length);
        writeAscii(wav, "WAVE");
        writeAscii(wav, "fmt ");
        writeIntLE(wav, 16);
        writeShortLE(wav, 1); // PCM
        writeShortLE(wav, 1); // mono
        writeIntLE(wav, sampleRate);
        writeIntLE(wav, sampleRate * 2); // byte rate
        writeShortLE(wav, 2); // block align
        writeShortLE(wav, 16); // bits per sample
        writeAscii(wav, "data");
        writeIntLE(wav, pcm.length);
        wav.write(pcm, 0, pcm.length);
        return wav.toByteArray();
    }

    static byte[] buildMultipart(String boundary, byte[] wav) {
        ByteArrayOutputStream body = new ByteArrayOutputStream(wav.length + 512);
        byte[] prefix = ("--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\n"
                + "Content-Type: audio/wav\r\n\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] suffix = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        body.write(prefix, 0, prefix.length);
        body.write(wav, 0, wav.length);
        body.write(suffix, 0, suffix.length);
        return body.toByteArray();
    }

    private static void writeAscii(ByteArrayOutputStream output, String value) {
        byte[] bytes = value.getBytes(StandardCharsets.US_ASCII);
        output.write(bytes, 0, bytes.length);
    }

    private static void writeIntLE(ByteArrayOutputStream output, int value) {
        output.write(value & 0xff);
        output.write((value >> 8) & 0xff);
        output.write((value >> 16) & 0xff);
        output.write((value >> 24) & 0xff);
    }

    private static void writeShortLE(ByteArrayOutputStream output, int value) {
        output.write(value & 0xff);
        output.write((value >> 8) & 0xff);
    }

    private static String readLimited(InputStream input, int maxBytes) throws IOException {
        if (input == null) return "";
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        int read;
        while ((read = input.read(buffer)) != -1) {
            if (total + read > maxBytes) {
                output.write(buffer, 0, Math.max(0, maxBytes - total));
                break;
            }
            output.write(buffer, 0, read);
            total += read;
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }
}
