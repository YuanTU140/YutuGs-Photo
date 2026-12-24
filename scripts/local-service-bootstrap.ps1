param(
  [Parameter(Mandatory=$true)][ValidateSet("packaging-audit-service","local-ai-service")][string]$ServiceName,
  [Parameter(Mandatory=$true)][string]$ServiceSource,
  [Parameter(Mandatory=$true)][int]$Port
)
$ErrorActionPreference = "Stop"
$root = Join-Path $env:LOCALAPPDATA "YutuGs"
$runtime = Join-Path $root "runtime\Python311"
$python = Join-Path $runtime "python.exe"
$serviceRoot = Join-Path $root ("services\" + $ServiceName)
$logRoot = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $root,$logRoot,$serviceRoot | Out-Null
$log = Join-Path $logRoot ($ServiceName + ".log")
Start-Transcript -Path $log -Append | Out-Null
try {
  $lockPath = Join-Path $root "python-runtime.lock"
  $lock = $null
  for ($i=0; $i -lt 600 -and $null -eq $lock; $i++) {
    try { $lock = [System.IO.File]::Open($lockPath,[System.IO.FileMode]::OpenOrCreate,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::None) }
    catch { Start-Sleep -Seconds 2 }
  }
  if ($null -eq $lock) { throw "等待 Python 运行环境初始化锁超时。" }
  try {
    if (!(Test-Path $python)) {
      $installer = Join-Path $env:TEMP "yutugs-python-3.11.9-amd64.exe"
      if (!(Test-Path $installer)) {
        Write-Output "正在下载 Python 3.11.9 运行环境..."
        Invoke-WebRequest "https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe" -OutFile $installer
      }
      Write-Output "正在安装独立 Python 运行环境..."
      $installerArgs = '/quiet InstallAllUsers=0 Include_launcher=0 Include_pip=1 Include_test=0 PrependPath=0 TargetDir="' + $runtime + '"'
      $p = Start-Process -FilePath $installer -ArgumentList $installerArgs -Wait -PassThru
      if ($p.ExitCode -ne 0 -or !(Test-Path $python)) { throw "Python 安装失败，退出代码：$($p.ExitCode)" }
    }
  } finally { $lock.Dispose() }

  Get-ChildItem -LiteralPath $ServiceSource -Force | Where-Object { $_.Name -notin @(".venv","models","weights","__pycache__","config.json") } | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $serviceRoot -Recurse -Force
  }
  $venvPython = Join-Path $serviceRoot ".venv\Scripts\python.exe"
  if (!(Test-Path $venvPython)) {
    Write-Output "正在创建 $ServiceName Python 虚拟环境..."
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
  $hash = (($requirementsFiles | Get-FileHash -Algorithm SHA256 | ForEach-Object { $_.Hash }) -join "")
  $stamp = Join-Path $serviceRoot ".dependencies-$hash"
  if (!(Test-Path $stamp)) {
    Write-Output "正在安装 $ServiceName 运行依赖，首次安装可能需要较长时间..."
    & $venvPython -m pip install --disable-pip-version-check --upgrade pip
    if ($LASTEXITCODE -ne 0) { throw "升级 pip 失败。" }
    if ($ServiceName -eq "local-ai-service") {
      Write-Output "正在安装 CPU 兼容版 PyTorch。NVIDIA CUDA 专用环境可后续单独优化。"
      & $venvPython -m pip install --disable-pip-version-check --index-url https://download.pytorch.org/whl/cpu "torch>=2.6.0" "torchvision>=0.21.0"
      if ($LASTEXITCODE -ne 0) { throw "安装 PyTorch 失败。" }
    }
    & $venvPython -m pip install --disable-pip-version-check -r $requirements
    if ($LASTEXITCODE -ne 0) { throw "安装 $ServiceName 依赖失败。" }
    if ($ServiceName -eq "packaging-audit-service" -and (Test-Path (Join-Path $serviceRoot "requirements-ocr.txt"))) {
      Write-Output "正在安装包装审核 OCR 依赖..."
      & $venvPython -m pip install --disable-pip-version-check -r (Join-Path $serviceRoot "requirements-ocr.txt")
      if ($LASTEXITCODE -ne 0) { Write-Warning "包装审核 OCR 可选依赖安装失败；API 服务仍会启动，但图像文字识别暂不可用。" }
    }
    if ($ServiceName -eq "local-ai-service" -and (Test-Path (Join-Path $serviceRoot "requirements-upscale.txt"))) {
      Write-Output "正在安装可选 RealESRGAN 超清放大依赖..."
      & $venvPython -m pip install --disable-pip-version-check -r (Join-Path $serviceRoot "requirements-upscale.txt")
      if ($LASTEXITCODE -ne 0) { Write-Warning "RealESRGAN 可选依赖安装失败，其他 AI 功能仍可使用。" }
    }
    Get-ChildItem -Path $serviceRoot -Filter ".dependencies-*" -File | Remove-Item -Force
    New-Item -ItemType File -Path $stamp -Force | Out-Null
  }
  Write-Output "$ServiceName 依赖已就绪，正在监听 127.0.0.1:$Port"
  Set-Location $serviceRoot
  & $venvPython -m uvicorn app:app --host 127.0.0.1 --port $Port
  if ($LASTEXITCODE -ne 0) { throw "$ServiceName 服务已退出，代码：$LASTEXITCODE" }
} catch {
  Write-Error $_
  exit 1
} finally {
  Stop-Transcript | Out-Null
}