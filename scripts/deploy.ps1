param(
    [string]$ServerHost = "192.168.0.62",
    [string]$ServerUser = $env:OTIMIZA_SSH_USER,
    [string]$RemoteDir = "~/Otimiza.Ai"
)

$ErrorActionPreference = "Stop"

if (-not $ServerUser) {
    Write-Host "Informe o usuario SSH: .\scripts\deploy.ps1 -ServerUser <usuario> (ou defina `$env:OTIMIZA_SSH_USER)" -ForegroundColor Yellow
    exit 1
}

Write-Host "==> Baixando imagem mais recente do GHCR e atualizando em ${ServerUser}@${ServerHost}:${RemoteDir}..." -ForegroundColor Cyan
$remoteCmd = "cd $RemoteDir && docker compose pull otimiza-ai && docker compose up -d otimiza-ai && docker image prune -f"
ssh "${ServerUser}@${ServerHost}" $remoteCmd
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Deploy concluido! Confira a porta configurada no .env de ${ServerHost}." -ForegroundColor Green
