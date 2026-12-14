param(
    [string]$ServerHost = "192.168.0.62",
    [string]$ServerUser = $env:OTIMIZA_SSH_USER,
    [string]$RemoteDir = "~/Otimiza.Ai",
    [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"

if (-not $ServerUser) {
    Write-Host "Informe o usuario SSH: .\scripts\deploy.ps1 -ServerUser <usuario> (ou defina `$env:OTIMIZA_SSH_USER)" -ForegroundColor Yellow
    exit 1
}

Write-Host "==> 1/2 Enviando commits para o Git ($Branch)..." -ForegroundColor Cyan
git push origin $Branch
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 2/2 Atualizando e reconstruindo container em ${ServerUser}@${ServerHost}:${RemoteDir}..." -ForegroundColor Cyan
$remoteCmd = "cd $RemoteDir && git pull --ff-only origin $Branch && docker compose up -d --build && docker image prune -f"
ssh "${ServerUser}@${ServerHost}" $remoteCmd
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Deploy concluido! Acesse: http://${ServerHost}:3000/radar" -ForegroundColor Green
