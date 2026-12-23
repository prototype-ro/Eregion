# Runs a Cloudflare quick tunnel to the Eregion Play bridge on this Windows PC, with cloudflared installed on Windows
# itself (winget install --id Cloudflare.cloudflared). See play-bridge/README.md, "Behind a Cloudflare quick tunnel".
# If you can, use docker-compose.tunnel.yml instead: cloudflared then runs in Docker next to the bridge and needs none
# of this.
#
#   .\start-tunnel.ps1
#       Starts cloudflared with its metrics server on port 20241 and keeps it running (it is started again when it
#       stops). The bridge reads the address from http://host.docker.internal:20241/quicktunnel by itself: set
#       EREGION_PLAY_TUNNEL_METRICS=http://host.docker.internal:20241 in the bridge's environment once. No restarts.
#
#   .\start-tunnel.ps1 -RestartBridge
#       For a bridge that cannot reach cloudflared's metrics: reads the address cloudflared prints, writes it to
#       tunnel.env in the compose folder (EREGION_PLAY_PUBLIC_URL=https://...) and recreates the bridge container so
#       it picks it up. The bridge service must list tunnel.env under env_file. A game in progress is lost when the
#       bridge is recreated, so this mode is the fallback, not the default.
#
# If PowerShell refuses to run the script: powershell -ExecutionPolicy Bypass -File .\start-tunnel.ps1
param(
  [int]$BridgePort = 8787,
  [int]$MetricsPort = 20241,
  [switch]$RestartBridge,
  [string]$ComposeDir = "C:\eregion-server\play",
  [string]$BridgeService = "bridge"
)
$ErrorActionPreference = "Stop"

if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Write-Error "cloudflared is not installed: winget install --id Cloudflare.cloudflared"
  exit 2
}

# The metrics server listens on every interface so the bridge's container can reach it through host.docker.internal;
# it tells nothing secret (the tunnel's public name and counters).
$cfArgs = @("tunnel", "--no-autoupdate", "--metrics", "0.0.0.0:$MetricsPort", "--url", "http://localhost:$BridgePort")
$logDir = Join-Path $PSScriptRoot "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$quickTunnel = 'https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com'

while ($true) {
  $log = Join-Path $logDir "cloudflared.log"
  $out = Join-Path $logDir "cloudflared.out.log"
  Remove-Item $log, $out -ErrorAction SilentlyContinue
  Write-Host "[tunnel] starting cloudflared to http://localhost:$BridgePort (metrics on port $MetricsPort)"
  $cf = Start-Process -FilePath "cloudflared" -ArgumentList $cfArgs -NoNewWindow -PassThru `
    -RedirectStandardError $log -RedirectStandardOutput $out

  # cloudflared prints its address in a box on stderr once the tunnel is made; it may take a few seconds.
  $url = $null
  for ($i = 0; $i -lt 60 -and -not $cf.HasExited -and -not $url; $i++) {
    Start-Sleep -Seconds 1
    if (Test-Path $log) {
      $found = Select-String -Path $log -Pattern $quickTunnel -AllMatches | Select-Object -First 1
      if ($found) { $url = $found.Matches[0].Value }
    }
  }
  if ($url) {
    Write-Host "[tunnel] public address: $url"
    if ($RestartBridge) {
      Set-Content -Path (Join-Path $ComposeDir "tunnel.env") -Value "EREGION_PLAY_PUBLIC_URL=$url" -Encoding ascii
      Push-Location $ComposeDir
      try {
        docker compose up -d --force-recreate $BridgeService
      } finally {
        Pop-Location
      }
      Write-Host "[tunnel] bridge recreated with EREGION_PLAY_PUBLIC_URL=$url; it announces it to the API on start"
    } else {
      Write-Host "[tunnel] the bridge reads this from http://host.docker.internal:$MetricsPort/quicktunnel and announces it"
    }
  } elseif (-not $cf.HasExited) {
    Write-Warning "[tunnel] no trycloudflare.com address after 60 seconds; see $log"
  }

  $cf.WaitForExit()
  Write-Warning "[tunnel] cloudflared stopped (exit $($cf.ExitCode)); starting it again in 10 seconds. Ctrl+C to quit."
  Start-Sleep -Seconds 10
}
