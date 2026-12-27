package local.skyviewer;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import org.json.*;

/** Same addresses as server.ps1: web files and base assets from the APK, packs and saves from app storage. All data paths are lower case. */
class Store {
  static final Pattern KEEP = Pattern.compile("\\.(hkx|json|txt|nif|tri|dds|psc|osp|osd|xml|esp|esm|esl)$");
  final Context c; final File user, packs; final File core; volatile TreeMap<String, File> base = new TreeMap<>(); volatile TreeSet<String> mods = new TreeSet<>();
  volatile String boot = "Starting", bootError; final java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(1);
  volatile TreeMap<String, File> loose = new TreeMap<>();

  Store(Context c) {
    this.c = c; core = new File(c.getFilesDir(), "core"); user = new File(c.getFilesDir(), "user"); File ext = c.getExternalFilesDir(null); packs = new File(ext != null ? ext : c.getFilesDir(), "packs"); user.mkdirs(); packs.mkdirs();
    new File(user, "install.json").delete();
    File[] l0 = c.getFilesDir().listFiles(); if (l0 != null) for (File f : l0) if (f.getName().startsWith("core.tmp")) wipe(f);
    File[] l = packs.listFiles(); if (l != null) for (File f : l) if (f.getName().startsWith(".")) wipe(f); // leftovers of an interrupted install
    new Thread(() -> { try { unpackCore(); } catch (Throwable e) { bootError = String.valueOf(e.getMessage()); } reindex(); ready.countDown(); }).start();
  }
  static byte[] all(InputStream in) throws IOException { try (InputStream i = in) { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n; while ((n = i.read(b)) > 0) o.write(b, 0, n); return o.toByteArray(); } }
  static void wipe(File f) { File[] l = f.listFiles(); if (l != null) for (File x : l) wipe(x); f.delete(); }
  File[] packDirs() { File[] l = packs.listFiles(f -> f.isDirectory() && !f.getName().startsWith(".")); if (l == null) return new File[0]; Arrays.sort(l); return l; }
  /** The game files travel in the APK as assets/core.7z; they are unpacked once per app version. */
  void unpackCore() throws Exception {
    String v; try { v = new String(all(c.getAssets().open("core.version")), StandardCharsets.UTF_8).trim(); } catch (IOException e) { return; }
    File mark = new File(core, "version.txt"); if (mark.isFile() && new String(all(new FileInputStream(mark)), StandardCharsets.UTF_8).equals(v)) return;
    File arc = new File(c.getFilesDir(), "core.tmp7z"), tmp = new File(c.getFilesDir(), "core.tmp"); wipe(tmp); boot = "First start: preparing the game files";
    try (InputStream i = c.getAssets().open("core.7z"); OutputStream o = new FileOutputStream(arc)) { byte[] b = new byte[1 << 18]; int n; while ((n = i.read(b)) > 0) o.write(b, 0, n); }
    try { Unpack.everything(arc, tmp, p -> boot = "First start: preparing the game files " + p + "%"); } finally { arc.delete(); }
    try (OutputStream o = new FileOutputStream(new File(tmp, "version.txt"))) { o.write(v.getBytes(StandardCharsets.UTF_8)); }
    wipe(core); if (!tmp.renameTo(core)) throw new IOException("Could not store the game files");
  }
  /** Packs that carry skyviewer-base.txt extend the built-in game files; all others are ordinary mods. */
  void reindex() {
    TreeMap<String, File> m = new TreeMap<>(), b = new TreeMap<>(); walk(core, "", b); for (File p : packDirs()) walk(p, "", new File(p, "skyviewer-base.txt").isFile() ? b : m);
    for (String k : new String[] { "version.txt", "pack.json", "skyviewer-base.txt" }) b.remove(k); TreeSet<String> d = new TreeSet<>(); for (String k : b.tailMap("mods/", true).keySet()) { if (!k.startsWith("mods/")) break; d.add(k.split("/")[1]); }
    base = b; mods = d; loose = m;
  }
  static void walk(File d, String pre, Map<String, File> m) { File[] l = d.listFiles(); if (l != null) for (File f : l) { String k = pre + f.getName().toLowerCase(Locale.ROOT); if (f.isDirectory()) walk(f, k + "/", m); else m.putIfAbsent(k, f); } }

  // ---- requests ----
  static Map<String, String> headers() { Map<String, String> h = new HashMap<>(); h.put("Cache-Control", "no-store"); return h; }
  static WebResourceResponse text(int code, String reason, String s) { return new WebResourceResponse("text/plain", "utf-8", code, reason, headers(), new ByteArrayInputStream(s.getBytes(StandardCharsets.UTF_8))); }
  static WebResourceResponse json(byte[] b) { return new WebResourceResponse("application/json", "utf-8", 200, "OK", headers(), new ByteArrayInputStream(b)); }
  static WebResourceResponse json(Object o) { return json(o.toString().getBytes(StandardCharsets.UTF_8)); }
  static String mime(String p) { return p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".json") ? "application/json" : "application/octet-stream"; }
  WebResourceResponse asset(String p) {
    try { return new WebResourceResponse(mime(p), mime(p).equals("application/octet-stream") ? null : "utf-8", 200, "OK", headers(), c.getAssets().open(p)); }
    catch (IOException e) { return text(404, "Not Found", ""); }
  }
  WebResourceResponse file(File f, Map<String, String> rq) {
    if (f == null) return text(404, "Not Found", "");
    try {
      long len = f.length(), a = 0, b = len - 1; int code = 200; Map<String, String> h = headers(); String r = null; for (Map.Entry<String, String> e : rq.entrySet()) if (e.getKey().equalsIgnoreCase("range")) r = e.getValue();
      Matcher m = r == null ? null : Pattern.compile("bytes=(\\d+)-(\\d*)").matcher(r);
      if (m != null && m.find()) { a = Long.parseLong(m.group(1)); if (m.group(2).length() > 0) b = Math.min(b, Long.parseLong(m.group(2))); if (a > b) return json(new byte[0]); code = 206; h.put("Content-Range", "bytes " + a + "-" + b + "/" + len); }
      final FileInputStream in = new FileInputStream(f); in.getChannel().position(a); final long[] left = { b - a + 1 };
      InputStream lim = new FilterInputStream(in) {
        @Override public int read() throws IOException { if (left[0] <= 0) return -1; left[0]--; return in.read(); }
        @Override public int read(byte[] x, int o, int n) throws IOException { if (left[0] <= 0) return -1; int k = in.read(x, o, (int) Math.min(n, left[0])); if (k > 0) left[0] -= k; return k; }
      };
      return new WebResourceResponse(mime(f.getName().toLowerCase(Locale.ROOT)), null, code, code == 206 ? "Partial Content" : "OK", h, lim);
    } catch (IOException e) { return text(404, "Not Found", ""); }
  }
  static String q(Uri u, String k) { String v = u.getQueryParameter(k); return v == null ? "" : v; }
  static Pattern glob(String g) { StringBuilder s = new StringBuilder(); for (char ch : (g.isEmpty() ? "*" : g).toCharArray()) s.append(ch == '*' ? ".*" : ch == '?' ? "." : Pattern.quote(String.valueOf(ch))); return Pattern.compile(s.toString(), Pattern.CASE_INSENSITIVE); }

  WebResourceResponse serve(Uri u, Map<String, String> rq) {
    try {
      String p = u.getPath(); if (p == null || p.equals("/")) p = "/index.html"; for (String s : p.split("/")) if (s.equals("..")) return text(403, "Forbidden", "");
      if (p.equals("/api/boot")) return json(new JSONObject().put("done", ready.getCount() == 0).put("msg", bootError != null ? "Could not prepare the game files: " + bootError : boot));
      if (p.startsWith("/base/") || p.startsWith("/mods/") || p.startsWith("/api/")) ready.await();
      if (p.startsWith("/base/")) return file(base.get(p.substring(6).toLowerCase(Locale.ROOT)), rq);
      if (p.startsWith("/mods/")) return file(base.get(p.substring(1).toLowerCase(Locale.ROOT)), rq);
      if (p.startsWith("/data/")) { File f = loose.get(p.substring(6).toLowerCase(Locale.ROOT)); return f == null ? text(404, "Not Found", "") : file(f, rq); }
      if (p.startsWith("/user/")) { File f = new File(user, new File(p).getName()); return f.isFile() ? file(f, rq) : asset("user/" + f.getName()); }
      switch (p) {
        case "/api/base": return json(new JSONArray(base.keySet()));
        case "/api/mods": return json(new JSONArray(mods));
        case "/api/modfind": { JSONArray a = new JSONArray(); for (String m : mods) { JSONArray l = ls("mods/" + m, q(u, "dir"), q(u, "pattern"), q(u, "rec").equals("1")); for (int i = 0; i < l.length(); i++) a.put("mods/" + m + "/" + l.getString(i)); } return json(a); }
        case "/api/ls": return json(ls(q(u, "root"), q(u, "dir"), q(u, "pattern"), q(u, "rec").equals("1")));
        case "/api/userls": { Pattern g = glob(q(u, "pattern").isEmpty() ? "scene_*.json" : q(u, "pattern")); JSONArray a = new JSONArray(); String[] l = user.list(); if (l != null) { Arrays.sort(l); for (String n : l) if (g.matcher(n).matches()) a.put(n); } return json(a); }
        case "/api/packs": return json(packList());
        case "/api/fetchlist": { String s = new String(all(open(q(u, "url")).getInputStream()), StandardCharsets.UTF_8); Object o = new JSONTokener(s.replace("\uFEFF", "")).nextValue(); return o instanceof JSONArray || o instanceof JSONObject ? json(o) : text(502, "Bad", "That link is not a JSON list"); }
      }
      return p.startsWith("/api/") ? text(404, "Not Found", "") : asset("web" + p);
    } catch (Exception e) { return text(502, "Error", String.valueOf(e.getMessage())); }
  }
  JSONArray ls(String root, String dir, String pat, boolean rec) {
    JSONArray a = new JSONArray(); Pattern g = glob(pat); dir = dir.replace('\\', '/').toLowerCase(Locale.ROOT).replaceAll("^/+|/+$", "");
    String rp = root.isEmpty() ? "" : root.toLowerCase(Locale.ROOT) + "/", pre = rp + (dir.isEmpty() ? "" : dir + "/");
    for (String k : (rp.isEmpty() ? loose : base).navigableKeySet().tailSet(pre, true)) {
      if (!k.startsWith(pre)) break; String rest = k.substring(pre.length()); int i = rest.lastIndexOf('/');
      if ((rec || i < 0) && g.matcher(rest.substring(i + 1)).matches()) a.put(k.substring(rp.length()));
    }
    return a;
  }
  JSONArray packList() throws JSONException {
    JSONArray a = new JSONArray();
    for (File p : packDirs()) {
      JSONObject o = new JSONObject().put("name", p.getName()); JSONArray pl = new JSONArray(); String[] n = p.list(); if (n != null) for (String x : n) if (x.matches("(?i).*\\.es[pml]")) pl.put(x); o.put("plugins", pl);
      try { o.put("info", new JSONObject(new String(all(new FileInputStream(new File(p, "pack.json"))), StandardCharsets.UTF_8))); } catch (Exception e) { o.put("info", JSONObject.NULL); }
      a.put(o);
    }
    return a;
  }

  // ---- saves ----
  synchronized boolean save(String name, String body) {
    name = new File(name).getName(); if (!name.matches("[\\w .-]+\\.json")) return false; File t = new File(user, name + ".tmp");
    try (OutputStream o = new FileOutputStream(t)) { o.write(body.getBytes(StandardCharsets.UTF_8)); } catch (IOException e) { return false; }
    try { java.nio.file.Files.move(t.toPath(), new File(user, name).toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING); return true; } catch (IOException e) { return false; }
  }
  void del(String name) { name = new File(name).getName(); if (name.matches("(scene|look)_.+\\.json")) new File(user, name).delete(); }
  void packDel(String name) { for (File d : packDirs()) if (d.getName().equals(name)) { wipe(d); reindex(); } }
  void status(String state, String msg) { try { save("install.json", new JSONObject().put("state", state).put("msg", msg).toString()); } catch (JSONException e) { } }

  // ---- pack installer ----
  static HttpURLConnection open(String u) throws IOException {
    u = u.trim(); if (!u.matches("(?i)https?://.*")) throw new IOException("The link must start with http:// or https://");
    Matcher m = Pattern.compile("drive\\.google\\.com/(?:file/d/|open\\?id=|uc\\?.*?id=)([\\w-]+)").matcher(u); if (m.find()) u = "https://drive.usercontent.google.com/download?id=" + m.group(1) + "&export=download&confirm=t";
    m = Pattern.compile("^https://github\\.com/([^/]+/[^/]+)/blob/(.+)$").matcher(u); if (m.find()) u = "https://raw.githubusercontent.com/" + m.group(1) + "/" + m.group(2);
    if (u.startsWith("https://www.dropbox.com/")) u = u.replaceAll("([?&])dl=0", "$1dl=1");
    for (int i = 0; ; i++) {
      HttpURLConnection h = (HttpURLConnection) new URL(u).openConnection(); h.setRequestProperty("User-Agent", "SkyViewer"); h.setConnectTimeout(20000); h.setReadTimeout(60000); int code = h.getResponseCode();
      if (code >= 300 && code < 400 && h.getHeaderField("Location") != null && i < 8) { u = new URL(new URL(u), h.getHeaderField("Location")).toString(); if (!u.matches("(?i)https?://.*")) throw new IOException("Bad redirect"); h.disconnect(); continue; }
      if (code != 200) throw new IOException("The site answered " + code); return h;
    }
  }
  final Object lock = new Object();
  void install(String url, String name, Uri src) { status("working", "Starting"); new Thread(() -> { synchronized (lock) { doInstall(url, name == null ? "" : name, src); } }).start(); }
  private void doInstall(String url, String n, Uri src) {
    File tmp = new File(packs, ".tmp-" + System.nanoTime()), arc = new File(tmp, "in"), out = new File(tmp, "pack"); out.mkdirs();
    try {
      InputStream in; long len = -1;
      if (src != null) in = c.getContentResolver().openInputStream(src);
      else {
        HttpURLConnection h = open(url); String ct = h.getContentType();
        if (ct != null && ct.contains("text/html")) throw new IOException("That link opens a web page, not a file. If the site needs a login, download it in your browser and use \"Open file\".");
        len = h.getContentLengthLong(); in = h.getInputStream();
        if (n.isEmpty()) { String cd = h.getHeaderField("Content-Disposition"); Matcher m = Pattern.compile("filename=\"?([^\";]+)").matcher(cd == null ? "" : cd); if (m.find()) n = m.group(1); else { String[] s = h.getURL().getPath().split("/"); n = s.length > 0 ? URLDecoder.decode(s[s.length - 1], "UTF-8") : "Pack"; } }
      }
      try (InputStream i = in; OutputStream o = new FileOutputStream(arc)) {
        byte[] b = new byte[1 << 18]; int k; long got = 0, t = 0;
        while ((k = i.read(b)) > 0) { o.write(b, 0, k); got += k; long now = System.currentTimeMillis(); if (now - t > 500) { t = now; status("working", (src != null ? "Reading " : "Downloading ") + (got >> 20) + " MB" + (len > 0 ? " of " + (len >> 20) : "")); } }
      }
      n = new File(n).getName().replaceAll("(?i)\\.(zip|7z|rar|fomod)$", "").replaceAll("[^\\w .()\\[\\]&+-]", "").replaceAll("^[ .]+|[ .]+$", ""); if (n.isEmpty()) n = "Pack";
      status("working", "Extracting " + n); int[] cnt = Unpack.run(arc, out, this, n);
      JSONObject info = new JSONObject().put("name", n).put("source", url == null ? JSONObject.NULL : url).put("animations", cnt[1]).put("files", cnt[0]);
      try (OutputStream o = new FileOutputStream(new File(out, "pack.json"))) { o.write(info.toString().getBytes(StandardCharsets.UTF_8)); }
      File dst = new File(packs, n); wipe(dst); if (!out.renameTo(dst)) throw new IOException("Could not move the pack into place"); reindex(); status("done", n + " installed: " + (cnt[1] > 0 ? cnt[1] + " animations" : cnt[0] + " files"));
    } catch (Throwable e) { status("error", e instanceof OutOfMemoryError ? "Not enough memory to open this archive. Repack it as a zip." : e.getMessage() == null ? e.toString() : e.getMessage()); }
    finally { wipe(tmp); }
  }
}
