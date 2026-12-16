$ErrorActionPreference = 'Stop'
$version = (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
$setup = Get-Item "target/release/bundle/nsis/Thalas Review_${version}_x64-setup.exe"
$out = Join-Path $PWD ('.tools/review-check-' + [guid]::NewGuid())
$zip = 'C:/Program Files/7-Zip/7z.exe'
$control = Get-Content -Raw target/release/nsis/x64/installer.nsi
foreach ($setting in 'PRODUCTNAME "Thalas Review"', 'BUNDLEID "org.thalas.review"', 'INSTALLWEBVIEW2MODE "offlineInstaller"') {
    if (!$control.Contains($setting)) { throw "Missing $setting" }
}
& $zip e $setup.FullName "-o$out" '-r' 'MicrosoftEdgeWebView2RuntimeInstaller.exe' 'thalas.exe' | Out-Null
if ($LASTEXITCODE) { throw 'Extraction failed' }
$runtime = Get-Item "$out/MicrosoftEdgeWebView2RuntimeInstaller.exe"
$signature = Get-AuthenticodeSignature -LiteralPath $runtime.FullName
if ($runtime.Length -lt 100MB -or $signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
    throw 'Invalid offline WebView2 runtime'
}
$app = Get-Item "$out/thalas.exe"
if ($app.VersionInfo.ProductName -ne 'Thalas Review' -or $app.VersionInfo.ProductVersion -ne $version) {
    throw 'Unexpected application edition or version'
}
"PASS Review identifier, executable metadata and Microsoft WebView2 signature"
$process = Start-Process -FilePath $app.FullName -ArgumentList '--smoke-test' -WindowStyle Hidden -PassThru -Wait
if ($process.ExitCode -ne 0) { throw "Review workflow failed with code $($process.ExitCode)" }
"PASS Review setup, district write, patient registration, blood donor, account, expense, NGO donor and staff controls"
"$($setup.Name) $($setup.Length) bytes SHA256 $((Get-FileHash -LiteralPath $setup.FullName).Hash)"
