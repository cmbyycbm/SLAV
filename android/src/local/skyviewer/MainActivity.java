package local.skyviewer;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import java.io.*;

/** Full-screen WebView showing the same web UI as the PC version; Store answers its requests from the APK and installed packs. */
public class MainActivity extends Activity {
  static final String HOST = "skyviewer.local", HOME = "https://" + HOST + "/index.html";
  WebView web; Store store; ValueCallback<Uri[]> chooser;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b); getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    if (Build.VERSION.SDK_INT >= 28) getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
    store = new Store(this); web = new WebView(this); web.setBackgroundColor(0xFF0F1013); setContentView(web); fullscreen();
    WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setTextZoom(100);
    web.addJavascriptInterface(new Bridge(), "SkyBridge");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        // only this app's own address is ever answered; the page itself has no internet access
        String scheme = r.getUrl().getScheme(); if ("data".equals(scheme) || "blob".equals(scheme)) return null;
        return HOST.equals(r.getUrl().getHost()) ? store.serve(r.getUrl(), r.getRequestHeaders()) : Store.text(403, "Forbidden", "");
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !HOST.equals(r.getUrl().getHost()); }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) { if (chooser != null) chooser.onReceiveValue(null); chooser = cb; pick(1); return true; }
    });
    web.loadUrl(HOME);
  }
  void pick(int code) {
    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT); i.addCategory(Intent.CATEGORY_OPENABLE); i.setType("*/*");
    try { startActivityForResult(i, code); } catch (ActivityNotFoundException e) { onActivityResult(code, RESULT_CANCELED, null); }
  }
  @Override protected void onActivityResult(int code, int res, Intent d) {
    Uri u = res == RESULT_OK && d != null ? d.getData() : null;
    if (code == 1 && chooser != null) { chooser.onReceiveValue(u == null ? null : new Uri[] { u }); chooser = null; }
    if (code == 2) { if (u == null) store.status("cancel", "No file chosen"); else store.install(null, name(u), u); }
  }
  String name(Uri u) {
    try (android.database.Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) { if (c != null && c.moveToFirst()) return c.getString(0); } catch (Exception e) { }
    return "Pack";
  }

  /** Calls from the page (see web/js/android.js). */
  class Bridge {
    @JavascriptInterface public boolean save(String name, String body) { return store.save(name, body); }
    @JavascriptInterface public void del(String name) { store.del(name); }
    @JavascriptInterface public void packDel(String name) { store.packDel(name); }
    @JavascriptInterface public void install(String url, String name) { store.install(url, name, null); }
    @JavascriptInterface public void pickPack() { store.status("working", "Choose a file"); runOnUiThread(() -> pick(2)); }
    @JavascriptInterface public boolean saveImage(String dataUrl) {
      try {
        byte[] b = Base64.decode(dataUrl.substring(dataUrl.indexOf(',') + 1), Base64.DEFAULT); String n = "skyviewer_" + System.currentTimeMillis() + ".png";
        if (Build.VERSION.SDK_INT >= 29) {
          ContentValues v = new ContentValues(); v.put(MediaStore.Images.Media.DISPLAY_NAME, n); v.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); v.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/SkyViewer");
          Uri u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v); try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(b); }
        } else { File f = new File(getExternalFilesDir(Environment.DIRECTORY_PICTURES), n); try (OutputStream o = new FileOutputStream(f)) { o.write(b); } }
        return true;
      } catch (Exception e) { return false; }
    }
  }

  @SuppressWarnings("deprecation") void fullscreen() {
    if (Build.VERSION.SDK_INT >= 30) { WindowInsetsController c = web.getWindowInsetsController(); if (c != null) { c.hide(WindowInsets.Type.systemBars()); c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); } }
    else web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
  }
  @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) fullscreen(); }
  @Override protected void onPause() { web.evaluateJavascript("window.app&&app.autosave&&app.autosave()", null); web.onPause(); super.onPause(); }
  @Override protected void onResume() { super.onResume(); web.onResume(); }
  @Override public void onBackPressed() { web.evaluateJavascript("!!(window.app&&app.ui.closePanels())", r -> { if (!"true".equals(r)) moveTaskToBack(true); }); }
}
