#requires -Version 7.0
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root '.runtime/dev-harness'
$logs = Join-Path $root ('.runtime/start-local/' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
$envFile = Join-Path $root '.env'
$ledger = Join-Path $root '.runtime/harness-state/postgres/data'
$serviceSecrets = Join-Path $runtime 'service-secrets.json'
$sandboxSecret = Join-Path $runtime 'sandbox-secret.txt'
$powershell = (Get-Process -Id $PID).Path
$launcher = Join-Path $PSScriptRoot 'dev-harness.ps1'
$children = @{}
$settings = @{}
Get-Content -LiteralPath $envFile | ForEach-Object {
    if ($_ -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        $settings[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
    }
}

function Get-Setting($name, $default) {
    if ($settings.ContainsKey($name)) { return $settings[$name] }
    $value = [Environment]::GetEnvironmentVariable($name)
    if ($value) { return $value }
    return $default
}

function Start-LocalProcess($name, $script, [string[]]$arguments) {
    $existing = Get-CimInstance Win32_Process -Filter "Name = 'pwsh.exe'" | Where-Object {
        $_.CommandLine -like "*-File `"$script`"*" -or $_.CommandLine -like "*-File $script*"
    } | Where-Object { $script -ne $launcher -or $_.CommandLine -match "-Service\s+$name(?:\s|$)" } |
        Select-Object -First 1
    if ($existing) { return }

    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    $command = @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$script`"") + $arguments
    $children[$name] = Start-Process -FilePath $powershell -ArgumentList $command -WorkingDirectory $root `
        -RedirectStandardOutput (Join-Path $logs "$name.out.log") `
        -RedirectStandardError (Join-Path $logs "$name.err.log") -WindowStyle Hidden -PassThru
    Write-Host "Starting $name..."
}

function Start-HarnessService($name) {
    Start-LocalProcess $name $launcher @('-Service', $name, '-EnvFile', "`"$envFile`"")
}

function Wait-Ready($name, [scriptblock]$probe, [int]$seconds = 180) {
    $deadline = (Get-Date).AddSeconds($seconds)
    do {
        if (& $probe) { Write-Host "$name ready"; return }
        if ($children.ContainsKey($name) -and $children[$name].HasExited) {
            throw "$name exited. See $logs\$name.err.log and $logs\$name.out.log."
        }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    throw "$name did not become ready. Startup logs: $logs"
}

function Get-Health($url, $secretFile, [switch]$gateway) {
    try {
        $headers = @{}
        if ($secretFile) {
            $secret = Get-Content -LiteralPath $secretFile -Raw
            if ($gateway) { $secret = ($secret | ConvertFrom-Json).runtime }
            $headers.Authorization = 'Bearer ' + $secret.Trim()
        }
        Invoke-RestMethod -Uri $url -Headers $headers -TimeoutSec 3 -NoProxy
    } catch { return $null }
}

function Test-HttpStatus($url, [int]$expected, $accept = '*/*') {
    $status = & curl.exe --silent --noproxy '*' --max-time 3 --output NUL --write-out '%{http_code}' --header "Accept: $accept" $url
    return $LASTEXITCODE -eq 0 -and $status -eq [string]$expected
}

function Test-Docker {
    & docker version --format '{{.Server.APIVersion}}' *> $null
    return $LASTEXITCODE -eq 0
}

function Get-LocalWorker {
    $apiClasses = (Join-Path $root 'jsd-aird-api/target/classes').Replace('\', '/')
    Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" | Where-Object {
        $_.CommandLine -match 'com\.jsd\.aird\.JsdAirdApplication.*local,worker' -and
        $_.CommandLine -match '@("[^"]+"|\S+)'
    } | Where-Object {
        $_.CommandLine -match '@("[^"]+"|\S+)' | Out-Null
        $classPath = Get-Content -LiteralPath $matches[1].Trim('"') -Raw -ErrorAction SilentlyContinue
        $classPath -and $classPath.Replace('\\', '\').Replace('\', '/').Contains($apiClasses, [StringComparison]::OrdinalIgnoreCase)
    } | Select-Object -First 1
}

$mutex = [Threading.Mutex]::new($false, 'Local\JsdAirdStartLocal')
$locked = $false
Push-Location $root
try {
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'The local stack is already starting.' }

    $sandboxEnabled = (Get-Setting 'JSD_AIRD_HARNESS_SANDBOX_ENABLED' 'false') -eq 'true'
    $memoryEnabled = (Get-Setting 'JSD_AIRD_HARNESS_MEMORY_ENABLED' 'false') -eq 'true'
    $memoryUrl = [uri](Get-Setting 'JSD_AIRD_HARNESS_MEMORY_URL' 'http://127.0.0.1:8888')
    $minioEnabled = (Get-Setting 'JSD_AIRD_STORAGE_PROVIDER' 'minio') -eq 'minio'
    $minioUrl = [uri](Get-Setting 'JSD_AIRD_MINIO_ENDPOINT' 'http://127.0.0.1:9000')
    $computePort = [int](Get-Setting 'JSD_AIRD_AI_PORT' 8090)
    $gatewayPort = [int](Get-Setting 'JSD_AIRD_DSH_PORT' 8092)
    $ledgerPort = 55449
    $ports = @(5184, 8180, 8093, 8094, $computePort, $gatewayPort, $ledgerPort)
    $listeners = @{}
    Get-NetTCPConnection -State Listen -LocalPort $ports -ErrorAction SilentlyContinue | ForEach-Object {
        $listeners[[int]$_.LocalPort] = $_.OwningProcess
    }

    $ledger = (Resolve-Path -LiteralPath $ledger).Path
    if ($listeners[$ledgerPort]) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listeners[$ledgerPort])"
        $command = $owner.CommandLine.Replace('/', '\')
        if ($owner.Name -ne 'postgres.exe' -or $command -notlike "*$ledger*") {
            throw "Port $ledgerPort is occupied by a different PostgreSQL data directory or process."
        }
    } else {
        New-Item -ItemType Directory -Path $logs -Force | Out-Null
        & pg_ctl start -D $ledger -l (Join-Path $logs 'postgres.log') -o "-h 127.0.0.1 -p $ledgerPort" -W
        if ($LASTEXITCODE -ne 0) { throw "Could not start the workbench database. See $logs\postgres.log." }
    }

    $needsDocker = $sandboxEnabled -or ($memoryEnabled -and $memoryUrl.IsLoopback) -or ($minioEnabled -and $minioUrl.IsLoopback)
    if ($needsDocker -and -not (Test-Docker)) {
        & docker desktop start --detach
        if ($LASTEXITCODE -ne 0) { throw 'Could not start Docker Desktop.' }
    }

    if ($needsDocker) {
        try { Wait-Ready Docker { Test-Docker } 60 } catch {
            & docker desktop restart --detach
            if ($LASTEXITCODE -ne 0) { throw 'Could not restart Docker Desktop.' }
            Wait-Ready Docker { Test-Docker } 90
        }
    }
    if ($sandboxEnabled -and -not $listeners[8094]) {
        Start-LocalProcess sandbox (Join-Path $PSScriptRoot 'dev-sandbox.ps1') @()
        Wait-Ready 'Sandbox credentials' { Test-Path -LiteralPath $sandboxSecret }
    }
    if (-not $listeners[$computePort]) { Start-HarnessService compute }
    if (-not $listeners[5184]) { Start-HarnessService web }
    if (-not $listeners[8180]) { Start-HarnessService api }
    if (-not (Get-LocalWorker)) { Start-HarnessService worker }

    if ($minioEnabled) {
        $minioHealth = [uri]::new($minioUrl, '/minio/health/live')
        if ($minioUrl.IsLoopback -and -not (Test-HttpStatus $minioHealth 200)) {
            & docker compose up -d minio
            if ($LASTEXITCODE -ne 0) { throw 'Could not start MinIO.' }
        }
    }
    if ($memoryEnabled -and $memoryUrl.IsLoopback -and -not (Get-Health ([uri]::new($memoryUrl, '/health')))) {
        $memoryCompose = Join-Path $root 'deployment/hindsight/compose.yaml'
        $existingMemory = & docker compose -f $memoryCompose ps -a -q hindsight
        if ($LASTEXITCODE -ne 0) { throw 'Could not inspect Hindsight.' }
        if ($existingMemory) { & docker compose -f $memoryCompose start hindsight }
        else { & docker compose -f $memoryCompose up -d hindsight }
        if ($LASTEXITCODE -ne 0) { throw 'Could not start Hindsight.' }
    }

    Wait-Ready 'Workbench database' {
        & pg_isready -h 127.0.0.1 -p $ledgerPort -U agents_dev -d jsd_aird_agents_dev -q
        $LASTEXITCODE -eq 0
    } 480
    if (-not $listeners[8093]) { Start-HarnessService control }
    Wait-Ready control { (Get-Health 'http://127.0.0.1:8093/openapi.json').info.title -eq 'JSD DeepSeek business service' }
    Wait-Ready api { (Get-Health 'http://127.0.0.1:9191/actuator/health').status -eq 'UP' }
    if (-not $listeners[$gatewayPort]) { Start-HarnessService gateway }
    Wait-Ready gateway { (Get-Health "http://127.0.0.1:$gatewayPort/health" $serviceSecrets -gateway).available }
    Wait-Ready compute { (Get-Health "http://127.0.0.1:$computePort/internal/v2/health/ready").status -eq 'UP' }
    Wait-Ready worker {
        if (-not $children.ContainsKey('worker')) { return [bool](Get-LocalWorker) }
        [bool](Select-String -LiteralPath (Join-Path $logs 'worker.out.log') -Pattern 'worker_online' -Quiet)
    }
    if ($sandboxEnabled) { Wait-Ready sandbox { (Get-Health 'http://127.0.0.1:8094/health' $sandboxSecret).ready -gt 0 } }
    if ($memoryEnabled) { Wait-Ready Hindsight { Get-Health ([uri]::new($memoryUrl, '/health')) } 240 }
    if ($minioEnabled) { Wait-Ready MinIO { Test-HttpStatus $minioHealth 200 } }
    Wait-Ready web { Test-HttpStatus 'http://127.0.0.1:5184/agent/' 303 'text/html' }
    Write-Host 'Business system  http://127.0.0.1:5184/'
    Write-Host 'AI workbench     http://127.0.0.1:5184/agent/'
    if (Test-Path -LiteralPath $logs) { Write-Host "Startup logs     $logs" }
} finally {
    Pop-Location
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
