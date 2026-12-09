param(
    [Parameter(Mandatory)] [string] $AndroidJar,
    [Parameter(Mandatory)] [string] $BuildTools,
    [Parameter(Mandatory)] [string] $JavaHome,
    [Parameter(Mandatory)] [string] $SigningKey,
    [string] $Output = (Join-Path $PSScriptRoot 'build/EPhone.apk')
)

$ErrorActionPreference = 'Stop'
if (!$env:EPHONE_ANDROID_SIGN_PASSWORD) {
    throw 'Set EPHONE_ANDROID_SIGN_PASSWORD for the release keystore.'
}
$SdkJar = (Resolve-Path -LiteralPath $AndroidJar).Path
$Tools = (Resolve-Path -LiteralPath $BuildTools).Path
$Keystore = (Resolve-Path -LiteralPath $SigningKey).Path
$env:JAVA_HOME = (Resolve-Path -LiteralPath $JavaHome).Path

function Invoke-BuildTool([string] $Tool, [string[]] $Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $Tool -Leaf) exited with code $LASTEXITCODE." }
}

$build = Join-Path $PSScriptRoot 'build'
$work = Join-Path $build ([guid]::NewGuid().ToString('N'))
$classes = Join-Path $work 'classes'
$dex = Join-Path $work 'dex'
New-Item -ItemType Directory -Path $classes, $dex -Force | Out-Null
$resources = Join-Path $work 'resources.zip'
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$signed = Join-Path $work 'signed.apk'
$aapt2 = Join-Path $Tools 'aapt2.exe'
$zipalign = Join-Path $Tools 'zipalign.exe'
$apksigner = Join-Path $Tools 'apksigner.bat'

Invoke-BuildTool $aapt2 @('compile', '--dir', (Join-Path $PSScriptRoot 'res'), '-o', $resources)
Invoke-BuildTool $aapt2 @('link', '-I', $SdkJar, '--manifest', (Join-Path $PSScriptRoot 'AndroidManifest.xml'), '-o', $unsigned, $resources)
$sources = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src') -Filter '*.java' | ForEach-Object FullName)
Invoke-BuildTool (Join-Path $env:JAVA_HOME 'bin/javac.exe') (@('--release', '8', '-encoding', 'UTF-8', '-cp', $SdkJar, '-d', $classes) + $sources)
$classFiles = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' | ForEach-Object FullName)
Invoke-BuildTool (Join-Path $Tools 'd8.bat') (@('--lib', $SdkJar, '--min-api', '26', '--output', $dex) + $classFiles)
Invoke-BuildTool (Join-Path $env:JAVA_HOME 'bin/jar.exe') @('uf', $unsigned, '-C', $dex, 'classes.dex')
Invoke-BuildTool $zipalign @('-P', '16', '-f', '4', $unsigned, $aligned)
Invoke-BuildTool $apksigner @('sign', '--ks', $Keystore, '--ks-key-alias', 'ephone', '--ks-pass', 'env:EPHONE_ANDROID_SIGN_PASSWORD', '--key-pass', 'env:EPHONE_ANDROID_SIGN_PASSWORD', '--out', $signed, $aligned)
Invoke-BuildTool $zipalign @('-c', '4', $signed)
Invoke-BuildTool $apksigner @('verify', '--verbose', '--print-certs', $signed)
Invoke-BuildTool $aapt2 @('dump', 'badging', $signed)
New-Item -ItemType Directory -Force -Path (Split-Path ([IO.Path]::GetFullPath($Output)) -Parent) | Out-Null
Copy-Item -LiteralPath $signed -Destination $Output -Force
