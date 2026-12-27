# Builds android/SkyViewer.apk without Gradle. Needs tools/jdk, tools/sdk (build-tools 34, platform 34), tools/dl/*.jar and the exported assets (web/js/exporter.js).
param([switch]$Repack)
$ErrorActionPreference = 'Stop'
$A = $PSScriptRoot; $R = Split-Path -Parent $A; $T = "$R\tools"; $Assets = "$T\android-assets"
$env:JAVA_HOME = (Get-ChildItem "$T\jdk" -Directory | Select-Object -First 1).FullName; $env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
$bt = "$T\sdk\build-tools\34.0.0"; $jar = "$T\sdk\platforms\android-34\android.jar"; $7z = "$env:ProgramFiles\7-Zip\7z.exe"; $b = "$T\android-build"
function Test-Exit($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed ($LASTEXITCODE)" } }
if (Test-Path $b) { Remove-Item $b -Recurse -Force }
New-Item -ItemType Directory "$b\gen", "$b\cls", "$b\dex", "$b\stage\assets" | Out-Null
& "$bt\aapt2.exe" compile --dir "$A\res" -o "$b\res.zip"; Test-Exit 'aapt2 compile'
& "$bt\aapt2.exe" link -I $jar --manifest "$A\AndroidManifest.xml" -o "$b\app.apk" --java "$b\gen" "$b\res.zip"; Test-Exit 'aapt2 link'
$libs = @(Get-ChildItem "$T\dl\*.jar" | ForEach-Object FullName); $src = @(Get-ChildItem "$A\src", "$b\gen" -Recurse -Filter *.java | ForEach-Object FullName)
& javac -nowarn -encoding UTF-8 -source 8 -target 8 -bootclasspath "$jar;$bt\core-lambda-stubs.jar" -classpath ($libs -join ';') -d "$b\cls" $src; Test-Exit 'javac'
& jar cf "$b\app.jar" -C "$b\cls" .; Test-Exit 'jar'
& "$bt\d8.bat" --release --min-api 26 --lib $jar --output "$b\dex" "$b\app.jar" $libs; Test-Exit 'd8'
# the exported game files are compressed once and kept; run with -Repack after a new export
$pre = "$T\android-assets.zip"
if ($Repack -or -not (Test-Path $pre)) { if (Test-Path $pre) { Remove-Item $pre }; New-Item -ItemType Directory "$b\pre\assets" | Out-Null; & robocopy $Assets "$b\pre\assets" /E /NFL /NDL /NJH /NJS /NP | Out-Null; if ($LASTEXITCODE -ge 8) { throw 'copying assets failed' }
  Push-Location "$b\pre"; try { & $7z a -tzip -mx=5 -mmt=on -bso0 -bsp0 $pre *; Test-Exit '7z assets' } finally { Pop-Location } }
Copy-Item "$b\dex\*.dex" "$b\stage"; Copy-Item "$R\web" "$b\stage\assets\web" -Recurse; Remove-Item "$b\stage\assets\web\js\exporter.js"
New-Item -ItemType Directory "$b\base" | Out-Null; Push-Location "$b\base"; try { & jar xf "$b\app.apk"; Test-Exit 'jar'; Get-ChildItem | Copy-Item -Destination "$b\stage" -Recurse -Force } finally { Pop-Location }
Copy-Item $pre "$b\app.apk" -Force; Push-Location "$b\stage"; try { & $7z a -tzip -mx=5 -mmt=on -bso0 -bsp0 "$b\app.apk" * '-x!resources.arsc'; Test-Exit '7z'; & $7z a -tzip -mx=0 -bso0 -bsp0 "$b\app.apk" resources.arsc; Test-Exit '7z' } finally { Pop-Location }
& "$bt\zipalign.exe" -f -p 4 "$b\app.apk" "$b\aligned.apk"; Test-Exit 'zipalign'
# personal signing key, kept in tools/ (never uploaded); updates must be signed with the same one
$ks = "$T\skyviewer.keystore"; $pw = "$T\skyviewer.keystore.txt"
if (-not (Test-Path $ks)) { [IO.File]::WriteAllText($pw, [Guid]::NewGuid().ToString('N')); & keytool -genkeypair -keystore $ks -storepass:file $pw -keypass:file $pw -alias sky -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=SkyViewer'; Test-Exit 'keytool' }
& "$bt\apksigner.bat" sign --ks $ks --ks-key-alias sky --ks-pass "file:$pw" --out "$A\SkyViewer.apk" "$b\aligned.apk"; Test-Exit 'apksigner'
& "$bt\apksigner.bat" verify "$A\SkyViewer.apk"; Test-Exit 'verify'
Remove-Item $b -Recurse -Force
"Built {0} ({1:N0} MB)" -f "$A\SkyViewer.apk", ((Get-Item "$A\SkyViewer.apk").Length / 1MB)
