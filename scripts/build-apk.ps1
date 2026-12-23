param(
    [switch]$DebugBuild
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$flavor = if ($DebugBuild) { 'debug' } else { 'release' }
$versionCode = 6
$versionName = '1.1.4'

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $root '.tools\android-sdk' }
$javaHome = $env:JAVA_HOME
if (-not $javaHome) { throw 'JAVA_HOME is not set.' }

$buildTools = Join-Path $sdk 'build-tools\35.0.0'
$androidJar = Join-Path $sdk 'platforms\android-35\android.jar'
$aapt2 = Join-Path $buildTools 'aapt2.exe'
$d8 = Join-Path $buildTools 'd8.bat'
$zipalign = Join-Path $buildTools 'zipalign.exe'
$apksigner = Join-Path $buildTools 'apksigner.bat'
$javac = Join-Path $javaHome 'bin\javac.exe'
$jar = Join-Path $javaHome 'bin\jar.exe'
$keytool = Join-Path $javaHome 'bin\keytool.exe'

foreach ($required in @($aapt2, $d8, $zipalign, $apksigner, $androidJar, $javac, $jar, $keytool)) {
    if (-not (Test-Path -LiteralPath $required)) {
        throw "Required Android/Java build tool is missing: $required"
    }
}

$work = Join-Path $root "app\build\$flavor"
$rootPrefix = $root.TrimEnd('\') + '\'
if (-not $work.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to clean a work directory outside the project: $work"
}
if (Test-Path -LiteralPath $work) {
    Remove-Item -LiteralPath $work -Recurse -Force
}
$genDir = Join-Path $work 'gen'
$classesDir = Join-Path $work 'classes'
$dexDir = Join-Path $work 'dex'
New-Item -ItemType Directory -Force -Path $work, $genDir, $classesDir, $dexDir | Out-Null

function Invoke-Native {
    param(
        [Parameter(Mandatory = $true)][string]$Exe,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [string]$Step = 'native command'
    )
    $previousErrorAction = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & $Exe @Arguments 2>&1 | Out-String
    } finally {
        $ErrorActionPreference = $previousErrorAction
    }
    if ($LASTEXITCODE -ne 0) {
        if ($output) { Write-Host $output }
        throw "$Step failed with exit code $LASTEXITCODE"
    }
    return $output
}

Write-Host "[1/7] Compiling resources ($flavor)..."
$compiledRes = Join-Path $work 'compiled-res.zip'
Invoke-Native -Exe $aapt2 -Arguments @('compile', '--dir', (Join-Path $root 'app\res'), '-o', $compiledRes) -Step 'aapt2 compile' | Out-Null

$manifestText = [System.IO.File]::ReadAllText((Join-Path $root 'app\AndroidManifest.xml'))
if ($DebugBuild) {
    $manifestText = $manifestText.Replace('android:debuggable="false"', 'android:debuggable="true"')
    $manifestText = $manifestText.Replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="true"')
} else {
    $manifestText = $manifestText.Replace('android:debuggable="false"', 'android:debuggable="false"')
    $manifestText = $manifestText.Replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="false"')
}
$manifestPath = Join-Path $work 'AndroidManifest.xml'
[System.IO.File]::WriteAllText($manifestPath, $manifestText, [System.Text.UTF8Encoding]::new($false))

$baseApk = Join-Path $work 'base.apk'
$linkArgs = @(
    'link',
    '-o', $baseApk,
    '-I', $androidJar,
    '--manifest', $manifestPath,
    '-A', (Join-Path $root 'web'),
    '--java', $genDir,
    '--min-sdk-version', '26',
    '--target-sdk-version', '35',
    '--version-code', "$versionCode",
    '--version-name', $versionName
)
if ($DebugBuild) { $linkArgs += '--debug-mode' }
$linkArgs += $compiledRes
Invoke-Native -Exe $aapt2 -Arguments $linkArgs -Step 'aapt2 link' | Out-Null
if (-not (Test-Path -LiteralPath $baseApk)) { throw 'aapt2 did not produce base.apk' }

Write-Host '[2/7] Compiling Java...'
$javaFiles = @(Get-ChildItem -LiteralPath (Join-Path $root 'app\src') -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
$javaFiles += @(Get-ChildItem -LiteralPath $genDir -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
$javacArgs = @(
    '-encoding', 'UTF-8',
    '--release', '8',
    '-Xlint:-options',
    '-classpath', $androidJar,
    '-d', $classesDir
) + $javaFiles
Invoke-Native -Exe $javac -Arguments $javacArgs -Step 'javac' | Out-Null

Write-Host '[3/7] Dexing with d8...'
$classesJar = Join-Path $work 'classes.jar'
Invoke-Native -Exe $jar -Arguments @('cf', $classesJar, '-C', $classesDir, '.') -Step 'jar' | Out-Null
$d8Args = @('--lib', $androidJar, '--min-api', '26', '--output', $dexDir)
if ($DebugBuild) { $d8Args += '--debug' } else { $d8Args += '--release' }
$d8Args += $classesJar
Invoke-Native -Exe $d8 -Arguments $d8Args -Step 'd8' | Out-Null
$dexFile = Join-Path $dexDir 'classes.dex'
if (-not (Test-Path -LiteralPath $dexFile)) { throw 'd8 did not produce classes.dex' }

Write-Host '[4/7] Packaging classes.dex...'
$unsigned = Join-Path $work 'unsigned.apk'
Copy-Item -LiteralPath $baseApk -Destination $unsigned -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$archive = [System.IO.Compression.ZipFile]::Open($unsigned, [System.IO.Compression.ZipArchiveMode]::Update)
try {
    $entry = $archive.CreateEntry('classes.dex', [System.IO.Compression.CompressionLevel]::Optimal)
    $input = [System.IO.File]::OpenRead($dexFile)
    $output = $entry.Open()
    try { $input.CopyTo($output) } finally { $output.Dispose(); $input.Dispose() }
} finally {
    $archive.Dispose()
}

Write-Host '[5/7] Aligning...'
$aligned = Join-Path $work 'aligned.apk'
Invoke-Native -Exe $zipalign -Arguments @('-f', '-p', '4', $unsigned, $aligned) -Step 'zipalign' | Out-Null

Write-Host '[6/7] Signing...'
$keystoreDir = Join-Path $root 'signing'
$keystore = if ($env:DSW_KEYSTORE) { $env:DSW_KEYSTORE } else { Join-Path $keystoreDir 'deepseek-voice-lite.jks' }
$storePass = if ($env:DSW_KEYSTORE_PASSWORD) { $env:DSW_KEYSTORE_PASSWORD } else { 'LocalDevOnly-ChangeMe-2026' }
$keyPass = if ($env:DSW_KEY_PASSWORD) { $env:DSW_KEY_PASSWORD } else { $storePass }
$alias = if ($env:DSW_KEY_ALIAS) { $env:DSW_KEY_ALIAS } else { 'deepseekvoice' }
if (-not (Test-Path -LiteralPath $keystore)) {
    New-Item -ItemType Directory -Force -Path $keystoreDir | Out-Null
    $keytoolArgs = @(
        '-genkeypair', '-noprompt',
        '-keystore', $keystore,
        '-storetype', 'PKCS12',
        '-storepass', $storePass,
        '-keypass', $keyPass,
        '-alias', $alias,
        '-keyalg', 'RSA',
        '-keysize', '2048',
        '-validity', '10000',
        '-dname', 'CN=DeepSeek Voice Lite, OU=Personal, O=Unofficial, L=Local, ST=Local, C=CN'
    )
    Invoke-Native -Exe $keytool -Arguments $keytoolArgs -Step 'keytool' | Out-Null
}
$signed = Join-Path $work 'signed.apk'
$signArgs = @(
    'sign',
    '--ks', $keystore,
    '--ks-key-alias', $alias,
    '--ks-pass', "pass:$storePass",
    '--key-pass', "pass:$keyPass",
    '--out', $signed,
    $aligned
)
Invoke-Native -Exe $apksigner -Arguments $signArgs -Step 'apksigner sign' | Out-Null
$verify = Invoke-Native -Exe $apksigner -Arguments @('verify', '--verbose', '--print-certs', $signed) -Step 'apksigner verify'
if ($verify -notmatch 'Verifies') { Write-Host $verify; throw 'APK signature verification did not report success.' }

Write-Host '[7/7] Publishing...'
if ($DebugBuild) {
    $distDir = Join-Path $root 'dist\debug'
    $finalPath = Join-Path $distDir 'DeepSeek-Voice-Lite-debug.apk'
} else {
    $distDir = Join-Path $root 'dist'
    $finalPath = Join-Path $distDir "DeepSeek-Voice-Lite-v$versionName.apk"
}
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
Copy-Item -LiteralPath $signed -Destination $finalPath -Force
$hash = (Get-FileHash -LiteralPath $finalPath -Algorithm SHA256).Hash
$size = (Get-Item -LiteralPath $finalPath).Length
Write-Host ''
Write-Host "APK: $finalPath"
Write-Host ("Size: {0:N0} bytes ({1:N1} MB)" -f $size, ($size / 1MB))
Write-Host "SHA-256: $hash"
Write-Host "Flavor: $flavor"
