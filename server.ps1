# SkyViewer local server: static files + Skyrim Data access (with HTTP Range) + tiny JSON API.
param([int]$Port = 0, [string]$Export = '') # -Export <folder>: lets web/js/exporter.js write the Android asset set there
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not [IO.File]::Exists((Join-Path $Root 'config.json'))) { Copy-Item (Join-Path $Root 'config.example.json') (Join-Path $Root 'config.json'); Write-Host 'Created config.json: set dataPath to your Skyrim Data folder' }
$cfg = Get-Content (Join-Path $Root 'config.json') -Raw | ConvertFrom-Json
if (-not $Port) { $Port = [int]$cfg.port }
$Data = $cfg.dataPath
# extra mod folders (e.g. Vortex/MO2 staging): each subfolder is one mod; a folder that itself has meshes/ or CalienteTools/ is one mod
$ModPaths = @($cfg.modPaths | ? { $_ -and [IO.Directory]::Exists($_) })
$Mods = @{}
function Update-Mods { $script:Mods = @{}; foreach ($mp in $ModPaths) {
  if ([IO.Directory]::Exists((Join-Path $mp 'meshes')) -or [IO.Directory]::Exists((Join-Path $mp 'CalienteTools'))) { $script:Mods[[IO.Path]::GetFileName($mp)] = $mp }
  else { foreach ($d in [IO.Directory]::EnumerateDirectories($mp)) { $script:Mods[[IO.Path]::GetFileName($d)] = $d } } } }
Update-Mods
function Resolve-Root($root) { if (-not $root) { return $Data }; if ($root.StartsWith('mods/')) { return $Mods[$root.Substring(5)] }; return $null }
$Web = Join-Path $Root 'web'
$User = Join-Path $Root 'user'
New-Item -ItemType Directory -Force $User | Out-Null
# installed packs: SkyViewer/packs/<name>/ holds the same folders as the game's Data (meshes, SLAnims, ...); game files win over pack files
$Packs = Join-Path $Root 'packs'; New-Item -ItemType Directory -Force $Packs | Out-Null
function Get-Packs { @([IO.Directory]::EnumerateDirectories($Packs) | ? { -not [IO.Path]::GetFileName($_).StartsWith('.') }) }
function Find-Data($rel) { $rel = $rel -replace '/', '\'; $p = Join-Path $Data $rel; if ([IO.File]::Exists($p)) { return $p }
  foreach ($k in Get-Packs) { $x = Join-Path $k $rel; if ([IO.File]::Exists($x)) { return $x } }; return $p }
function Test-Safe($rel) { return -not ($rel -match '(^|[\\/])\.\.([\\/]|$)' -or $rel -match ':') }
$mime = @{ '.html'='text/html'; '.js'='text/javascript'; '.css'='text/css'; '.json'='application/json'; '.png'='image/png'; '.txt'='text/plain' }

$l = New-Object System.Net.HttpListener
$l.Prefixes.Add("http://localhost:$Port/")
$l.Start()
Write-Host "SkyViewer running at http://localhost:$Port/  (Data: $Data)"

function Send-Bytes($ctx, [byte[]]$b, $type) {
  $ctx.Response.ContentType = $type; $ctx.Response.ContentLength64 = $b.Length
  $ctx.Response.OutputStream.Write($b, 0, $b.Length)
}
function Send-Json($ctx, $obj) { Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Depth 6 -Compress))) 'application/json' }
function Send-File($ctx, $path) {
  if (-not [IO.File]::Exists($path)) { $ctx.Response.StatusCode = 404; return }
  $ext = [IO.Path]::GetExtension($path).ToLower()
  $type = if ($mime[$ext]) { $mime[$ext] } else { 'application/octet-stream' }
  $fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    $len = $fs.Length; $start = 0; $end = $len - 1
    $rh = $ctx.Request.Headers['Range']
    if ($rh -and $rh -match 'bytes=(\d+)-(\d*)') {
      $start = [int64]$matches[1]; if ($matches[2]) { $end = [Math]::Min([int64]$matches[2], $len - 1) }
      $ctx.Response.StatusCode = 206
      $ctx.Response.AddHeader('Content-Range', "bytes $start-$end/$len")
    }
    $n = $end - $start + 1
    $ctx.Response.ContentType = $type; $ctx.Response.ContentLength64 = $n
    $ctx.Response.AddHeader('Accept-Ranges', 'bytes')
    if ($ext -eq '.js' -or $ext -eq '.html' -or $ext -eq '.css') { $ctx.Response.AddHeader('Cache-Control', 'no-store') }
    $fs.Seek($start, 'Begin') | Out-Null
    $buf = New-Object byte[] ([Math]::Min($n, 4MB)); $left = $n
    while ($left -gt 0) { $r = $fs.Read($buf, 0, [Math]::Min($buf.Length, $left)); if ($r -le 0) { break }; $ctx.Response.OutputStream.Write($buf, 0, $r); $left -= $r }
  } finally { $fs.Close() }
}

while ($l.IsListening) {
  $ctx = $l.GetContext()
  try {
    $p = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
    $q = $ctx.Request.QueryString
    # writes only from this page: other websites open in the browser must not be able to post here
    $og = $ctx.Request.Headers['Origin']
    if (($ctx.Request.HttpMethod -ne 'GET' -and $ctx.Request.HttpMethod -ne 'HEAD' -and $og -ne "http://localhost:$Port") -or -not (Test-Safe $p)) { $ctx.Response.StatusCode = 403; $ctx.Response.Close(); continue }
    if ($p -eq '/api/config') { Send-Json $ctx @{ dataPath = $Data } }
    elseif ($p -eq '/api/ls') {
      # ?dir=meshes/actors&pattern=*.hkx&rec=1  -> relative paths (forward slashes)
      $base = Resolve-Root $q['root']; if (-not $base) { $base = $Data }
      $dir = Join-Path $base ($q['dir'] -replace '/', '\'); $pat = if ($q['pattern']) { $q['pattern'] } else { '*' }
      $opt = if ($q['rec'] -eq '1') { 'AllDirectories' } else { 'TopDirectoryOnly' }
      $out = New-Object Collections.Generic.List[string]
      if ([IO.Directory]::Exists($dir)) {
        $items = if ($q['dirs'] -eq '1') { [IO.Directory]::EnumerateDirectories($dir, $pat, $opt) } else { [IO.Directory]::EnumerateFiles($dir, $pat, $opt) }
        foreach ($f in $items) { $out.Add($f.Substring($base.TrimEnd('\').Length + 1).Replace('\', '/')) }
      }
      if (-not $q['root'] -and $q['dirs'] -ne '1') { foreach ($k in Get-Packs) { $pd = Join-Path $k ($q['dir'] -replace '/', '\')
        if ([IO.Directory]::Exists($pd)) { foreach ($f in [IO.Directory]::EnumerateFiles($pd, $pat, $opt)) { $out.Add($f.Substring($k.Length + 1).Replace('\', '/')) } } } }
      Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject @($out) -Compress))) 'application/json'
    }
    elseif ($p -eq '/api/mods') { Update-Mods; $n = @($Mods.Keys | sort); Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $n -Compress))) 'application/json' }
    elseif ($p -eq '/api/modfind') {
      # ?dir=CalienteTools/BodySlide/SliderSets&pattern=*.osp&rec=1 across all mods -> mods/<mod>/<rel>
      $pat = if ($q['pattern']) { $q['pattern'] } else { '*' }; $opt = if ($q['rec'] -eq '1') { 'AllDirectories' } else { 'TopDirectoryOnly' }
      $out = New-Object Collections.Generic.List[string]
      foreach ($k in $Mods.Keys) { $mb = $Mods[$k]; $dir = Join-Path $mb ($q['dir'] -replace '/', '\')
        if ([IO.Directory]::Exists($dir)) { foreach ($f in [IO.Directory]::EnumerateFiles($dir, $pat, $opt)) { $out.Add("mods/$k/" + $f.Substring($mb.Length + 1).Replace('\', '/')) } } }
      Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject @($out) -Compress))) 'application/json'
    }
    elseif ($p.StartsWith('/mods/')) { $rest = $p.Substring(6); $i = $rest.IndexOf('/'); $mb = $Mods[$rest.Substring(0, $i)]; if ($mb) { Send-File $ctx (Join-Path $mb ($rest.Substring($i + 1) -replace '/', '\')) } else { $ctx.Response.StatusCode = 404 } }
    elseif ($p -eq '/api/userls') { $pat = if ($q['pattern'] -match '^[\w*-]+\.json$') { $q['pattern'] } else { 'scene_*.json' }; $n = @([IO.Directory]::EnumerateFiles($User, $pat) | % { [IO.Path]::GetFileName($_) }); Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $n -Compress))) 'application/json' }
    elseif ($p -eq '/api/del' -and $ctx.Request.HttpMethod -eq 'POST') { $name = [IO.Path]::GetFileName($q['name']); if ($name -match '^(scene|look)_.+\.json$') { Remove-Item -LiteralPath (Join-Path $User $name) -ErrorAction SilentlyContinue }; Send-Json $ctx @{ ok = $true } }
    elseif ($p -eq '/api/save' -and $ctx.Request.HttpMethod -eq 'POST') {
      $name = [IO.Path]::GetFileName($q['name'])
      $sr = New-Object IO.StreamReader($ctx.Request.InputStream, [Text.Encoding]::UTF8)
      [IO.File]::WriteAllText((Join-Path $User $name), $sr.ReadToEnd()); Send-Json $ctx @{ ok = $true }
    }
    elseif ($p.StartsWith('/data/')) { Send-File $ctx (Find-Data $p.Substring(6)) }
    elseif ($p -eq '/api/packs') { $n = @(Get-Packs | % { $d = $_; $m = Join-Path $d 'pack.json'; @{ name = [IO.Path]::GetFileName($d); info = $(if ([IO.File]::Exists($m)) { try { Get-Content -LiteralPath $m -Raw | ConvertFrom-Json } catch { $null } }); plugins = @([IO.Directory]::EnumerateFiles($d, '*.es?') | % { [IO.Path]::GetFileName($_) }) } })
      Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $n -Depth 5 -Compress))) 'application/json' }
    elseif ($Export -and $p -eq '/api/export' -and $ctx.Request.HttpMethod -eq 'POST' -and (Test-Safe $q['path'])) { $to = Join-Path $Export ($q['path'] -replace '/', '\'); New-Item -ItemType Directory -Force ([IO.Path]::GetDirectoryName($to)) | Out-Null; $fs = [IO.File]::Create($to); try { $ctx.Request.InputStream.CopyTo($fs) } finally { $fs.Close() }; Send-Json $ctx @{ ok = $true } }
    elseif ($p -eq '/api/fetchlist') { $u = [string]$q['url']; if ($u -notmatch '^https?:') { $ctx.Response.StatusCode = 400 } else {
      if ($u -match '^https://github\.com/([^/]+/[^/]+)/blob/(.+)$') { $u = "https://raw.githubusercontent.com/$($matches[1])/$($matches[2])" }
      try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $wc = New-Object Net.WebClient; $wc.Headers['User-Agent'] = 'SkyViewer'; $b = $wc.DownloadData($u); [void]([Text.Encoding]::UTF8.GetString($b) | ConvertFrom-Json); Send-Bytes $ctx $b 'application/json' }
      catch { $ctx.Response.StatusCode = 502; Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes('That link is not a JSON list')) 'text/plain' } } }
    elseif ($p -eq '/api/packdel' -and $ctx.Request.HttpMethod -eq 'POST') { $d = Join-Path $Packs ([IO.Path]::GetFileName($q['name'])); if ($q['name'] -and [IO.Directory]::Exists($d) -and [IO.Path]::GetDirectoryName($d) -eq $Packs) { Remove-Item -LiteralPath $d -Recurse -Force }; Send-Json $ctx @{ ok = $true } }
    elseif ($p -eq '/api/install' -and $ctx.Request.HttpMethod -eq 'POST') {
      # body = the archive itself (?name=file.zip), or ?url=https://... ; runs in its own process, progress in /user/install.json
      $st = Join-Path $User 'install.json'; [IO.File]::WriteAllText($st, '{"state":"working","msg":"Starting"}')
      $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$(Join-Path $Root 'install-pack.ps1')`"")
      $job = @{ name = $q['name']; url = $q['url']; file = $null }
      if (-not $q['url']) { $tmp = Join-Path $Packs ('.in-' + [Guid]::NewGuid().ToString('N')); $fs = [IO.File]::Create($tmp); try { $ctx.Request.InputStream.CopyTo($fs, 1MB) } finally { $fs.Close() }; $job.file = $tmp }
      $jf = Join-Path $Packs ('.job-' + [Guid]::NewGuid().ToString('N') + '.json'); [IO.File]::WriteAllText($jf, ($job | ConvertTo-Json -Compress))
      Start-Process powershell -WindowStyle Hidden -ArgumentList ($a + @('-Job', "`"$jf`"")); Send-Json $ctx @{ ok = $true }
    }
    elseif ($p.StartsWith('/user/')) { Send-File $ctx (Join-Path $User ($p.Substring(6) -replace '/', '\')) }
    else { if ($p -eq '/') { $p = '/index.html' }; Send-File $ctx (Join-Path $Web ($p.TrimStart('/') -replace '/', '\')) }
  } catch { try { $ctx.Response.StatusCode = 500 } catch {} ; Write-Host $_ }
  try { $ctx.Response.Close() } catch {}
}
