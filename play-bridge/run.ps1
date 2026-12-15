# Starts the Eregion Play bridge (Windows PowerShell). Settings are environment variables, see README.md.
#   .\run.ps1          production: needs EREGION_PLAY_TICKET_SECRET and EREGION_PLAY_BRIDGE_SECRET
#   .\run.ps1 --dev    development: also accepts ws://host:port/ws?dev=<lobby>:<seat>:<name>&seats=N
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not $env:XMAGE_LIB) { $env:XMAGE_LIB = "C:\xmage\mage-server\lib" }
if (-not (Test-Path (Join-Path $env:XMAGE_LIB "mage-common-1.4.63.jar"))) {
  Write-Error "XMAGE_LIB does not point at the XMage server's lib folder: $env:XMAGE_LIB"
  exit 2
}
if (-not (Test-Path "target\play-bridge.jar")) {
  & .\mvnw.cmd -q -DskipTests "-Dxmage.lib=$env:XMAGE_LIB" package
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
$cp = "target\play-bridge.jar;target\lib\*;$env:XMAGE_LIB\*"
& java --add-opens java.base/java.io=ALL-UNNAMED "-Djava.awt.headless=true" -cp $cp io.eregion.play.bridge.Main @args
exit $LASTEXITCODE
