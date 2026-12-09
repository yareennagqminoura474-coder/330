package io.github.yareennagqminoura474.ephone;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class DownloadPort {
    private final MainActivity activity;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Session active;
    private Session picking;

    private static final class Session {
        final WebMessagePort port;
        boolean writing;
        OutputStream output;
        Session(WebMessagePort port) { this.port = port; }
    }

    DownloadPort(MainActivity activity) { this.activity = activity; }

    void attach(WebView view) {
        if (active != null) return;
        WebMessagePort[] channel = view.createWebMessageChannel();
        Session session = new Session(channel[0]);
        active = session;
        session.port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                String url = view.getUrl();
                if (session != active || url == null || !MainActivity.isAppUrl(Uri.parse(url))) return;
                handle(session, message.getData());
            }
        });
        view.postWebMessage(new WebMessage("ephone.android.download", new WebMessagePort[]{channel[1]}), MainActivity.ORIGIN);
    }

    private void handle(Session session, String data) {
        try {
            JSONObject message = new JSONObject(data);
            switch (message.getString("type")) {
                case "open":
                    if (picking != null || session.writing) {
                        reply(session, "已有文件正在保存");
                        break;
                    }
                    String name = message.optString("name", "EPhone-backup").replaceAll("[/\\\\\\p{Cntrl}]", "_");
                    name = name.substring(0, Math.min(name.length(), 180));
                    Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name);
                    picking = session;
                    try {
                        activity.startActivityForResult(picker, MainActivity.SAVE_FILE);
                    } catch (ActivityNotFoundException error) {
                        picking = null;
                        reply(session, "找不到可用的文件保存位置");
                    }
                    break;
                case "chunk":
                    String content = message.getString("content");
                    if (!session.writing || content.length() > 65536) {
                        reply(session, "文件传输状态有误");
                        break;
                    }
                    write(session, content);
                    break;
                case "close":
                case "abort":
                    session.writing = false;
                    io.execute(() -> {
                        String error = closeOutput(session);
                        activity.runOnUiThread(() -> reply(session, error));
                    });
                    break;
                default:
                    reply(session, "无法识别的文件操作");
            }
        } catch (JSONException error) { reply(session, "文件传输格式有误"); }
    }

    private void write(Session session, String chunk) {
        io.execute(() -> {
            String failure = null;
            try {
                if (session.output == null) throw new IOException("File is closed");
                session.output.write(Base64.decode(chunk, Base64.NO_WRAP));
            } catch (IOException | IllegalArgumentException error) { failure = "文件写入失败"; }
            String message = failure;
            activity.runOnUiThread(() -> reply(session, message));
        });
    }

    void onSelection(Uri uri) {
        Session session = picking;
        picking = null;
        if (session == null || session != active) return;
        if (uri == null || !"content".equals(uri.getScheme())) { reply(session, "已取消保存"); return; }
        session.writing = true;
        io.execute(() -> {
            boolean opened = false;
            try {
                session.output = activity.getContentResolver().openOutputStream(uri, "w");
                opened = session.output != null;
            } catch (IOException | SecurityException ignored) { }
            boolean ready = opened;
            activity.runOnUiThread(() -> {
                if (!ready) session.writing = false;
                reply(session, ready ? null : "无法打开所选文件");
            });
        });
    }

    private void reply(Session session, String error) {
        if (session != active) return;
        session.port.postMessage(new WebMessage(error == null ? "ok" : error));
    }
    private String closeOutput(Session session) {
        if (session.output == null) return null;
        try { session.output.close(); return null; }
        catch (IOException error) { return "文件保存未完成"; }
        finally { session.output = null; }
    }
    void disconnect() {
        Session session = active;
        active = null;
        if (session == null) return;
        session.writing = false;
        session.port.close();
        io.execute(() -> closeOutput(session));
    }
    void dispose() { disconnect(); io.shutdown(); }
}
