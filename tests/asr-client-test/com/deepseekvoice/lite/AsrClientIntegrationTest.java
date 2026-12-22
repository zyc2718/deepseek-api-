package com.deepseekvoice.lite;

/**
 * Host-JVM integration check for the exact upload code used by the APK.
 * It talks to tests/mock-api-server.cjs over real HTTP, so it verifies WAV
 * generation, multipart framing, Authorization, response parsing and friendly
 * error mapping without needing an Android microphone.
 */
public final class AsrClientIntegrationTest {
    private AsrClientIntegrationTest() {
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void main(String[] args) throws Exception {
        String endpoint = args.length > 0 ? args[0] : "http://127.0.0.1:8787/v1/tools/asr";
        String key = args.length > 1 ? args[1] : "sk-emulator-test-1234";

        int samples = 32000; // two seconds at 16 kHz
        byte[] pcm = new byte[samples * 2];
        for (int i = 0; i < samples; i++) {
            int value = (int) Math.round(2800 * Math.sin(2 * Math.PI * 220 * i / 16000.0));
            pcm[i * 2] = (byte) (value & 0xff);
            pcm[i * 2 + 1] = (byte) ((value >> 8) & 0xff);
        }
        byte[] wav = AsrClient.buildWav(pcm, 16000);
        check(wav.length == pcm.length + 44, "WAV header length");
        check(new String(wav, 0, 4, "US-ASCII").equals("RIFF"), "RIFF marker");
        check(new String(wav, 8, 4, "US-ASCII").equals("WAVE"), "WAVE marker");
        check((wav[24] & 0xff) == 0x80 && (wav[25] & 0xff) == 0x3e, "16000 Hz sample rate in fmt chunk");
        check((wav[34] & 0xff) == 16, "16-bit PCM");

        AsrClient.Result success = AsrClient.transcribe(endpoint, key, wav, new AsrClient.UploadHandle());
        check(success.ok, "valid ASR upload should succeed: " + success.code + " " + success.message);
        check(success.text.equals("请用三句话解释量子纠缠"), "transcript mismatch: " + success.text);
        check(success.durationMs >= 1900 && success.durationMs <= 2100, "duration_ms from server: " + success.durationMs);
        System.out.println("PASS  ASR WAV multipart upload -> text + duration_ms (" + success.durationMs + " ms)");

        AsrClient.Result unauthorized = AsrClient.transcribe(endpoint, "sk-definitely-wrong", wav, new AsrClient.UploadHandle());
        check(!unauthorized.ok && "http_401".equals(unauthorized.code), "401 mapping: " + unauthorized.code);
        check(unauthorized.message.contains("API Key 无效或已过期"), "friendly 401 copy: " + unauthorized.message);
        System.out.println("PASS  ASR 401 -> friendly API Key message");

        byte[] invalid = "this is not a valid wav file, only a test payload for 400".getBytes("UTF-8");
        AsrClient.Result badRequest = AsrClient.transcribe(endpoint, key, invalid, new AsrClient.UploadHandle());
        check(!badRequest.ok && "http_400".equals(badRequest.code), "400 mapping: " + badRequest.code);
        check(badRequest.message.contains("请求有误"), "friendly 400 copy: " + badRequest.message);
        System.out.println("PASS  ASR 400 -> friendly request error");

        AsrClient.UploadHandle cancelled = new AsrClient.UploadHandle();
        cancelled.cancel();
        AsrClient.Result none = AsrClient.transcribe(endpoint, key, wav, cancelled);
        check(!none.ok && "cancelled".equals(none.code), "pre-cancelled upload must not run");
        System.out.println("PASS  ASR cancellation handle");

        System.out.println("ASR CLIENT INTEGRATION PASSED");
    }
}
