# 同步主讲机的天津风 TTS 模型到本机（供 phil_video 管线 tts_batch.py 用）。
# 主讲机 IP 会变（DHCP），所以先在局域网里搜寻：扫网段 22 端口，逐个试探 SSH 标记目录
# E:\code\python-tools\ptools\tts\amatsukaze_ckpt，谁有谁就是主讲机；找到后顺手把
# ~/.ssh/config 里 Host workspace 的 HostName 改成新 IP，以后 ssh/scp workspace 继续可用。
#
# 用法：右键「使用 PowerShell 运行」或经 sync-tts-models.cmd 调起。
# 兼容 Windows PowerShell 5.1（不用 PS7 语法）。
param(
  [string]$RemoteUser = "Administrator",
  [int]$SshPort = 22,
  [string]$Key = "$env:USERPROFILE\.ssh\id_ed25519"
)
# PS5.1 会把原生命令的 stderr 行升级成错误记录（EAP=Stop 时直接终止脚本），
# 所以全局放宽，关键步骤用 $LASTEXITCODE 显式判断
$ErrorActionPreference = "Continue"

function Get-LanSubnets {
  # 默认路由网卡的 IPv4 /24 网段列表（多网卡全扫）
  $subnets = @()
  try {
    $routes = Get-NetRoute -DestinationPrefix "0.0.0.0/0" -ErrorAction Stop | Sort-Object RouteMetric
    foreach ($r in $routes) {
      $ip = Get-NetIPAddress -InterfaceIndex $r.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike "169.254.*" -and $_.IPAddress -notlike "127.*" } | Select-Object -First 1
      if ($ip) { $subnets += ($ip.IPAddress -replace "\.\d+$", ".0") }
    }
  } catch {}
  if (-not $subnets) {
    # 兜底：解析 ipconfig 的 IPv4 行
    (ipconfig | Select-String "IPv4").ToString() -replace ".*:\s*", "" | ForEach-Object {
      if ($_ -notlike "169.254.*") { $subnets += ($_ -replace "\.\d+$", ".0") }
    }
  }
  $subnets | Select-Object -Unique
}

function Find-SshHosts([string[]]$Subnets, [int]$Port) {
  # 并发 TCP 扫描（runspace 池，Windows PowerShell 5.1 没有 -Parallel）
  $pool = [runspacefactory]::CreateRunspacePool(1, 64)
  $pool.Open()
  $probe = {
    param($ip, $port, $timeoutMs)
    $c = New-Object Net.Sockets.TcpClient
    try {
      $t = $c.BeginConnect($ip, $port, $null, $null)
      if ($t.AsyncWaitHandle.WaitOne($timeoutMs) -and $c.Connected) { return $ip }
    } catch {} finally { $c.Close() }
  }
  $targets = @()
  foreach ($s in $Subnets) { $base = $s -replace "\.0$", ""; 1..254 | ForEach-Object { $targets += "$base.$_" } }
  $jobs = @()
  foreach ($ip in $targets) {
    $ps = [powershell]::Create(); $ps.RunspacePool = $pool
    [void]$ps.AddScript($probe.ToString()).AddArgument($ip).AddArgument($Port).AddArgument(400)
    $jobs += @{ Pipe = $ps; Handle = $ps.BeginInvoke() }
  }
  $live = @()
  foreach ($j in $jobs) { $out = $j.Pipe.EndInvoke($j.Handle); if ($out) { $live += $out }; $j.Pipe.Dispose() }
  $pool.Close()
  $live
}

function Test-MainMachine([string]$Ip) {
  # 标记：amatsukaze_ckpt 挂在 E:\code\python-tools 下。别嵌套 cmd /c + if exist（多层引号在
  # PS→cmd→ssh→远端 cmd 里会被吃掉），直接 dir 靠退出码+输出判断；连接失败时退出码非 0。
  $out = ssh -i $Key -o BatchMode=yes -o ConnectTimeout=4 -o StrictHostKeyChecking=accept-new -o LogLevel=ERROR -p $SshPort "$RemoteUser@$Ip" "dir /b E:\code\python-tools\ptools\tts\amatsukaze_ckpt" 2>&1
  $text = ($out | ForEach-Object { "$_" }) -join "`n"
  ($LASTEXITCODE -eq 0) -and ($text -match "amatsukaze")
}

function Update-SshConfig([string]$Ip) {
  $cfg = "$env:USERPROFILE\.ssh\config"
  Copy-Item $cfg "$cfg.bak-sync" -Force
  $text = [IO.File]::ReadAllText($cfg)
  $updated = [regex]::Replace($text, "(?ms)(Host\s+workspace\b.*?)HostName\s+\S+", "`$1HostName $Ip")
  # 不用 Set-Content -Encoding UTF8：PS5.1 会写 BOM，ssh 不认带 BOM 的 config
  [IO.File]::WriteAllText($cfg, $updated)
  Write-Host "已把 ~/.ssh/config 的 Host workspace 指向 $Ip（备份在 config.bak-sync）"
}

Write-Host "=== 1) 搜寻主讲机（扫描网段 22 端口）==="
$subnets = Get-LanSubnets
if (-not $subnets) { Write-Host "拿不到本机网段，请手工指定 IP 后改脚本参数"; exit 1 }
Write-Host ("扫描网段：" + ($subnets -join ", "))
$live = Find-SshHosts $subnets $SshPort
if (-not $live) { Write-Host "网段里没有开着 22 端口的主机——主讲机没开机或 SSH 服务没起。"; exit 1 }
Write-Host ("SSH 在线：" + ($live -join ", "))

$main = $null
foreach ($ip in $live) { if (Test-MainMachine $ip) { $main = $ip; break } }
if (-not $main) { Write-Host "在线主机里没有标记目录（E:\code\python-tools）——主讲机不在这些里面。"; exit 1 }
Write-Host "=== 找到主讲机：$main ==="
Update-SshConfig $main

Write-Host "=== 2) 天津风 GPT ckpt（只拷管线用到的 e10）==="
New-Item -ItemType Directory -Force -Path "E:\code\code\python-tools\ptools\tts\amatsukaze_ckpt\e10" | Out-Null
scp -i $Key -o StrictHostKeyChecking=accept-new -o LogLevel=ERROR "workspace:E:/code/python-tools/ptools/tts/amatsukaze_ckpt/e10/amatsukaze-e10.ckpt" "E:/code/code/python-tools/ptools/tts/amatsukaze_ckpt/e10/"
if ($LASTEXITCODE -ne 0) { Write-Host "ckpt 拷贝失败（退出码 $LASTEXITCODE），检查主讲机路径后重跑"; exit 1 }

Write-Host "=== 3) SoVITS 权重与推理缓存（~/.cache/gsv 整目录，约 2GB）==="
scp -i $Key -o StrictHostKeyChecking=accept-new -o LogLevel=ERROR -r "workspace:C:/Users/Administrator/.cache/gsv" "$env:USERPROFILE/.cache/"
if ($LASTEXITCODE -ne 0) { Write-Host "SoVITS 权重拷贝失败（退出码 $LASTEXITCODE），检查主讲机路径后重跑"; exit 1 }

Write-Host "=== 4) 参考音频核对（仓库里已有，缺了再补）==="
scp -i $Key -o StrictHostKeyChecking=accept-new -o LogLevel=ERROR "workspace:E:/code/python-tools/ptools/tts/181-Intro.mp3" "workspace:E:/code/python-tools/ptools/tts/181-Sec1.mp3" "E:/code/code/python-tools/ptools/tts/"
if ($LASTEXITCODE -ne 0) { Write-Host "参考音频缺失或拷贝失败，不影响管线（可后补）" }

Write-Host ""
Write-Host "=== 模型拷完了，还差 Python 环境（手工）==="
Write-Host "1. 装 Python 3.12（本机只有 3.10）"
Write-Host "2. 装 torch(CUDA 版)、gsv-tts-lite、soundfile、numpy；gsv-tts-lite 来源查主讲机："
Write-Host "   ssh workspace `"%LOCALAPPDATA%\Programs\Python\Python312\Scripts\pip.exe`" show gsv-tts-lite"
Write-Host "3. 新课 tts_batch.py 的 TTS_DIR/GPT 改成本机路径 E:\code\code\python-tools\ptools\tts\..."
Write-Host "4. 验证：python tts_batch.py 1   （先合第 1 章试音）"
