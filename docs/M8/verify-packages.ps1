$ErrorActionPreference='Stop'
$zip='C:/Program Files/7-Zip/7z.exe'
$out=Join-Path $PWD ('.tools/package-check-'+[guid]::NewGuid())
$version=(Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
if ([version]$version -lt [version]'0.1.1') { throw 'Release startup check requires 0.1.1 or later' }
$nsis=(Get-Item "target/release/bundle/nsis/Thalas_${version}_x64-setup.exe").FullName
$msi=(Get-Item "target/release/bundle/msi/Thalas_${version}_x64_en-US.msi").FullName
foreach($f in $nsis,$msi){
  $item=Get-Item $f
  "$($item.Name) $($item.Length) bytes SHA256 $((Get-FileHash $f).Hash)"
  & $zip t $f | Select-String 'Everything is Ok' | ForEach-Object Line
  if($LASTEXITCODE){throw 'Container failed'}
}
& $zip e $nsis "-o$out" '-r' 'MicrosoftEdgeWebView2RuntimeInstaller.exe' 'thalas.exe' | Out-Null
if($LASTEXITCODE -or !(Test-Path "$out/thalas.exe")){throw 'NSIS failed'}
& $zip e $msi "-o$out" 'Binary.MicrosoftEdgeWebView2RuntimeInstaller.exe' 'app.cab' | Out-Null
if($LASTEXITCODE){throw 'MSI failed'}
& $zip t "$out/app.cab" | Select-String 'Everything is Ok' | ForEach-Object Line
if($LASTEXITCODE){throw 'CAB failed'}
& $zip e "$out/app.cab" "-o$out" Path | Out-Null
if($LASTEXITCODE){throw 'MSI executable mismatch'}
node -e "const fs=require('node:fs'),a=fs.readFileSync(process.argv[1]),b=fs.readFileSync(process.argv[2]);const i=a.findIndex((v,j)=>v!==b[j]);if(i<0||a.toString('ascii',i,i+3)!=='NSS'||b.toString('ascii',i,i+3)!=='MSI')process.exit(1);a.write('MSI',i);if(!a.equals(b))process.exit(1);const c=fs.readFileSync('target/release/thalas.exe');a.write('UNK',i);if(!a.equals(c))process.exit(1)" "$out/thalas.exe" "$out/Path"
if($LASTEXITCODE){throw 'Application payload mismatch'}
"PASS MSI and NSIS match release binary except Tauri bundle type"
$wxs=Get-Content -Raw target/release/wix/x64/main.wxs
$nsi=Get-Content -Raw target/release/nsis/x64/installer.nsi
if($wxs -match 'bindings.exe|AllowDowngrades="yes"' -or $nsi -match 'bindings.exe' -or $nsi -notmatch 'ALLOWDOWNGRADES "false"' -or $nsi -notmatch 'offlineInstaller' -or $wxs -notmatch 'InvokeStandalone'){throw 'Unexpected installer control'}
foreach($name in 'MicrosoftEdgeWebView2RuntimeInstaller.exe','Binary.MicrosoftEdgeWebView2RuntimeInstaller.exe'){
  $path=Join-Path $out $name
  $sig=Get-AuthenticodeSignature -LiteralPath $path
  if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,' -or (Get-Item $path).Length -lt 100MB){throw "Invalid offline payload $name"}
  "$name $($sig.Status) $($sig.SignerCertificate.Subject) SHA256 $((Get-FileHash $path).Hash)"
}
"PASS offline payloads, Microsoft signatures, container integrity, build utility excluded"
Copy-Item -LiteralPath "$out/Path" -Destination "$out/msi-app.exe"
foreach ($name in 'thalas.exe','msi-app.exe') {
  $exe = Get-Item -LiteralPath (Join-Path $out $name)
  if ($exe.VersionInfo.ProductVersion -ne $version) { throw "Wrong binary version for $name" }
  $process = Start-Process -FilePath $exe.FullName -ArgumentList '--smoke-test' -WindowStyle Hidden -PassThru -Wait
  if ($process.ExitCode -ne 0) { throw "WebView2 setup failed for $name with code $($process.ExitCode)" }
  "PASS $name $version loaded setup and connected to local API"
}
