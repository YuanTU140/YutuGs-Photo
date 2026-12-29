param(
  [Parameter(Mandatory=$true)][ValidateSet("packaging-audit-service","local-ai-service","local-print-service")][string]$ServiceName,
  [Parameter(Mandatory=$true)][string]$ServiceSource,
  [Parameter(Mandatory=$true)][int]$Port
)
$ErrorActionPreference = "Stop"
$root = Join-Path $env:LOCALAPPDATA "YutuGs"
$runtime = Join-Path $root "runtime\Python311"
$python = Join-Path $runtime "python.exe"
$serviceRoot = Join-Path $root ("services\" + $ServiceName)
$logRoot = Join-Path $root "logs"
$statusRoot = Join-Path $root "status"
$statusFile = Join-Path $statusRoot ($ServiceName + ".json")
New-Item -ItemType Directory -Force -Path $root,$logRoot,$statusRoot,$serviceRoot | Out-Null
$log = Join-Path $logRoot ($ServiceName + ".log")
function Set-ServiceStatus([string]$Stage, [string]$Message, [string]$ErrorMessage = "") {
  $payload = @{ service=$ServiceName; stage=$Stage; message=$Message; error=$ErrorMessage; updatedAt=(Get-Date).ToString("o") } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($statusFile, $payload, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
  Write-Output $Message
}
$transcriptStarted = $false
try {
  Set-ServiceStatus "bootstrap-start" "$ServiceName 初始化程序已启动，正在准备运行环境..."
  try {
    Start-Transcript -Path $log -Append | Out-Null
    $transcriptStarted = $true
  } catch {
    Write-Warning "无法启动 PowerShell transcript：$($_.Exception.Message)"
  }
  Set-ServiceStatus "starting" "$ServiceName 正在启动..."
  $lockPath = Join-Path $root "python-runtime.lock"
  $lock = $null
  Set-ServiceStatus "runtime-lock" "正在准备共享 Python 运行环境..."
  for ($i=0; $i -lt 600 -and $null -eq $lock; $i++) {
    try { $lock = [System.IO.File]::Open($lockPath,[System.IO.FileMode]::OpenOrCreate,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::None) }
    catch { Start-Sleep -Seconds 2 }
  }
  if ($null -eq $lock) { throw "等待 Python 运行环境初始化锁超时。" }
  try {
    if (!(Test-Path $python)) {
      $installer = Join-Path $env:TEMP "yutugs-python-3.11.9-amd64.exe"
      if (!(Test-Path $installer)) {
        Set-ServiceStatus "python-download" "正在下载 Python 3.11.9 运行环境..."
        Invoke-WebRequest "https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe" -OutFile $installer
      }
      Set-ServiceStatus "python-install" "正在安装独立 Python 运行环境..."
      $installerArgs = '/quiet InstallAllUsers=0 Include_launcher=0 Include_pip=1 Include_test=0 PrependPath=0 TargetDir="' + $runtime + '"'
      $p = Start-Process -FilePath $installer -ArgumentList $installerArgs -Wait -PassThru
      if ($p.ExitCode -ne 0 -or !(Test-Path $python)) { throw "Python 安装失败，退出代码：$($p.ExitCode)" }
    }
  } finally { $lock.Dispose() }

  Set-ServiceStatus "python-verify" "正在验证独立 Python 运行环境..."
  & $python --version
  if ($LASTEXITCODE -ne 0) { throw "独立 Python 运行环境验证失败。" }

  Set-ServiceStatus "copy-service" "正在准备 $ServiceName 服务文件..."
  Get-ChildItem -LiteralPath $ServiceSource -Force | Where-Object { $_.Name -notin @(".venv","models","weights","__pycache__","config.json") } | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $serviceRoot -Recurse -Force
  }
  $venvPython = Join-Path $serviceRoot ".venv\Scripts\python.exe"
  if (!(Test-Path $venvPython)) {
    Set-ServiceStatus "venv" "正在创建 $ServiceName Python 虚拟环境..."
    & $python -m venv (Join-Path $serviceRoot ".venv")
    if ($LASTEXITCODE -ne 0) { throw "创建 Python 虚拟环境失败。" }
  }
  $requirements = Join-Path $serviceRoot "requirements.txt"
  $requirementsFiles = @($requirements)
  if ($ServiceName -eq "packaging-audit-service" -and (Test-Path (Join-Path $serviceRoot "requirements-ocr.txt"))) {
    $requirementsFiles += Join-Path $serviceRoot "requirements-ocr.txt"
  }
  if ($ServiceName -eq "local-ai-service" -and (Test-Path (Join-Path $serviceRoot "requirements-upscale.txt"))) {
    $requirementsFiles += Join-Path $serviceRoot "requirements-upscale.txt"
  }
  # Hash each requirements file explicitly; Get-FileHash does not reliably bind piped path strings on Windows PowerShell.
  $hashParts = foreach ($requirementsFile in $requirementsFiles) {
    (Get-FileHash -LiteralPath $requirementsFile -Algorithm SHA256).Hash
  }
  $hash = $hashParts -join ""
  $stamp = Join-Path $serviceRoot ".dependencies-$hash"
  if (!(Test-Path $stamp)) {
    Set-ServiceStatus "dependencies" "正在安装 $ServiceName 运行依赖，首次安装可能需要较长时间..."
    & $venvPython -m pip install --disable-pip-version-check --upgrade pip
    if ($LASTEXITCODE -ne 0) { throw "升级 pip 失败。" }
    if ($ServiceName -eq "local-ai-service") {
      Set-ServiceStatus "pytorch" "正在安装 CPU 兼容版 PyTorch；首次安装可能需要较长时间..."
      & $venvPython -m pip install --disable-pip-version-check --index-url https://download.pytorch.org/whl/cpu "torch>=2.6.0" "torchvision>=0.21.0"
      if ($LASTEXITCODE -ne 0) { throw "安装 PyTorch 失败。" }
    }
    & $venvPython -m pip install --disable-pip-version-check -r $requirements
    if ($LASTEXITCODE -ne 0) { throw "安装 $ServiceName 依赖失败。" }
    if ($ServiceName -eq "packaging-audit-service" -and (Test-Path (Join-Path $serviceRoot "requirements-ocr.txt"))) {
      Set-ServiceStatus "ocr" "正在安装包装审核 OCR 依赖..."
      & $venvPython -m pip install --disable-pip-version-check -r (Join-Path $serviceRoot "requirements-ocr.txt")
      if ($LASTEXITCODE -ne 0) { Write-Warning "包装审核 OCR 可选依赖安装失败；API 服务仍会启动，但图像文字识别暂不可用。" }
    }
    if ($ServiceName -eq "local-ai-service" -and (Test-Path (Join-Path $serviceRoot "requirements-upscale.txt"))) {
      Set-ServiceStatus "upscale-dependencies" "正在安装可选 RealESRGAN 超清放大依赖..."
      & $venvPython -m pip install --disable-pip-version-check -r (Join-Path $serviceRoot "requirements-upscale.txt")
      if ($LASTEXITCODE -ne 0) { Write-Warning "RealESRGAN 可选依赖安装失败，其他 AI 功能仍可使用。" }
    }
    Get-ChildItem -Path $serviceRoot -Filter ".dependencies-*" -File | Remove-Item -Force
    New-Item -ItemType File -Path $stamp -Force | Out-Null
  }
  Set-ServiceStatus "server-start" "$ServiceName 依赖已就绪，正在启动 127.0.0.1:$Port..."
  Set-Location $serviceRoot
  & $venvPython -m uvicorn app:app --host 127.0.0.1 --port $Port
  if ($LASTEXITCODE -ne 0) { throw "$ServiceName 服务已退出，代码：$LASTEXITCODE" }
} catch {
  $failure = $_.Exception.Message
  try { Set-ServiceStatus "failed" "$ServiceName 初始化失败" $failure } catch {}
  Write-Error $_
  exit 1
} finally {
  if ($transcriptStarted) { try { Stop-Transcript | Out-Null } catch {} }
}