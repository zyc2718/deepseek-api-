package com.deepseekvoice.lite;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

/**
 * Single-activity host. The entire UI is local, offline HTML/CSS/JS bundled in
 * assets; native code owns speech recognition, the encrypted API key and HTTP.
 */
public final class MainActivity extends Activity implements WebBridge.Host {
    private static final String TAG = "DeepSeekVoice";
    private static final String START_URL = "file:///android_asset/index.html";

    private FrameLayout root;
    private WebView webView;
    private WebBridge bridge;
    private ApiClient apiClient;
    private SpeechController speechController;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile boolean pageReady;
    private boolean backPending;
    private int backToken;
    private long lastHapticAt;
    private final Object hapticLock = new Object();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWindow();

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setLongClickable(false);
        // Suppress the WebView's own touch/long-press haptics. Talk-button
        // feedback is emitted explicitly once on press and once on release.
        webView.setHapticFeedbackEnabled(false);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);
        applyInsets();
        applyDarkSystemBars();

        SettingsRepository repository = new SettingsRepository(getApplicationContext());
        bridge = new WebBridge(this, webView, repository, this);
        apiClient = new ApiClient(repository, bridge::emit);
        speechController = new SpeechController(this, repository, bridge::emit);
        bridge.attach(apiClient, speechController);

        configureWebView();
    }

    private void configureWindow() {
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            window.setNavigationBarContrastEnforced(false);
        } else {
            window.setStatusBarColor(Color.BLACK);
            window.setNavigationBarColor(Color.BLACK);
        }
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
    }

    /** Dark UI needs light status/navigation icons. Must run after setContentView(). */
    private void applyDarkSystemBars() {
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                // A zero mask clears the light flags, giving white icons on black bars.
                controller.setSystemBarsAppearance(0, lightBars);
            }
        } else {
            window.getDecorView().setSystemUiVisibility(0);
        }
    }

    private void applyInsets() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsets.Type.systemBars());
            Insets ime = windowInsets.getInsets(WindowInsets.Type.ime());
            Insets cutout = windowInsets.getInsets(WindowInsets.Type.displayCutout());
            int top = Math.max(bars.top, cutout.top);
            int bottom = Math.max(Math.max(bars.bottom, cutout.bottom), ime.bottom);
            view.setPadding(0, top, 0, bottom);
            return WindowInsets.CONSUMED;
        });
        root.requestApplyInsets();
    }

    private boolean isDebuggable() {
        return (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    @SuppressWarnings("deprecation")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSaveFormData(false);
        if (isDebuggable()) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigation(request.getUrl() == null ? null : request.getUrl().toString());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageReady = true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                if (isDebuggable()) {
                    Log.d(TAG, consoleMessage.message() + " @" + consoleMessage.lineNumber());
                }
                return true;
            }
        });

        webView.addJavascriptInterface(bridge, "AndroidBridge");
        webView.loadUrl(START_URL);
    }

    private boolean handleNavigation(String url) {
        if (url == null) return false;
        if (url.startsWith("file:///android_asset/")) return false;
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        if (scheme != null) scheme = scheme.toLowerCase(java.util.Locale.ROOT);
        if (("https".equals(scheme) || "http".equals(scheme)) && uri.getHost() != null) {
            hostOpenExternal(url);
        }
        return true;
    }

    private void hostOpenExternal(final String url) {
        runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                startActivity(intent);
            } catch (Exception e) {
                Toast.makeText(this, "无法打开链接", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    public void openExternal(String url) {
        hostOpenExternal(url);
    }

    @Override
    public void openAppSettings() {
        runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", getPackageName(), null));
                startActivity(intent);
            } catch (Exception e) {
                Toast.makeText(this, "无法打开应用设置", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    public void openSpeechSettings() {
        runOnUiThread(() -> {
            try {
                startActivity(new Intent(Settings.ACTION_VOICE_INPUT_SETTINGS));
            } catch (Exception first) {
                try {
                    startActivity(new Intent(Settings.ACTION_SETTINGS));
                } catch (Exception second) {
                    Toast.makeText(this, "无法打开系统设置", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    @Override
    public void copyToClipboard(final String text) {
        runOnUiThread(() -> {
            try {
                String value = text;
                if (value.length() > 500_000) value = value.substring(0, 500_000);
                ClipboardManager manager = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                manager.setPrimaryClip(ClipData.newPlainText("DeepSeek 语音版", value));
            } catch (Exception ignored) {
                // Clipboard access can fail if the system service is busy.
            }
        });
    }

    @Override
    public void shareText(final String text) {
        runOnUiThread(() -> {
            try {
                String value = text;
                if (value.length() > 100_000) value = value.substring(0, 100_000);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_SUBJECT, "DeepSeek 语音版回复");
                send.putExtra(Intent.EXTRA_TEXT, value);
                startActivity(Intent.createChooser(send, "分享回复"));
            } catch (Exception e) {
                Toast.makeText(this, "无法调起分享", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    public void haptic(final String kind) {
        runOnUiThread(() -> {
            // JS calls this exactly twice per talk gesture: once on press,
            // once on release. A single explicit one-shot with a short
            // duplicate guard avoids stacked WebView/system haptic pulses.
            final long now = SystemClock.uptimeMillis();
            synchronized (hapticLock) {
                if (now - lastHapticAt < 80L) return;
                lastHapticAt = now;
            }
            try {
                Vibrator vibrator;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    VibratorManager manager = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                    vibrator = manager == null ? null : manager.getDefaultVibrator();
                } else {
                    vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                }
                if (vibrator == null || !vibrator.hasVibrator()) return;
                vibrator.vibrate(VibrationEffect.createOneShot(14L, VibrationEffect.DEFAULT_AMPLITUDE));
            } catch (Exception ignored) {
                // Haptics are optional.
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pageReady && bridge != null) {
            bridge.emit("hostResume", new JSONObject());
        }
    }

    @Override
    protected void onPause() {
        if (speechController != null) speechController.onHostPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (apiClient != null) apiClient.cancelAll();
        if (speechController != null) speechController.destroy();
        if (bridge != null) bridge.destroy();
        if (webView != null) {
            try {
                webView.removeJavascriptInterface("AndroidBridge");
                webView.stopLoading();
                webView.destroy();
            } catch (Exception ignored) {
                // WebView may already be gone.
            }
        }
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (speechController != null) {
            speechController.onRequestPermissionsResult(requestCode, permissions, grantResults);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        if (backPending) return;
        backPending = true;
        final int token = ++backToken;
        webView.evaluateJavascript(
                "(function(){try{return !!(window.__handleBack&&window.__handleBack());}catch(e){return false;}})()",
                value -> {
                    if (token != backToken) return;
                    backPending = false;
                    if (!"true".equals(value)) finish();
                }
        );
        mainHandler.postDelayed(() -> {
            if (token == backToken && backPending) {
                backPending = false;
                finish();
            }
        }, 900L);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (root != null) root.requestApplyInsets();
        applyDarkSystemBars();
    }
}
