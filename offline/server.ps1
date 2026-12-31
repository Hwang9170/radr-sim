# RADR 로컬 서버 — 인터넷이 없는 독립망에서 시뮬레이터·안내 페이지·유지보수 도구를 제공합니다.
# Windows에 기본으로 들어 있는 PowerShell 5.1만 사용합니다 (별도 설치 없음).
#
#   이 PC에서만:            powershell -ExecutionPolicy Bypass -File server.ps1
#   같은 망의 다른 PC에도:   (관리자) powershell -ExecutionPolicy Bypass -File server.ps1 -Lan
#
# 저장(유지보수 도구의 「저장」)은 기본적으로 서버 PC 자신에서만 허용합니다. 다른 PC에서도
# 편집·저장하게 하려면 -AllowRemoteEdit 를 붙입니다.
param(
  [int]$Port = 8080,
  [switch]$Lan,
  [switch]$AllowRemoteEdit,
  [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'

# site folder: next to this script (offline package) or ../docs (inside the repository)
$Root = Join-Path $PSScriptRoot 'docs'
if (-not (Test-Path $Root)) { $Root = Join-Path (Split-Path $PSScriptRoot -Parent) 'docs' }
$Root = (Resolve-Path $Root).Path
$Scenario = Join-Path $Root 'sim\scenario.json'
$HistDir = Join-Path $Root 'sim\history'
$ModelDir = Join-Path $Root 'sim\models'
# test results stay outside the site folder, so they can never be downloaded as a file
$ResultsDir = Join-Path $PSScriptRoot 'results'
$ResultsFile = Join-Path $ResultsDir 'results.jsonl'
$Utf8 = New-Object System.Text.UTF8Encoding $false

$Types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.svg' = 'image/svg+xml'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.ico' = 'image/x-icon'; '.woff2' = 'font/woff2'
  '.glb' = 'model/gltf-binary'; '.gltf' = 'model/gltf+json'; '.bin' = 'application/octet-stream'
  '.md' = 'text/markdown; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'
}

function Send($ctx, [int]$code, [byte[]]$bytes, [string]$type) {
  $res = $ctx.Response
  $res.StatusCode = $code
  $res.ContentType = $type
  $res.Headers['Cache-Control'] = 'no-store'
  $res.ContentLength64 = $bytes.Length
  if ($ctx.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
  $res.OutputStream.Close()
}
function SendText($ctx, [int]$code, [string]$text, [string]$type = 'text/plain; charset=utf-8') { Send $ctx $code ($Utf8.GetBytes($text)) $type }
function SendJson($ctx, [int]$code, [string]$json) { SendText $ctx $code $json 'application/json; charset=utf-8' }
function JsonStr([string]$s) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  foreach ($ch in $s.ToCharArray()) {
    switch ($ch) {
      '"' { [void]$sb.Append('\"') } '\' { [void]$sb.Append('\\') }
      "`n" { [void]$sb.Append('\n') } "`r" { [void]$sb.Append('\r') } "`t" { [void]$sb.Append('\t') }
      default { if ([int]$ch -lt 32) { [void]$sb.Append(('\u{0:x4}' -f [int]$ch)) } else { [void]$sb.Append($ch) } }
    }
  }
  [void]$sb.Append('"')
  $sb.ToString()
}
function ReadBody($req) {
  $ms = New-Object System.IO.MemoryStream
  $req.InputStream.CopyTo($ms)
  $ms.ToArray()
}
function IsLocal($req) { [System.Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address) }
function Stamp { (Get-Date).ToString('yyyyMMdd-HHmmss') }
function AddHistory([string]$text, [string]$message) {
  if (-not (Test-Path $HistDir)) { New-Item -ItemType Directory -Path $HistDir | Out-Null }
  $file = (Stamp) + '.json'
  $n = 1
  while (Test-Path (Join-Path $HistDir $file)) { $file = (Stamp) + "-$n.json"; $n++ }
  [System.IO.File]::WriteAllText((Join-Path $HistDir $file), $text, $Utf8)
  $line = '{"file":' + (JsonStr $file) + ',"time":' + (JsonStr ((Get-Date).ToString('o'))) + ',"message":' + (JsonStr $message) + '}'
  [System.IO.File]::AppendAllText((Join-Path $HistDir 'log.jsonl'), $line + "`n", $Utf8)
  $file
}

function Handle($ctx) {
  $req = $ctx.Request
  $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)

  # ---- API used by the maintenance tool ----
  if ($path -eq '/api/local') {
    $canSave = ($AllowRemoteEdit -or (IsLocal $req))
    SendJson $ctx 200 ('{"ok":true,"name":"RADR 로컬 서버","canSave":' + $canSave.ToString().ToLower() + ',"host":' + (JsonStr $env:COMPUTERNAME) + '}')
    return
  }
  # ---- test results: trainees submit, only the instructor (server PC) can read ----
  if ($path -eq '/api/results' -and $req.HttpMethod -eq 'POST') {
    $bytes = ReadBody $req
    if ($bytes.Length -gt 262144) { SendJson $ctx 413 '{"error":"너무 큽니다"}'; return }
    $text = $Utf8.GetString($bytes).Trim()
    try { $obj = $text | ConvertFrom-Json } catch { SendJson $ctx 400 '{"error":"JSON 형식이 아닙니다"}'; return }
    if (-not $obj.name -or -not $obj.set) { SendJson $ctx 400 '{"error":"이름과 평가 종류가 필요합니다"}'; return }
    if (-not $text.StartsWith('{')) { SendJson $ctx 400 '{"error":"형식 오류"}'; return }
    if (-not (Test-Path $ResultsDir)) { New-Item -ItemType Directory -Path $ResultsDir | Out-Null }
    $line = '{"received":' + (JsonStr ((Get-Date).ToString('o'))) + ',"ip":' + (JsonStr $req.RemoteEndPoint.Address.ToString()) + ',' + $text.Substring(1).Replace("`r", ' ').Replace("`n", ' ')
    [System.IO.File]::AppendAllText($ResultsFile, $line + "`n", $Utf8)
    Write-Host ("  결과 제출: {0} · {1} {2}점" -f $obj.name, $obj.setName, $obj.score)
    SendJson $ctx 200 '{"ok":true}'
    return
  }
  if ($path -eq '/api/results' -and $req.HttpMethod -eq 'GET') {
    if (-not ($AllowRemoteEdit -or (IsLocal $req))) { SendJson $ctx 403 '{"error":"평가 결과는 서버(교관) PC에서만 볼 수 있습니다"}'; return }
    $lines = @()
    if (Test-Path $ResultsFile) { $lines = @([System.IO.File]::ReadAllLines($ResultsFile, $Utf8) | Where-Object { $_.Trim() }) }
    SendJson $ctx 200 ('[' + ($lines -join ',') + ']')
    return
  }
  if ($path -eq '/api/results/archive' -and $req.HttpMethod -eq 'POST') {
    if (-not ($AllowRemoteEdit -or (IsLocal $req))) { SendJson $ctx 403 '{"error":"서버(교관) PC에서만 할 수 있습니다"}'; return }
    if (-not (Test-Path $ResultsFile)) { SendJson $ctx 200 '{"ok":true,"file":null}'; return }
    $name = 'results-' + (Stamp) + '.jsonl'
    Move-Item -LiteralPath $ResultsFile -Destination (Join-Path $ResultsDir $name)
    SendJson $ctx 200 ('{"ok":true,"file":' + (JsonStr $name) + '}')
    return
  }
  if ($path -eq '/api/history' -and $req.HttpMethod -eq 'GET') {
    $log = Join-Path $HistDir 'log.jsonl'
    $lines = @()
    if (Test-Path $log) { $lines = @([System.IO.File]::ReadAllLines($log, $Utf8) | Where-Object { $_.Trim() }) }
    [array]::Reverse($lines)
    SendJson $ctx 200 ('[' + ($lines -join ',') + ']')
    return
  }
  if ($path -eq '/api/scenario' -and $req.HttpMethod -eq 'PUT') {
    if (-not ($AllowRemoteEdit -or (IsLocal $req))) { SendJson $ctx 403 '{"error":"이 PC에서는 저장할 수 없습니다. 서버 PC에서 편집하세요."}'; return }
    $text = $Utf8.GetString((ReadBody $req))
    try { $obj = $text | ConvertFrom-Json } catch { SendJson $ctx 400 '{"error":"JSON 형식이 아닙니다"}'; return }
    if (-not $obj.phases -or -not $obj.actors) { SendJson $ctx 400 '{"error":"RADR 시나리오가 아닙니다"}'; return }
    $msg = $req.Headers['X-Message']
    if ($msg) { $msg = [System.Uri]::UnescapeDataString($msg) } else { $msg = '시나리오 수정 (유지보수 도구)' }
    # the very first save also keeps the version it replaces, so it can always be restored
    if (-not (Test-Path (Join-Path $HistDir 'log.jsonl')) -and (Test-Path $Scenario)) {
      [void](AddHistory ([System.IO.File]::ReadAllText($Scenario, $Utf8)) '처음 버전 (첫 저장 전)')
    }
    [System.IO.File]::WriteAllText($Scenario, $text, $Utf8)
    $file = AddHistory $text $msg
    Write-Host ("  저장됨: {0}  ({1})" -f $msg, $file)
    SendJson $ctx 200 ('{"ok":true,"file":' + (JsonStr $file) + '}')
    return
  }
  if ($path -like '/api/models/*' -and $req.HttpMethod -eq 'PUT') {
    if (-not ($AllowRemoteEdit -or (IsLocal $req))) { SendJson $ctx 403 '{"error":"이 PC에서는 저장할 수 없습니다"}'; return }
    $name = $path.Substring('/api/models/'.Length)
    if ($name -notmatch '^[A-Za-z0-9._-]+\.(glb|gltf|bin)$') { SendJson $ctx 400 '{"error":"파일 이름은 영문·숫자·._- 만 쓸 수 있습니다"}'; return }
    if (-not (Test-Path $ModelDir)) { New-Item -ItemType Directory -Path $ModelDir | Out-Null }
    [System.IO.File]::WriteAllBytes((Join-Path $ModelDir $name), (ReadBody $req))
    SendJson $ctx 200 '{"ok":true}'
    return
  }
  if ($path.StartsWith('/api/')) { SendJson $ctx 404 '{"error":"없는 기능입니다"}'; return }

  # ---- static files ----
  if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') { SendText $ctx 405 'method not allowed'; return }
  $rel = $path.TrimStart('/').Replace('/', '\')
  $full = [System.IO.Path]::GetFullPath((Join-Path $Root $rel))
  if (-not $full.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) { SendText $ctx 403 'forbidden'; return }
  if (Test-Path -LiteralPath $full -PathType Container) {
    if (-not $path.EndsWith('/')) { $ctx.Response.Redirect($path + '/'); $ctx.Response.Close(); return }
    $full = Join-Path $full 'index.html'
  }
  if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { SendText $ctx 404 'not found'; return }
  $ext = [System.IO.Path]::GetExtension($full).ToLower()
  $type = $Types[$ext]; if (-not $type) { $type = 'application/octet-stream' }
  Send $ctx 200 ([System.IO.File]::ReadAllBytes($full)) $type
}

# ---- start ----
$listener = New-Object System.Net.HttpListener
if ($Lan) { $listener.Prefixes.Add("http://+:$Port/") }
else { $listener.Prefixes.Add("http://localhost:$Port/") }
try { $listener.Start() }
catch {
  Write-Host ''
  if ($Lan) {
    Write-Host '내부망 공유를 시작하지 못했습니다. 「RADR-LAN-SHARE.bat」를 마우스 오른쪽 버튼 → 「관리자 권한으로 실행」 하세요.' -ForegroundColor Yellow
  } else {
    Write-Host "포트 $Port 를 열지 못했습니다. 이미 서버가 켜져 있거나 다른 프로그램이 쓰고 있습니다." -ForegroundColor Yellow
    Write-Host "다른 포트로: powershell -ExecutionPolicy Bypass -File server.ps1 -Port 8090"
  }
  Write-Host ("자세한 오류: " + $_.Exception.Message)
  exit 1
}

$url = "http://localhost:$Port/"
Write-Host ''
Write-Host '  RADR 로컬 서버가 켜졌습니다 (인터넷 연결 필요 없음)' -ForegroundColor Green
Write-Host "  안내 페이지     $url"
Write-Host "  시뮬레이터      ${url}sim/"
Write-Host "  유지보수 도구   ${url}editor/"
Write-Host "  평가 결과(교관) ${url}results/"
if ($Lan) {
  $ips = @([System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) | Where-Object { $_.AddressFamily -eq 'InterNetwork' -and -not [System.Net.IPAddress]::IsLoopback($_) })
  Write-Host ''
  Write-Host '  같은 망의 다른 PC에서는 아래 주소로 접속하세요:' -ForegroundColor Cyan
  foreach ($ip in $ips) { Write-Host "    http://$($ip.IPAddressToString):$Port/" }
  if ($AllowRemoteEdit) { Write-Host '  (다른 PC에서도 유지보수 도구로 저장할 수 있습니다)' } else { Write-Host '  (유지보수 도구의 저장은 이 서버 PC에서만 됩니다)' }
}
Write-Host ''
Write-Host '  이 창을 닫으면 서버가 꺼집니다.' -ForegroundColor DarkGray
Write-Host ''
if (-not $NoBrowser) { Start-Process $url }

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    try { Handle $ctx }
    catch {
      Write-Host ("  오류: " + $_.Exception.Message) -ForegroundColor Red
      try { SendText $ctx 500 'server error' } catch { }
    }
  }
} finally { $listener.Stop() }
