# Installs one pack into SkyViewer/packs. Started by server.ps1 with a job file {name, url, file}; writes progress to user/install.json.
param([string]$Job)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path; $Packs = Join-Path $Root 'packs'; $Status = Join-Path $Root 'user\install.json'
$Keep = '.hkx', '.json', '.txt', '.nif', '.tri', '.dds', '.psc', '.osp', '.osd', '.xml', '.esp', '.esm', '.esl', '.bsa'
function Say($state, $msg) { [IO.File]::WriteAllText($Status, (@{ state = $state; msg = $msg } | ConvertTo-Json -Compress)) }
$j = Get-Content -LiteralPath $Job -Raw | ConvertFrom-Json; Remove-Item -LiteralPath $Job
$tmp = Join-Path $Packs ('.tmp-' + [Guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $tmp | Out-Null
try {
  $arc = $j.file; $name = $j.name
  if ($j.url) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $u = $j.url.Trim(); if ($u -notmatch '^https?://') { throw 'The link must start with http:// or https://' }
    if ($u -match 'drive\.google\.com/(?:file/d/|open\?id=|uc\?.*?id=)([\w-]+)') { $u = "https://drive.usercontent.google.com/download?id=$($matches[1])&export=download&confirm=t" }
    if ($u -match '^https://github\.com/([^/]+/[^/]+)/blob/(.+)$') { $u = "https://raw.githubusercontent.com/$($matches[1])/$($matches[2])" }
    if ($u -match '^https://www\.dropbox\.com/') { $u = ($u -replace '([?&])dl=0', '$1dl=1') }
    $rq = [Net.HttpWebRequest]::Create($u); $rq.UserAgent = 'SkyViewer'; $rq.AllowAutoRedirect = $true; $rs = $rq.GetResponse()
    if ($rs.ContentType -match 'text/html') { throw 'That link opens a web page, not a file. If the site needs a login, download it in your browser and use "Open file".' }
    if (-not $name) { $cd = $rs.Headers['Content-Disposition']; if ($cd -match 'filename="?([^";]+)') { $name = $matches[1] } else { $name = [Uri]::UnescapeDataString(([Uri]$rs.ResponseUri).Segments[-1]) } }
    $arc = Join-Path $tmp 'download.bin'; $in = $rs.GetResponseStream(); $out = [IO.File]::Create($arc); $buf = New-Object byte[] 1MB; $got = 0L; $len = $rs.ContentLength; $t = [Environment]::TickCount
    try { while (($n = $in.Read($buf, 0, $buf.Length)) -gt 0) { $out.Write($buf, 0, $n); $got += $n; if ([Environment]::TickCount - $t -gt 500) { $t = [Environment]::TickCount; Say 'working' ("Downloading {0:N0} MB{1}" -f ($got / 1MB), $(if ($len -gt 0) { " of {0:N0}" -f ($len / 1MB) })) } } } finally { $out.Close(); $rs.Close() }
  }
  $name = ([IO.Path]::GetFileName("$name") -replace '\.(zip|7z|rar|fomod)$', '' -replace '[^\w .()\[\]&+-]', '').Trim(' .'); if (-not $name) { $name = 'Pack' }
  Say 'working' "Extracting $name"
  $ex = Join-Path $tmp 'x'; New-Item -ItemType Directory $ex | Out-Null
  $h = New-Object byte[] 4; $fs = [IO.File]::OpenRead($arc); $fs.Read($h, 0, 4) | Out-Null; $fs.Close()
  $7z = @("$Root\tools\7z\7z.exe", "$env:ProgramFiles\7-Zip\7z.exe", "${env:ProgramFiles(x86)}\7-Zip\7z.exe") | ? { Test-Path $_ } | select -First 1
  if ($7z) { & $7z x $arc "-o$ex" -y -bso0 -bsp0 | Out-Null; if ($LASTEXITCODE -gt 1) { throw 'This file is not a zip, 7z or rar archive (or it is damaged).' } }
  elseif ($h[0] -eq 0x50 -and $h[1] -eq 0x4B) { Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($arc, $ex) }
  else { throw 'Install 7-Zip to open 7z and rar files.' }
  # every folder that contains meshes/ or SLAnims/ is a Data root (installers with options have several)
  $roots = @(@($ex) + @([IO.Directory]::EnumerateDirectories($ex, '*', 'AllDirectories')) | ? { (Test-Path -LiteralPath "$_\meshes") -or (Test-Path -LiteralPath "$_\textures") -or (Test-Path -LiteralPath "$_\SLAnims") -or (Test-Path -LiteralPath "$_\CalienteTools") } | ? { $_ -notmatch '\\(meshes|textures)\\' })
  if (-not $roots.Count) { throw 'Nothing to install: the archive has no meshes, textures or SLAnims folder.' }
  $dst = Join-Path $tmp 'pack'; New-Item -ItemType Directory $dst | Out-Null; $count = 0; $anim = 0
  foreach ($r in $roots) { foreach ($f in [IO.Directory]::EnumerateFiles($r, '*', 'AllDirectories')) {
    if ($Keep -notcontains [IO.Path]::GetExtension($f).ToLower() -or ([IO.File]::GetAttributes($f) -band [IO.FileAttributes]::ReparsePoint)) { continue }
    $to = Join-Path $dst $f.Substring($r.Length + 1); New-Item -ItemType Directory -Force ([IO.Path]::GetDirectoryName($to)) | Out-Null; [IO.File]::Copy($f, $to, $true); $count++; if ($f -like '*.hkx') { $anim++ } } }
  @{ name = $name; source = $j.url; animations = $anim; files = $count } | ConvertTo-Json -Compress | Set-Content -LiteralPath "$dst\pack.json" -Encoding UTF8
  $final = Join-Path $Packs $name; if (Test-Path -LiteralPath $final) { Remove-Item -LiteralPath $final -Recurse -Force }
  Move-Item -LiteralPath $dst -Destination $final; Say 'done' "$name installed: $anim animations"
} catch { Say 'error' $_.Exception.Message }
finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue; if ($j.file) { Remove-Item -LiteralPath $j.file -Force -ErrorAction SilentlyContinue } }