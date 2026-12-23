package com.deepseekvoice.lite;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;

/**
 * Hold-to-talk voice input backed by DeepSeek's speech-to-text endpoint.
 *
 * The capture thread owns the complete AudioRecord lifecycle (create, read,
 * stop, release). On release it drains the hardware buffer briefly before
 * tearing the recorder down, so the buffered speech is not truncated. If a
 * device/source/sample-rate combination yields no PCM, the thread automatically
 * tries other common microphone configurations before giving up. Once a
 * working configuration delivers frames it is kept for the whole utterance.
 *
 * PCM is wrapped in a WAV header and uploaded to POST {api}/v1/tools/asr with
 * the same DeepSeek API key as chat.
 */
final class SpeechController {
    interface EventSink {
        void emit(String event, JSONObject data);
    }

    static final int REQUEST_MIC = 7401;
    private static final int MAX_RECORD_MS = 115_000;
    private static final int PROBE_MS = 300; // how long to wait for a config's first frames
    private static final int DRAIN_MS = 80; // keep reading the buffered tail after release
    private static final long DRAIN_WAIT_MS = 700; // upload may start even if stop()/release() is still slow
    private static final int MAX_PCM_BYTES = 7_500_000; // comfortably below the 8 MiB limit

    // Order: usual path first, then alternate rate/source combinations used by
    // devices whose first AudioRecord setup starts but never delivers frames.
    private static final int[][] CONFIGS = {
            {MediaRecorder.AudioSource.MIC, 16000},
            {MediaRecorder.AudioSource.MIC, 44100},
            {MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000},
            {MediaRecorder.AudioSource.VOICE_RECOGNITION, 44100},
            {MediaRecorder.AudioSource.DEFAULT, 16000},
            {MediaRecorder.AudioSource.DEFAULT, 44100},
            {MediaRecorder.AudioSource.MIC, 48000},
            {MediaRecorder.AudioSource.DEFAULT, 48000},
    };

    private final Activity activity;
    private final SettingsRepository repository;
    private final EventSink sink;
    private final Handler main = new Handler(Looper.getMainLooper());

    private Session activeSession;
    private int sessionCounter;

    SpeechController(Activity activity, SettingsRepository repository, EventSink sink) {
        this.activity = activity;
        this.repository = repository;
        this.sink = sink;
    }

    private static final class Session {
        final int id;
        final ByteArrayOutputStream pcm = new ByteArrayOutputStream();
        final Object pcmLock = new Object();
        final AsrClient.UploadHandle asrHandle = new AsrClient.UploadHandle();
        final Thread reader;
        volatile int sampleRate = 16000;
        volatile boolean stopRequested;
        volatile boolean cancelRequested;
        volatile boolean drained;

        Session(int id, Runnable capture) {
            this.id = id;
            this.reader = new Thread(capture, "dsw-asr-capture-" + id);
            this.reader.setDaemon(true);
        }
    }

    /* ───────────────────────── bridge-facing API ───────────────────────── */

    boolean hasMicPermission() {
        return activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    boolean isSpeechAvailable() {
        try {
            return activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_MICROPHONE);
        } catch (Exception e) {
            return true;
        }
    }

    JSONObject runtimeStatus() {
        JSONObject status = new JSONObject();
        try {
            status.put("micGranted", hasMicPermission());
            status.put("speechAvailable", isSpeechAvailable());
            status.put("sdkInt", Build.VERSION.SDK_INT);
        } catch (JSONException ignored) {
            // Primitive values cannot fail to serialize.
        }
        return status;
    }

    void requestMicPermission() {
        main.post(this::requestMicPermissionOnMain);
    }

    void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode != REQUEST_MIC) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        emitMicPermission(granted);
    }

    void startListening() {
        main.post(this::startSession);
    }

    void stopListening() {
        main.post(this::requestStop);
    }

    void cancelListening() {
        main.post(this::cancelActive);
    }

    void onHostPause() {
        if (activeSession != null) {
            cancelActive();
            emitError("cancelled", "");
        }
    }

    void destroy() {
        main.removeCallbacksAndMessages(null);
        cancelActive();
    }

    /* ───────────────────────── permission ───────────────────────── */

    private void requestMicPermissionOnMain() {
        if (hasMicPermission()) {
            emitMicPermission(true);
            return;
        }
        if (activity.isFinishing()) return;
        try {
            activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQUEST_MIC);
        } catch (Exception e) {
            emitMicPermission(false);
        }
    }

    private void emitMicPermission(boolean granted) {
        JSONObject data = new JSONObject();
        try {
            data.put("granted", granted);
            data.put("speechAvailable", isSpeechAvailable());
        } catch (JSONException ignored) {
            // Primitive values cannot fail to serialize.
        }
        sink.emit("micPermission", data);
    }

    /* ───────────────────────── session lifecycle (main thread) ───────────────────────── */

    private void startSession() {
        if (activeSession != null) return;
        if (!hasMicPermission()) {
            emitError("permission", "需要麦克风权限才能语音输入。");
            return;
        }
        String key = repository.getApiKey();
        if (key == null || key.isEmpty()) {
            emitError("missing_key", "请先在 API 设置中填写 DeepSeek API Key。");
            return;
        }
        final Session[] holder = new Session[1];
        Session session = new Session(++sessionCounter, () -> captureLoop(holder[0]));
        holder[0] = session;
        activeSession = session;
        session.reader.start();
        main.postDelayed(() -> {
            if (activeSession == session && !session.stopRequested && !session.cancelRequested) {
                requestStopFor(session);
            }
        }, MAX_RECORD_MS);
    }

    /**
     * Runs on the capture thread. It is the only thread that creates, reads,
     * stops or releases AudioRecord, which avoids cross-thread stop races.
     */
    private void captureLoop(Session session) {
        boolean anyRecorderOpened = false;
        boolean gotAnyData = false;
        boolean readFailed = false;
        AudioRecord recorder = null;
        try {
            for (int[] config : CONFIGS) {
                if (session.cancelRequested || session.stopRequested) break;
                final int source = config[0];
                final int rate = config[1];
                recorder = createAndStartRecorder(source, rate);
                if (recorder == null) continue;
                anyRecorderOpened = true;
                final int chunkSamples = Math.max(160, rate / 20); // 50 ms
                final short[] buffer = new short[chunkSamples];
                final byte[] bytes = new byte[chunkSamples * 2];
                final long configStartedAt = SystemClock.elapsedRealtime();
                long drainStartedAt = 0L;
                boolean gotConfigData = false;
                boolean leaveConfig = false;

                while (!session.cancelRequested) {
                    final long now = SystemClock.elapsedRealtime();
                    if (session.stopRequested) {
                        if (drainStartedAt == 0L) drainStartedAt = now;
                        if (now - drainStartedAt >= DRAIN_MS) break;
                    } else if (!gotConfigData && now - configStartedAt >= PROBE_MS) {
                        break; // this configuration produced no frames; try the next one
                    }

                    int read;
                    try {
                        read = recorder.read(buffer, 0, buffer.length, AudioRecord.READ_NON_BLOCKING);
                    } catch (Exception e) {
                        read = AudioRecord.ERROR_INVALID_OPERATION;
                    }
                    if (read > 0) {
                        if (!gotConfigData) {
                            gotConfigData = true;
                            gotAnyData = true;
                            session.sampleRate = rate;
                        }
                        appendPcm(session, buffer, read, bytes);
                    } else if (read < 0) {
                        leaveConfig = true;
                        break;
                    } else {
                        try {
                            Thread.sleep(5L);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            break;
                        }
                    }
                }

                // The PCM snapshot is ready; the finalizer can start the upload
                // immediately while this thread finishes the (sometimes slow)
                // native stop()/release() calls in the background.
                if (drainStartedAt != 0L) session.drained = true;
                stopAndRelease(recorder);
                recorder = null;

                if (session.cancelRequested) break;
                if (session.stopRequested) break; // finalizer will join and read the collected PCM
                if (gotConfigData) {
                    // Frames were arriving, then read() failed before the user
                    // released. Do not splice a different sample rate into the
                    // same WAV; end this session with a concrete error instead.
                    readFailed = true;
                    break;
                }
                // No frames from this config: loop continues with the next.
            }
        } catch (Exception e) {
            Log.w("DeepSeekVoice", "captureLoop ended unexpectedly", e);
            readFailed = !gotAnyData ? false : true;
        } finally {
            if (recorder != null) stopAndRelease(recorder);
            final boolean hasData;
            synchronized (session.pcmLock) {
                hasData = session.pcm.size() > 0;
            }
            if (session.cancelRequested) {
                // Cancelled sessions never emit an event.
            } else if (session.stopRequested) {
                // requestStopFor already started the finalizer, which will
                // report success/empty/error after joining this thread.
            } else if (readFailed) {
                final String code = "audio";
                final String message = "录音失败，请重新尝试或使用文字输入。";
                main.post(() -> completeError(session, code, message));
            } else if (!hasData) {
                final String code = anyRecorderOpened ? "no_audio" : "audio";
                final String message = anyRecorderOpened
                        ? "没有录到声音，请检查麦克风是否被其他应用占用，或改用文字输入。"
                        : "无法启动麦克风，请检查是否被其他应用占用，或改用文字输入。";
                main.post(() -> completeError(session, code, message));
            }
        }
    }

    private AudioRecord createAndStartRecorder(int source, int sampleRate) {
        AudioRecord recorder = null;
        try {
            int minBuffer = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (minBuffer <= 0) return null;
            int bufferSize = Math.max(minBuffer * 2, (sampleRate * 2) / 5); // at least ~200 ms
            recorder = new AudioRecord(source, sampleRate, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, bufferSize);
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                releaseQuietly(recorder);
                return null;
            }
            recorder.startRecording();
            if (recorder.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                releaseQuietly(recorder);
                return null;
            }
            Log.d("DeepSeekVoice", "capture config source=" + source + " rate=" + sampleRate);
            return recorder;
        } catch (Exception e) {
            releaseQuietly(recorder);
            return null;
        }
    }

    private void appendPcm(Session session, short[] buffer, int read, byte[] bytes) {
        for (int i = 0; i < read; i++) {
            short value = buffer[i];
            bytes[i * 2] = (byte) (value & 0xff);
            bytes[i * 2 + 1] = (byte) ((value >> 8) & 0xff);
        }
        synchronized (session.pcmLock) {
            int remaining = MAX_PCM_BYTES - session.pcm.size();
            if (remaining > 0) session.pcm.write(bytes, 0, Math.min(read * 2, remaining));
        }
    }

    private void requestStop() {
        Session session = activeSession;
        if (session == null || session.stopRequested) return;
        requestStopFor(session);
    }

    private void requestStopFor(Session session) {
        if (activeSession != session || session.stopRequested) return;
        session.stopRequested = true;
        // Do NOT stop AudioRecord from here. The capture thread notices this
        // flag, drains its hardware buffer for DRAIN_MS, then stops/releases
        // the recorder itself before the finalizer snapshots the PCM.
        startFinalizer(session);
    }

    private void startFinalizer(final Session session) {
        Thread finisher = new Thread(() -> {
            awaitDrain(session, DRAIN_WAIT_MS);
            if (session.cancelRequested) return;
            byte[] pcm;
            synchronized (session.pcmLock) {
                pcm = session.pcm.toByteArray();
            }
            final int sampleRate = session.sampleRate;
            Log.d("DeepSeekVoice", "ASR session " + session.id + " collected " + pcm.length + " PCM bytes at " + sampleRate + " Hz");
            if (pcm.length == 0) {
                main.post(() -> completeError(session, "no_audio", "没有录到声音，请检查麦克风是否被其他应用占用，或改用文字输入。"));
                return;
            }
            final int minBytes = Math.max(800, sampleRate / 10); // 50 ms
            if (pcm.length < minBytes) {
                main.post(() -> completeError(session, "too_short", "录音太短，请按住多说一会儿再松开。"));
                return;
            }
            String key = repository.getApiKey();
            if (key == null || key.isEmpty()) {
                main.post(() -> completeError(session, "missing_key", "请先在 API 设置中填写 DeepSeek API Key。"));
                return;
            }
            String endpoint = repository.getAsrEndpoint();
            byte[] wav = AsrClient.buildWav(pcm, sampleRate);
            AsrClient.Result result = AsrClient.transcribe(endpoint, key, wav, session.asrHandle);
            if (session.cancelRequested || "cancelled".equals(result.code)) return;
            if (result.ok) {
                main.post(() -> completeSuccess(session, result.text, result.durationMs));
            } else {
                main.post(() -> completeError(session, result.code, result.message));
            }
        }, "dsw-asr-finalize-" + session.id);
        finisher.setDaemon(true);
        finisher.start();
    }

    private void cancelActive() {
        final Session session = activeSession;
        if (session == null) return;
        session.cancelRequested = true;
        activeSession = null;
        session.asrHandle.cancel();
        // The capture thread sees the flag within a few milliseconds (it uses
        // non-blocking reads) and releases its recorder in its own finally block.
    }

    /**
     * Wait only for the PCM drain to finish, not for the native
     * stop()/release() that may take hundreds of milliseconds on some ROMs.
     * The capture thread remains the sole owner of AudioRecord and completes
     * its cleanup independently in the background.
     */
    private static void awaitDrain(Session session, long timeoutMs) {
        final long deadline = SystemClock.elapsedRealtime() + timeoutMs;
        while (!session.drained && session.reader.isAlive() && SystemClock.elapsedRealtime() < deadline) {
            try {
                session.reader.join(15L);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
    }

    private static void stopAndRelease(AudioRecord recorder) {
        if (recorder == null) return;
        try {
            recorder.stop();
        } catch (Exception ignored) {
            // Already stopped or failed.
        }
        releaseQuietly(recorder);
    }

    private static void releaseQuietly(AudioRecord recorder) {
        if (recorder == null) return;
        try {
            recorder.release();
        } catch (Exception ignored) {
            // Already released or never initialised.
        }
    }

    /* ───────────────────────── events (main thread) ───────────────────────── */

    private void completeSuccess(Session session, String text, long durationMs) {
        if (activeSession != session || session.cancelRequested) return;
        activeSession = null;
        JSONObject data = new JSONObject();
        try {
            data.put("text", text);
            data.put("durationMs", durationMs);
        } catch (JSONException ignored) {
            // Primitive values cannot fail to serialize.
        }
        sink.emit("speechFinal", data);
    }

    private void completeError(Session session, String code, String message) {
        if (activeSession != session || session.cancelRequested) return;
        activeSession = null;
        emitError(code, message);
    }

    private void emitError(String code, String message) {
        JSONObject data = new JSONObject();
        try {
            data.put("code", code == null ? "error" : code);
            data.put("message", message == null ? "" : message);
        } catch (JSONException ignored) {
            // Plain strings cannot fail to serialize.
        }
        sink.emit("speechError", data);
    }
}
