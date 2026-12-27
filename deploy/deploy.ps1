# MinePage 一键启动（Windows）
#
#   双击 deploy\一键启动.cmd，或者在本目录跑：
#     powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1
#     powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Down
#     powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Logs
#     powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Reset   # 清空数据库！
param(
  [switch]$Down,
  [switch]$Reset,
  [switch]$Logs
)

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $Root

$EnvFile = Join-Path $Root '.env'
$Template = Join-Path $Root 'deploy\env.example'

function Say([string]$msg) { Write-Host "[deploy] $msg" -ForegroundColor Cyan }
function Warn([string]$msg) { Write-Host "[deploy] $msg" -ForegroundColor Yellow }
function Die([string]$msg) { Write-Host "[deploy] $msg" -ForegroundColor Red; exit 1 }

function New-RandomHex([int]$bytes) {
  $buf = New-Object byte[] $bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buf)
  $rng.Dispose()
  return (($buf | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Get-EnvValue([string]$key) {
  if (-not (Test-Path $EnvFile)) { return '' }
  $line = Select-String -Path $EnvFile -Pattern "^$key=" -SimpleMatch:$false | Select-Object -First 1
  if (-not $line) { return '' }
  return ($line.Line -split '=', 2)[1].Trim()
}

function Invoke-Compose([string[]]$ComposeArgs) {
  & docker compose @ComposeArgs
  if ($LASTEXITCODE -ne 0) { Die "docker compose $($ComposeArgs -join ' ') 失败（退出码 $LASTEXITCODE）" }
}

# ---------------------------------------------------------------- 前置检查
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Die @"
没有检测到 Docker。
  Windows：装 Docker Desktop（https://www.docker.com/products/docker-desktop/），
           安装时勾选 WSL2 后端，装完启动它，等托盘图标变绿再运行本脚本。
"@
}
& docker info *> $null
if ($LASTEXITCODE -ne 0) { Die 'Docker 没有运行，请先启动 Docker Desktop。' }
& docker compose version *> $null
if ($LASTEXITCODE -ne 0) { Die '需要 Docker Compose v2（docker compose 子命令）。升级 Docker Desktop 即可。' }

# ---------------------------------------------------------------- 子命令
if ($Down)  { Invoke-Compose @('down'); Say '已停止。数据还在卷里，下次启动会接着用。'; exit 0 }
if ($Logs)  { & docker compose logs -f app; exit 0 }
if ($Reset) {
  Warn '这会删除数据库卷里的全部数据！5 秒内 Ctrl+C 可取消。'
  Start-Sleep -Seconds 5
  Invoke-Compose @('down', '-v')
  Say '已停止并清空数据卷。'
  exit 0
}

# ---------------------------------------------------------------- 1. 准备 .env
if (-not (Test-Path $EnvFile)) {
  if (-not (Test-Path $Template)) { Die '缺少 deploy\env.example，无法生成 .env。' }
  Copy-Item $Template $EnvFile
  Say '已生成 .env'
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$content = [System.IO.File]::ReadAllText($EnvFile)
$generatedModelSecret = $false
foreach ($key in @('MYSQL_ROOT_PASSWORD', 'MYSQL_PASSWORD', 'ADMIN_PASSWORD', 'MODEL_SECRET')) {
  if ($content -match "(?m)^$key=CHANGE_ME") {
    $value = New-RandomHex 16
    if ($key -eq 'MODEL_SECRET' -and $env:MODEL_SECRET) { $value = $env:MODEL_SECRET }
    if ($key -eq 'MODEL_SECRET' -and -not $env:MODEL_SECRET) { $generatedModelSecret = $true }
    if ($key -eq 'ADMIN_PASSWORD' -and $env:ADMIN_PASSWORD) { $value = $env:ADMIN_PASSWORD }
    $content = [regex]::Replace($content, "(?m)^$key=CHANGE_ME.*$", "$key=$value")
    Say "生成 $key"
  }
}
[System.IO.File]::WriteAllText($EnvFile, $content, $utf8NoBom)

$demoDump = @(Get-ChildItem -Path (Join-Path $Root 'deploy\initdb') -Filter '*.sql*' -ErrorAction SilentlyContinue)
if ($generatedModelSecret -and $demoDump.Count -gt 0) {
  Warn '检测到演示数据，但 .env 里的 MODEL_SECRET 是随机生成的。'
  Warn '库里的模型 key 将解不开（agent 会提示没有 API Key）。'
  Warn '正确用法：出包时把配套的 MODEL_SECRET 一起写进 .env，或删掉 deploy\initdb\*.sql.gz 用空库。'
}

# 宿主 3000 端口被占用时：$env:APP_PORT=13000; deploy.ps1
if ($env:APP_PORT) {
  $current = Get-EnvValue 'APP_PORT'
  if ($current -ne $env:APP_PORT) {
    $content = [System.IO.File]::ReadAllText($EnvFile)
    $content = [regex]::Replace($content, '(?m)^APP_PORT=.*$', "APP_PORT=$($env:APP_PORT)")
    [System.IO.File]::WriteAllText($EnvFile, $content, $utf8NoBom)
    Say "使用 APP_PORT=$($env:APP_PORT)"
  }
}

$appPort = Get-EnvValue 'APP_PORT'
if (-not $appPort) { $appPort = '3000' }
$imageTag = Get-EnvValue 'IMAGE_TAG'
if (-not $imageTag) { $imageTag = 'dev' }

# ---------------------------------------------------------------- 2. 起容器
$tars = @(Get-ChildItem -Path $Root -Filter 'minepage-image*.tar.gz' -ErrorAction SilentlyContinue) +
        @(Get-ChildItem -Path (Join-Path $Root 'deploy') -Filter 'minepage-image*.tar.gz' -ErrorAction SilentlyContinue)
& docker image inspect "minepage:$imageTag" *> $null
$hasImage = ($LASTEXITCODE -eq 0)

if (-not $hasImage -and $tars.Count -gt 0) {
  Say "从 $($tars[0].Name) 载入镜像（离线包，不用联网）"
  & docker load -i $tars[0].FullName
  if ($LASTEXITCODE -ne 0) { Die '镜像载入失败。' }
  & docker image inspect "minepage:$imageTag" *> $null
  $hasImage = ($LASTEXITCODE -eq 0)
}

if ($hasImage -and -not $env:FORCE_BUILD) {
  Say "使用已有镜像 minepage:$imageTag"
  Invoke-Compose @('up', '-d', '--no-build')
} else {
  Say '构建镜像（首次约 1-3 分钟，需要联网拉依赖）'
  Invoke-Compose @('up', '-d', '--build')
}

# ---------------------------------------------------------------- 3. 等健康
Say '等待服务就绪（首次启动要建表 + 导入演示数据，约 1-2 分钟）'
$url = "http://127.0.0.1:$appPort/healthz"
$healthy = $false
for ($i = 0; $i -lt 120; $i++) {
  try {
    $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
    if ($resp.StatusCode -eq 200) { $healthy = $true; break }
  } catch { }
  Start-Sleep -Seconds 2
}

if (-not $healthy) {
  Warn '4 分钟内没等到健康状态，最后 60 行日志如下：'
  & docker compose logs --tail 60 app
  Die '启动失败。上面就是原因（最常见：端口被占用 / 数据库口令不对）。'
}

# ---------------------------------------------------------------- 4. 汇报
$adminUser = Get-EnvValue 'ADMIN_USERNAME'
if (-not $adminUser) { $adminUser = 'admin' }
$adminPass = Get-EnvValue 'ADMIN_PASSWORD'

Write-Host ''
Write-Host '  MinePage 已经跑起来了：' -ForegroundColor Green
Write-Host ''
Write-Host "    网址      http://localhost:$appPort"
Write-Host "    管理后台  http://localhost:$appPort/admin"
Write-Host "    管理员    $adminUser / $adminPass"
Write-Host ''
Write-Host '  常用命令：'
Write-Host '    deploy\一键启动.cmd        再运行一次就是「确认状态」'
Write-Host '    docker compose logs -f app 看日志（没配 SMTP 时验证码打印在这里）'
Write-Host '    deploy\deploy.ps1 -Down    停止（数据保留）'
Write-Host '    deploy\deploy.ps1 -Reset   停止并清空数据'
Write-Host ''
