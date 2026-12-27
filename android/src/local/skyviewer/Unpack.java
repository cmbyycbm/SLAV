package local.skyviewer;

import com.github.junrar.Archive;
import com.github.junrar.rarfile.FileHeader;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;
import org.apache.commons.compress.archivers.sevenz.*;

/** Extracts the useful files of a zip / 7z / rar: every folder that holds meshes/, textures/, slanims/ or calientetools/ counts as a Data root. */
class Unpack {
  final File out; final Store st; final String name; int files, anims; long t;
  final TreeSet<String> roots = new TreeSet<>((a, b) -> a.length() != b.length() ? b.length() - a.length() : a.compareTo(b)); // longest first
  Unpack(File out, Store st, String name) { this.out = out; this.st = st; this.name = name; }

  static String clean(String p) { p = p.replace('\\', '/').toLowerCase(Locale.ROOT); while (p.startsWith("/")) p = p.substring(1); for (String s : p.split("/")) if (s.equals("..")) return null; return p; }
  void scan(String p) {
    p = clean(p); if (p == null) return; String[] s = p.split("/"); StringBuilder pre = new StringBuilder();
    for (int i = 0; i < s.length - 1; i++) { if (s[i].matches("meshes|textures|slanims|calientetools")) { roots.add(pre.toString()); return; } pre.append(s[i]).append('/'); }
  }
  File target(String p) { p = clean(p); if (p == null || !Store.KEEP.matcher(p).find()) return null; for (String r : roots) if (p.startsWith(r)) { File f = new File(out, p.substring(r.length())); f.getParentFile().mkdirs(); return f; } return null; }
  void count(File f) { files++; if (f.getName().endsWith(".hkx")) anims++; long n = System.currentTimeMillis(); if (n - t > 500) { t = n; st.status("working", "Extracting " + name + ": " + files + " files"); } }
  void check() throws IOException { if (roots.isEmpty()) throw new IOException("Nothing to install: the archive has no meshes, textures or SLAnims folder."); }

  interface Progress { void at(int percent); }
  /** The app's own archive: every file, as it is. */
  static void everything(File arc, File out, Progress pr) throws IOException {
    byte[] b = new byte[1 << 16]; int n; long done = 0, all = 1; try (SevenZFile z = new SevenZFile(arc)) {
      for (SevenZArchiveEntry x : z.getEntries()) all += x.getSize(); SevenZArchiveEntry x;
      while ((x = z.getNextEntry()) != null) { String p = x.isDirectory() ? null : clean(x.getName()); if (p == null) continue; File f = new File(out, p); f.getParentFile().mkdirs(); try (OutputStream o = new FileOutputStream(f)) { while ((n = z.read(b)) > 0) { o.write(b, 0, n); done += n; } } pr.at((int) (done * 100 / all)); }
    }
  }

  static int[] run(File arc, File out, Store st, String name) throws Exception {
    Unpack u = new Unpack(out, st, name); byte[] h = new byte[8], b = new byte[1 << 16]; int n; try (InputStream i = new FileInputStream(arc)) { i.read(h); }
    if (h[0] == 'P' && h[1] == 'K') {
      try (ZipFile z = new ZipFile(arc, StandardCharsets.ISO_8859_1)) {
        for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements();) u.scan(e.nextElement().getName()); u.check();
        for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements();) {
          ZipEntry x = e.nextElement(); File f = x.isDirectory() ? null : u.target(x.getName()); if (f == null) continue;
          try (InputStream in = z.getInputStream(x); OutputStream o = new FileOutputStream(f)) { while ((n = in.read(b)) > 0) o.write(b, 0, n); } u.count(f);
        }
      }
    } else if (h[0] == '7' && h[1] == 'z') {
      try (SevenZFile z = new SevenZFile(arc)) {
        for (SevenZArchiveEntry x : z.getEntries()) u.scan(x.getName()); u.check(); SevenZArchiveEntry x;
        while ((x = z.getNextEntry()) != null) { File f = x.isDirectory() ? null : u.target(x.getName()); if (f == null) continue; try (OutputStream o = new FileOutputStream(f)) { while ((n = z.read(b)) > 0) o.write(b, 0, n); } u.count(f); }
      }
    } else if (h[0] == 'R' && h[1] == 'a' && h[2] == 'r') {
      if (h[6] == 1) throw new IOException("This is a RAR5 file, which the app can't open. Repack it as zip or 7z.");
      try (Archive a = new Archive(arc)) {
        List<FileHeader> l = a.getFileHeaders(); for (FileHeader x : l) u.scan(x.getFileName()); u.check();
        for (FileHeader x : l) { File f = x.isDirectory() ? null : u.target(x.getFileName()); if (f == null) continue; try (OutputStream o = new FileOutputStream(f)) { a.extractFile(x, o); } u.count(f); }
      }
    } else throw new IOException("This file is not a zip, 7z or rar archive.");
    return new int[] { u.files, u.anims };
  }
}
