# Read-only checks for the extracted M8 kit. Run with 64-bit PowerShell.
$ErrorActionPreference = 'Stop'
$expected = @{
 'Thalas_0.1.0_x64_en-US.msi' = '796AF362E86DF34F2A66B1D4F8B26C2A45459742B38C0E29AB6DFE480930FDC1'
 'Thalas_0.1.0_x64-setup.exe' = 'F16B1C2A579D4BE0DAB24BD8D7BCB33C0D9A5F345F4C0B51CBA057F0AAFEBE25'
 'target/preview/Thalas-M8.exe' = '48FDE949D7B701629D77C44FB478CA5386C4081EE6ABCD1A3C2E08F332ED015D'
 'scripts/seed-demo.mjs' = 'DA029CBD16DA5398CDDD7ACB70699A2CB0833B5E98073CAC0ADA2E56D53EC1E4'
}
foreach ($file in $expected.Keys) {
    $path = Join-Path $PSScriptRoot $file
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $expected[$file]) {
        throw "Unexpected file contents in $file"
    }
    "PASS SHA256 $file"
}
if (![Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell' }
$issues = @()
try {
    $os = Get-CimInstance Win32_OperatingSystem
    $ram = [Math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
    "$($os.Caption) build $($os.BuildNumber), $ram GiB visible"
    if ($os.ProductType -ne 1 -or $os.Version -notlike '10.*' -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
        $issues += 'Expected Windows 10 or 11 x64'
    }
} catch { $issues += 'Unable to confirm Windows version and memory' }
try {
    if ([Net.NetworkInformation.NetworkInterface]::GetIsNetworkAvailable()) {
        $issues += 'An active network interface was detected'
    }
} catch { $issues += 'Unable to check connectivity' }
$client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
foreach ($base in 'HKLM:\SOFTWARE\WOW6432Node','HKLM:\SOFTWARE','HKCU:\SOFTWARE') {
    $path = Join-Path $base $client
    if (Test-Path -LiteralPath $path) {
        $issues += "Existing WebView2 registration in $base"
    }
}
if ($issues.Count) {
    $issues | ForEach-Object { "HOLD - $_" }
    throw 'Clean offline prerequisites unconfirmed'
}
'Preliminary checks passed. Confirm VM isolation and clean snapshot separately.'
