param([Parameter(Mandatory)][string]$OutputDirectory,[switch]$SmallMolecule)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$api = Join-Path $root 'jsd-aird-api'
$out = (New-Item -Path $OutputDirectory -ItemType Directory -Force).FullName
$dependencies = Join-Path $out 'classpath.txt'
Push-Location $api
try {
    & ./mvnw.cmd -q compile dependency:build-classpath "-Dmdep.outputFile=$dependencies"
    if ($LASTEXITCODE) { throw 'API compile failed' }
    $classpath = (Join-Path $api 'target/classes') + ';' + (Get-Content -Raw $dependencies).Trim()
    $package = Join-Path $out 'package.json'
    $mode = if ($SmallMolecule) { '--small-molecule' } else { '--specialized' }
    & java -cp $classpath "$root/scripts/dev/CompileUnifiedLabTemplates.java" $mode "$api/src/main/resources/templates/unified" $package
    if ($LASTEXITCODE) { throw 'Template compile failed' }
    $json = [IO.File]::ReadAllText($package)
    if ($json.Contains('$unified_package$')) { throw 'Unsafe package delimiter' }
    $sql = [IO.File]::ReadAllText("$PSScriptRoot/install-five-body.sql")
    if ($SmallMolecule) {
        [IO.File]::WriteAllText("$out/install-small-molecule.sql","\set small_molecule true`n"+$sql.Replace('__PACKAGE_JSON__',$json))
        return
    }
    [IO.File]::WriteAllText("$out/install-five.sql",$sql.Replace('__PACKAGE_JSON__',$json))
    Copy-Item "$PSScriptRoot/rollback-five.sql" $out -Force
} finally { Pop-Location }
