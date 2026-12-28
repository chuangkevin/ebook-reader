package org.sisihome.readflix;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Set;

/** 全螢幕開 Readflix 網站。這裡只有系統功能（更新、選檔、下載），畫面都在 frontend/，改畫面不用重裝。 */
public class MainActivity extends Activity {
    private static final int PICK = 1, ASK_STORAGE = 2;
    private static final String INSTALLED = "org.sisihome.readflix.INSTALLED";

    private Uri base = Uri.parse("https://readflix.sisihome.org/");
    private FrameLayout root;
    private WebView web;
    private View failed;
    private JavaScriptReplyProxy page;
    private ValueCallback<Uri[]> picking;
    private String waitingDownload;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        // 測試版可以改開電腦上的網站
        if (BuildConfig.DEBUG && getIntent().getStringExtra("base") != null) base = Uri.parse(getIntent().getStringExtra("base"));
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        root = new FrameLayout(this);
        setContentView(root);
        edges(getPreferences(MODE_PRIVATE).getInt("edge", getColor(R.color.page)));
        makeWeb();
        web.loadUrl(base.toString());
    }

    @Override protected void onStart() { super.onStart(); checkUpdate(); }

    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }

    @Override public void onBackPressed() {
        if (failed == null && web.canGoBack()) web.goBack(); else moveTaskToBack(true);
    }

    // ---- 網頁 ----
    @SuppressLint("SetJavaScriptEnabled")
    private void makeWeb() {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        String origin = base.getScheme() + "://" + base.getEncodedAuthority();
        // 書的內容放在 iframe 裡，只收最外層網頁的訊息
        WebViewCompat.addWebMessageListener(web, "readflixApp", Set.of(origin), (v, m, from, main, reply) -> {
            if (!main || m.getData() == null) return;
            page = reply;
            try { fromPage(new JSONObject(m.getData())); } catch (JSONException e) { Log.w("readflix", e); }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (!r.isForMainFrame() || String.valueOf(base.getHost()).equals(r.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (RuntimeException e) { Log.w("readflix", e); }
                return true;
            }
            @Override public void onPageStarted(WebView v, String u, android.graphics.Bitmap i) { page = null; }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) showFailed(); }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                String at = v.getUrl();
                root.removeView(v); v.destroy(); page = null; makeWeb();
                web.loadUrl(at == null ? base.toString() : at);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (picking != null) picking.onReceiveValue(null);
                picking = cb;
                // 不照網頁的副檔名篩選：很多檔案管理程式不認得 .epub，會讓書變成灰色不能選；網頁收到後會自己檢查
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(i, PICK); } catch (RuntimeException e) { picking = null; return false; }
                return true;
            }
        });
        web.setDownloadListener((u, agent, disposition, mime, length) -> download(u, disposition, mime));
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
    }

    private void showFailed() {
        if (failed != null) return;
        int c = getPreferences(MODE_PRIVATE).getInt("edge", getColor(R.color.page));
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL); l.setGravity(Gravity.CENTER); l.setBackgroundColor(c);
        TextView t = new TextView(this); t.setText("連不上 Readflix，請確認網路"); t.setTextSize(18); t.setTextColor(Color.luminance(c) > 0.25 ? 0xFF252C28 : 0xFFF0EEE7); t.setPadding(0, 0, 0, 48);
        Button again = new Button(this); again.setText("重新載入"); again.setTextSize(16);
        again.setOnClickListener(v -> { root.removeView(failed); failed = null; web.reload(); checkUpdate(); });
        l.addView(t, new LinearLayout.LayoutParams(-2, -2)); l.addView(again, new LinearLayout.LayoutParams(-2, -2));
        failed = l; root.addView(l, new FrameLayout.LayoutParams(-1, -1));
    }

    private void fromPage(JSONObject m) throws JSONException {
        switch (m.getString("op")) {
            case "hello": tell(); break;
            case "update": fetchUpdate(); break;
            case "edge":
                int c = Color.parseColor(m.getString("color"));
                edges(c);
                getPreferences(MODE_PRIVATE).edit().putInt("edge", c).apply();
                break;
            default: break;
        }
    }

    private void edges(int c) {
        getWindow().setStatusBarColor(c); getWindow().setNavigationBarColor(c); root.setBackgroundColor(c);
        getWindow().getDecorView().setSystemUiVisibility(Color.luminance(c) > 0.25 ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK || picking == null) return;
        Uri[] got = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                got = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < got.length; i++) got[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) got = new Uri[] { data.getData() };
        }
        picking.onReceiveValue(got);
        picking = null;
    }

    private void download(String u, String disposition, String mime) {
        if (!URLUtil.isNetworkUrl(u)) return;
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            waitingDownload = u;
            requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, ASK_STORAGE);
            return;
        }
        try {
            String name = URLUtil.guessFileName(u, disposition, mime);
            getSystemService(DownloadManager.class).enqueue(new DownloadManager.Request(Uri.parse(u)).setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name));
            Toast.makeText(this, "正在存到「下載」資料夾", Toast.LENGTH_SHORT).show();
        } catch (RuntimeException e) {
            Log.w("readflix", e);
            Toast.makeText(this, "下載失敗", Toast.LENGTH_LONG).show();
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code != ASK_STORAGE || waitingDownload == null) return;
        // 有了權限就讓網頁重新要一次，才拿得到檔名
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) web.loadUrl(waitingDownload);
        waitingDownload = null;
    }

    // ---- App 內更新 ----
    // 網站的 /android/latest.json（release.sh 產生）比自己新，就請網頁顯示「有新版」；按了才下載，核對後交給系統安裝
    private enum Up { NONE, READY, LOADING, INSTALLING }
    private Up up = Up.NONE;
    private int upPercent;
    private long upSize;
    private String upVersion = "", upFile, upSha, upNote;

    private void tell() {
        if (page == null) return;
        try {
            page.postMessage(new JSONObject().put("op", "update").put("state", up.name().toLowerCase(java.util.Locale.US))
                .put("version", upVersion).put("percent", upPercent).put("note", upNote == null ? "" : upNote).toString());
        } catch (JSONException e) { Log.w("readflix", e); }
    }

    private HttpURLConnection open(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(base.buildUpon().path("/android/" + path).build().toString()).openConnection();
        c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setUseCaches(false);
        if (c.getResponseCode() != 200) { c.disconnect(); throw new IOException("HTTP " + c.getResponseCode()); }
        return c;
    }

    private void checkUpdate() {
        if (up == Up.LOADING || up == Up.INSTALLING) return;
        new Thread(() -> {
            try {
                HttpURLConnection c = open("latest.json");
                ByteArrayOutputStream text = new ByteArrayOutputStream();
                try (InputStream in = c.getInputStream()) { byte[] buf = new byte[4096]; int n; while ((n = in.read(buf)) > 0) text.write(buf, 0, n); }
                finally { c.disconnect(); }
                JSONObject j = new JSONObject(text.toString("UTF-8"));
                String file = j.getString("file"), sha = j.getString("sha256"), version = j.getString("version");
                int build = j.getInt("build"); long size = j.getLong("size");
                if (!file.matches("[0-9A-Za-z._-]+\\.apk")) return;
                runOnUiThread(() -> {
                    if (up == Up.LOADING || up == Up.INSTALLING) return;
                    if (up != Up.READY || !sha.equals(upSha)) upNote = null;
                    upVersion = version; upFile = file; upSha = sha; upSize = size;
                    up = build > BuildConfig.VERSION_CODE ? Up.READY : Up.NONE;
                    tell();
                });
            } catch (IOException | JSONException e) { Log.i("readflix", "check update: " + e); }
        }).start();
    }

    private void fetchUpdate() {
        if (up != Up.READY) return;
        up = Up.LOADING; upPercent = 0; upNote = null; tell();
        final String file = upFile, sha = upSha; final long size = upSize;
        new Thread(() -> {
            PackageInstaller installer = getPackageManager().getPackageInstaller();
            PackageInstaller.Session session = null;
            String why = "下載失敗，請確認網路後再按一次";
            try {
                PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                p.setAppPackageName(getPackageName());
                if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                HttpURLConnection c = open(file);
                session = installer.openSession(installer.createSession(p));
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                try (InputStream in = c.getInputStream(); OutputStream out = session.openWrite("readflix.apk", 0, -1)) {
                    byte[] buf = new byte[65536]; int n, shown = 0; long got = 0;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n); md.update(buf, 0, n); got += n;
                        final int percent = size > 0 ? (int) Math.min(100, got * 100 / size) : 0;
                        if (percent != shown) { shown = percent; runOnUiThread(() -> { upPercent = percent; tell(); }); }
                    }
                    session.fsync(out);
                } finally { c.disconnect(); }
                StringBuilder hex = new StringBuilder();
                for (byte b : md.digest()) hex.append(String.format("%02x", b));
                if (!hex.toString().equalsIgnoreCase(sha)) { why = "下載的檔案和網站上的不一樣，沒有安裝；請再按一次"; throw new IOException("sha256"); }
                runOnUiThread(() -> { up = Up.INSTALLING; tell(); });
                Intent back = new Intent(this, MainActivity.class).setAction(INSTALLED);
                session.commit(PendingIntent.getActivity(this, 3, back, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)).getIntentSender());
                session.close();
            } catch (Exception e) {
                Log.w("readflix", "update: " + e);
                if (session != null) session.abandon();
                final String note = why;
                runOnUiThread(() -> { up = Up.READY; upNote = note; tell(); });
            }
        }).start();
    }

    // 系統回報安裝結果。裝成功時 App 會被系統關掉，收不到；會到這裡的是「要使用者按安裝」或失敗
    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (!INSTALLED.equals(i.getAction())) return;
        int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (st == PackageInstaller.STATUS_SUCCESS) return;
        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
            try { startActivity(ask); return; } catch (RuntimeException e) { Log.w("readflix", e); }
        }
        Log.w("readflix", "install: " + st + " " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        up = Up.READY;
        upNote = st == PackageInstaller.STATUS_FAILURE_ABORTED ? null
            : st == PackageInstaller.STATUS_FAILURE_STORAGE ? "手機空間不夠，沒有裝成功"
            : "沒有裝成功，請再按一次";
        tell();
    }
}
