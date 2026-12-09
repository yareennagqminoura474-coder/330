package io.github.yareennagqminoura474.ephone;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.URLUtil;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import org.json.JSONObject;
import java.util.Collections;

public final class MainActivity extends Activity {
    static final String HOST = "yareennagqminoura474-coder.github.io";
    static final Uri ORIGIN = Uri.parse("https://" + HOST);
    private static final String HOME_URL = ORIGIN + "/330/";
    private static final int SELECT_FILE = 21;
    static final int SAVE_FILE = 22;

    private WebView page;
    private ValueCallback<Uri[]> fileInput;
    private DownloadPort downloads;
    private FrameLayout body;
    private LinearLayout connectionError;
    private ProgressBar progress;
    private boolean handlingBack;

    @Override public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        body = new FrameLayout(this);
        body.setBackgroundColor(Color.WHITE);
        if (Build.VERSION.SDK_INT >= 30) {
            body.setOnApplyWindowInsetsListener((view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets keyboard = windowInsets.getInsets(WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, keyboard.bottom));
                return windowInsets;
            });
        }
        setContentView(body);

        connectionError = new LinearLayout(this);
        connectionError.setOrientation(LinearLayout.VERTICAL);
        connectionError.setGravity(Gravity.CENTER);
        connectionError.setPadding(dp(24), dp(24), dp(24), dp(24));
        connectionError.setBackgroundColor(Color.WHITE);
        TextView errorText = new TextView(this);
        errorText.setText("暂时连不上 Ephone");
        errorText.setTextSize(18);
        Button retry = new Button(this);
        retry.setText("重新连接");
        retry.setOnClickListener(view -> loadCloudPage());
        connectionError.addView(errorText);
        connectionError.addView(retry);
        connectionError.setVisibility(View.GONE);
        body.addView(connectionError, new FrameLayout.LayoutParams(-1, -1));
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setVisibility(View.GONE);
        body.addView(progress, new FrameLayout.LayoutParams(-1, dp(2), Gravity.TOP));
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        createWebView();
        loadCloudPage();
    }

    private void createWebView() {
        page = new WebView(this);
        downloads = new DownloadPort(this);
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings settings = page.getSettings();
        settings.setUserAgentString(settings.getUserAgentString() + " EphoneAndroid/1.0.1");
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(page, false);
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!request.isForMainFrame()) return !isWeb(url) && !"blob".equals(url.getScheme());
                if (isAppUrl(url)) return false;
                if (isWeb(url) && request.hasGesture()) openExternally(url);
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (!isAppUrl(Uri.parse(url))) {
                    view.stopLoading();
                    connectionError.setVisibility(View.VISIBLE);
                }
                downloads.disconnect();
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (connectionError.getVisibility() != View.VISIBLE && isAppUrl(Uri.parse(url))) downloads.attach(view);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) connectionError.setVisibility(View.VISIBLE);
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) connectionError.setVisibility(View.VISIBLE);
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                downloads.dispose();
                fileInput = null;
                handlingBack = false;
                body.removeView(view);
                view.destroy();
                createWebView();
                connectionError.setVisibility(View.VISIBLE);
                return true;
            }
        });
        page.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int value) {
                progress.setProgress(value);
                progress.setVisibility(value < 100 ? View.VISIBLE : View.GONE);
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileInput != null) fileInput.onReceiveValue(null);
                fileInput = callback;
                if (!isAppUrl(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) {
                    fileInput.onReceiveValue(null);
                    fileInput = null;
                    return true;
                }
                try {
                    Intent picker = params.createIntent();
                    for (String type : String.join(",", params.getAcceptTypes()).split(",")) {
                        if ("application/zip".equalsIgnoreCase(type.trim()) || ".zip".equalsIgnoreCase(type.trim())) {
                            // Some Android file providers label backup ZIPs as generic binary files.
                            picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            break;
                        }
                    }
                    picker.addCategory(Intent.CATEGORY_OPENABLE);
                    startActivityForResult(picker, SELECT_FILE);
                } catch (ActivityNotFoundException error) {
                    fileInput.onReceiveValue(null);
                    fileInput = null;
                    toast("找不到可用的文件选择器");
                }
                return true;
            }
        });
        page.setDownloadListener((url, userAgent, disposition, mime, size) -> {
            if (!isAppUrl(Uri.parse(page.getUrl() == null ? "" : page.getUrl()))) return;
            String name = URLUtil.guessFileName(url, disposition, mime);
            if (url.startsWith("blob:" + ORIGIN + "/")) {
                page.evaluateJavascript("window.EPhoneAndroidDownloads?.saveBlob(" + JSONObject.quote(url)
                    + "," + JSONObject.quote(name) + ")", null);
            } else if ("https".equals(Uri.parse(url).getScheme())) {
                try {
                    DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                    request.setTitle(name);
                    request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
                    getSystemService(DownloadManager.class).enqueue(request);
                    toast("已开始下载，可在系统下载记录中查看");
                } catch (RuntimeException error) { toast("无法下载此文件"); }
            }
        });
        body.addView(page, 0, new FrameLayout.LayoutParams(-1, -1));
    }

    private void loadCloudPage() {
        connectionError.setVisibility(View.GONE);
        page.loadUrl(HOME_URL, Collections.singletonMap("Cache-Control", "no-cache"));
    }
    private void openExternally(Uri url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (ActivityNotFoundException error) { toast("找不到可打开该链接的浏览器"); }
    }
    static boolean isAppUrl(Uri url) {
        String path = url.getEncodedPath();
        return "https".equals(url.getScheme()) && HOST.equals(url.getHost()) && url.getUserInfo() == null
            && (url.getPort() == -1 || url.getPort() == 443) && path != null && path.startsWith("/330/")
            && !path.contains("%") && !path.contains("..");
    }
    private static boolean isWeb(Uri url) {
        return "https".equals(url.getScheme()) || "http".equals(url.getScheme());
    }
    void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == SELECT_FILE && fileInput != null) {
            ValueCallback<Uri[]> callback = fileInput;
            fileInput = null;
            Uri[] selected = WebChromeClient.FileChooserParams.parseResult(result, data);
            if (selected != null) for (Uri uri : selected) {
                if (!"content".equals(uri.getScheme())) { selected = null; break; }
            }
            callback.onReceiveValue(selected);
        }
        if (request == SAVE_FILE) downloads.onSelection(result == RESULT_OK && data != null ? data.getData() : null);
    }
    @Override public void onBackPressed() {
        handleBack();
    }
    private void handleBack() {
        if (handlingBack) return;
        WebView current = page;
        String url = current.getUrl();
        if (connectionError.getVisibility() == View.VISIBLE || url == null || !isAppUrl(Uri.parse(url))) {
            moveTaskToBack(true);
            return;
        }
        handlingBack = true;
        current.evaluateJavascript(
            "(function () {"
                + "if (window.EPhoneAndroidNavigation) return window.EPhoneAndroidNavigation.goBack();"
                + "if (document.querySelector('#home-screen.active')) return false;"
                + "if (window.showScreen) window.showScreen('home-screen');"
                + "return true;"
                + "})()", result -> {
                handlingBack = false;
                if (current == page && !isDestroyed() && "false".equals(result)) moveTaskToBack(true);
            });
    }
    @Override protected void onDestroy() {
        if (fileInput != null) fileInput.onReceiveValue(null);
        if (downloads != null) downloads.dispose();
        if (page != null) { body.removeView(page); page.destroy(); }
        super.onDestroy();
    }
}
