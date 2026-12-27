# Turns the exported assets (tools/android-assets) into small archives in tools/android-packs:
#   core.7z    goes into the APK: people, hair, bodies and sliders, a tavern, basic animations. Unpacked by the app on first start.
#   *.7z       optional packs, opened in the app's Packs tab: Armor, Clothes, Creatures, Rooms, Animations.
# Every pack brings the textures its meshes use, so each one works without the others.
param([string]$T = (Join-Path (Split-Path -Parent $PSScriptRoot) 'tools'))
$ErrorActionPreference = 'Stop'; $A = "$T\android-assets"; $W = "$T\android-lite"; $O = "$T\android-packs"; $7z = "$env:ProgramFiles\7-Zip\7z.exe"
$CoreRooms = @('whiterunbanneredmare')
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Linq; using System.Text; using System.Text.RegularExpressions; using System.Collections.Generic; using System.Collections.Concurrent; using System.Threading.Tasks;
public static class Packer {
  // keep only the mip levels up to max pixels
  public static byte[] Trim(byte[] b, int max) {
    if (b.Length < 128 || BitConverter.ToUInt32(b, 0) != 0x20534444) return b; int h = BitConverter.ToInt32(b, 12), w = BitConverter.ToInt32(b, 16), m = Math.Max(1, BitConverter.ToInt32(b, 28)); string f = Encoding.ASCII.GetString(b, 84, 4); int dx = f == "DX10" ? BitConverter.ToInt32(b, 128) : 0, head = dx != 0 ? 148 : 128;
    int bs = f == "DXT1" || dx == 71 || dx == 72 || dx == 80 || f == "ATI1" || f == "BC4U" ? 8 : f.StartsWith("DXT") || f == "ATI2" || f.StartsWith("BC5") || dx == 74 || dx == 75 || dx == 77 || dx == 78 || dx == 83 || dx == 98 || dx == 99 ? 16 : 0; if (f == "DX10" && bs == 0) return b;
    int bpp = Math.Max(1, BitConverter.ToInt32(b, 88) / 8), off = head;
    while (Math.Max(w, h) > max && m > 1) { off += bs > 0 ? ((w + 3) / 4) * ((h + 3) / 4) * bs : w * h * bpp; w = Math.Max(1, w / 2); h = Math.Max(1, h / 2); m--; } if (off == head || off >= b.Length) return b;
    var r = new byte[head + b.Length - off]; Buffer.BlockCopy(b, 0, r, 0, head); Buffer.BlockCopy(b, off, r, head, b.Length - off); BitConverter.GetBytes(h).CopyTo(r, 12); BitConverter.GetBytes(w).CopyTo(r, 16); BitConverter.GetBytes(m).CopyTo(r, 28); if (bs > 0) BitConverter.GetBytes(((w + 3) / 4) * ((h + 3) / 4) * bs).CopyTo(r, 20); return r;
  }
  static readonly Regex Dds = new Regex(@"[\x20-\x7e]{3,200}?\.dds", RegexOptions.IgnoreCase | RegexOptions.Compiled);
  static readonly Regex Anim = new Regex(@"/(mt_|idle|sneak|chair|h_|npc_|bleedout|1hm_(idle|run|walk|attack)|wall|jump|swim|turn|walk|run)[^/]*\.hkx$", RegexOptions.Compiled);
  // which archive a mesh or animation belongs to; null = leave out
  static string Owner(string p, HashSet<string> coreModels) {
    string n = Path.GetFileName(p); if (coreModels.Contains(p)) return "core"; if (p.StartsWith("mods/")) return "core";
    if (p.StartsWith("meshes/actors/character/")) { if (n.EndsWith(".tri")) return n.Contains("head") ? "core" : null; if (n.EndsWith(".hkx") && p.Contains("/animations")) return Anim.IsMatch(p) ? "core" : "Animations"; return "core"; }
    if (p.StartsWith("meshes/actors/") || p.Contains("/actors/")) return "Creatures";
    if (p.Contains("/armor/") || p.Contains("/clothes/")) { if (n.EndsWith("_0.nif") || n.EndsWith("go.nif") || n.Contains("ground")) return null; return p.Contains("/armor/") ? "Armor" : "Clothes"; }
    return "Rooms";
  }
  public static void Run(string a, string o, string[] models) {
    var core = new HashSet<string>(models); var all = Directory.EnumerateFiles(a, "*", SearchOption.AllDirectories).Select(f => f.Substring(a.Length + 1).Replace('\\', '/').ToLowerInvariant()).ToList(); var have = new HashSet<string>(all);
    var tex = new ConcurrentDictionary<string, ConcurrentDictionary<string, bool>>(); var opt = new ParallelOptions { MaxDegreeOfParallelism = 6 };
    Action<string, string, byte[]> write = (g, p, b) => { string t = Path.Combine(o, g, p.Replace('/', '\\')); Directory.CreateDirectory(Path.GetDirectoryName(t)); File.WriteAllBytes(t, b); };
    Parallel.ForEach(all.Where(p => !p.EndsWith(".dds")), opt, p => { string g = Owner(p, core); if (g == null) return; var b = File.ReadAllBytes(Path.Combine(a, p)); write(g, p, b); if (!p.EndsWith(".nif")) return;
      foreach (Match m in Dds.Matches(Encoding.ASCII.GetString(b).Replace('?', '\0'))) { string s = m.Value.ToLowerInvariant().Replace('\\', '/'); int i = s.LastIndexOf("textures/"); if (i > 0) s = s.Substring(i); foreach (var c in new[] { s, "textures/" + s, s.Length > 1 ? s.Substring(1) : s }) if (have.Contains(c)) tex.GetOrAdd(c, _ => new ConcurrentDictionary<string, bool>())[g] = true; } });
    Parallel.ForEach(all.Where(p => p.EndsWith(".dds")), opt, p => { var b = File.ReadAllBytes(Path.Combine(a, p)); ConcurrentDictionary<string, bool> u; var gs = tex.TryGetValue(p, out u) ? u.Keys.ToList() : new List<string>(); bool person = p.StartsWith("textures/actors/character/") && !p.Contains("/werewolf/"); if (person || p.StartsWith("mods/")) gs.Add("core");
      if (gs.Contains("core")) gs = new List<string> { "core" }; else if (gs.Count == 0) gs.Add(p.Contains("/armor/") ? "Armor" : p.Contains("/clothes/") ? "Clothes" : p.Contains("/actors/") ? "Creatures" : "Rooms");
      var t = Trim(b, person ? 512 : 256); foreach (var g in gs) write(g, p, t); });
  }
}
'@
foreach ($d in $W, $O) { if (Test-Path $d) { Remove-Item $d -Recurse -Force -Confirm:$false } }; New-Item -ItemType Directory $W, "$O\user" | Out-Null
# rooms: which models belong to the built-in ones, and one tell-tale model for each room that needs the Rooms pack
$models = @{}; foreach ($f in Get-ChildItem "$A\user\cell_*.json") { $models[$f.BaseName.Substring(5)] = @([regex]::Matches([IO.File]::ReadAllText($f.FullName), '"model":"((?:[^"\\]|\\.)*)"') | ForEach-Object { 'meshes/' + $_.Groups[1].Value.Replace('\\', '/').ToLower() } | Sort-Object -Unique) }
$coreModels = @($CoreRooms | ForEach-Object { $models[$_] } | Sort-Object -Unique)
[Packer]::Run("$A\base", $W, [string[]]$coreModels)
$idx = Get-Content "$A\user\esm_index.json" -Raw | ConvertFrom-Json; $set = New-Object 'Collections.Generic.HashSet[string]' (, [string[]]$coreModels)
foreach ($c in $idx.cells) { $k = $models[$c.e.ToLower()] | Where-Object { -not $set.Contains($_) -and (Test-Path -LiteralPath "$W\Rooms\$_") } | Select-Object -First 1; if ($CoreRooms -notcontains $c.e.ToLower() -and $k) { $c | Add-Member k $k -Force } }
[IO.File]::WriteAllText("$O\user\esm_index.json", ($idx | ConvertTo-Json -Depth 8 -Compress)); Get-ChildItem "$A\user" -Exclude esm_index.json | Copy-Item -Destination "$O\user"
# the marker makes the app treat a pack as part of its built-in game files
Get-ChildItem $W -Directory | Where-Object Name -ne 'core' | ForEach-Object { [IO.File]::WriteAllText("$($_.FullName)\skyviewer-base.txt", $_.Name) }
$jobs = Get-ChildItem $W -Directory | ForEach-Object { Start-Process $7z -WorkingDirectory $_.FullName -WindowStyle Hidden -PassThru -ArgumentList "a -t7z -mx=9 -m0=lzma2 -md=32m -mmt=2 -bso0 -bsp0 `"$O\$($_.Name).7z`" *" }
$jobs | Wait-Process; Get-ChildItem "$O\*.7z" | ForEach-Object { '{0}: {1:N1} MB, {2} files' -f $_.BaseName, ($_.Length / 1MB), @(Get-ChildItem "$W\$($_.BaseName)" -Recurse -File).Count }
