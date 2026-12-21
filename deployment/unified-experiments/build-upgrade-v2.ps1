param([switch]$ActiveSynthesis)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$api = Join-Path $root 'jsd-aird-api'
$outputDirectory = Join-Path $root '.runtime/unified-lab'
$output = Join-Path $outputDirectory $(if ($ActiveSynthesis) { 'upgrade-active-templates.sql' } else { 'upgrade-v2.sql' })
$packageFile = Join-Path ([System.IO.Path]::GetTempPath()) ("unified-lab-" + [guid]::NewGuid() + '.json')

Push-Location $api
try {
    & .\mvnw.cmd -q -DskipTests compile dependency:build-classpath '-Dmdep.outputFile=target/unified-upgrade-classpath.txt'
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the API and resolve its classpath' }

    $dependencies = (Get-Content -Raw -LiteralPath 'target/unified-upgrade-classpath.txt').Trim()
    $classpath = "$(Join-Path $api 'target/classes');$dependencies"
    $source = Join-Path $api 'src/main/resources/templates/unified'
    if ($ActiveSynthesis) {
        & java -cp $classpath (Join-Path $root 'scripts/dev/CompileUnifiedLabTemplates.java') `
            --active-materials $source $packageFile (Join-Path $source 'test-context.xlsx')
    } else {
        & java -cp $classpath (Join-Path $root 'scripts/dev/CompileUnifiedLabTemplates.java') `
            (Join-Path $source 'synthesis.xlsx') (Join-Path $source 'test.xlsx') $packageFile `
            (Join-Path $source 'test-context.xlsx')
    }
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the standard templates' }

    $package = [System.IO.File]::ReadAllText($packageFile)
    if ($package.Contains('$unified_package$')) { throw 'Template package contains its SQL delimiter' }

    $sql = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $PSScriptRoot 'upgrade-v2-body.sql')
    [void][System.IO.Directory]::CreateDirectory($outputDirectory)
    [System.IO.File]::WriteAllText($output, $sql.Replace('__PACKAGE_JSON__', $package), [System.Text.UTF8Encoding]::new($false))
    Write-Output $output
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $packageFile) { Remove-Item -LiteralPath $packageFile }
}
