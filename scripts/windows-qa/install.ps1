# Install tests are deliberately unavailable on a developer's Windows profile.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -ne 'livepass/My-Learning-Agent' -or $env:GITHUB_REF -ne 'refs/heads/verify/zhiyu-windows') {
    throw 'Only supported in the dedicated public hosted verification job'
}
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\3ef91912-d5d7-58e8-a15c-867351656a76'
$homePath = Join-Path $env:APPDATA 'LearnSpace'
$installPath = Join-Path $env:LOCALAPPDATA 'Programs\LearnSpace'
foreach ($path in @($key,$installPath,$homePath,"$env:APPDATA\知屿","$env:APPDATA\My Learning Agent","$HOME\.inno-agent")) {
    if (Test-Path -LiteralPath $path) { throw 'Not a clean Windows runner' }
}
function Invoke-TestInstaller([string]$file) {
    $proc = Start-Process -FilePath $file -ArgumentList '/S','/currentuser' -WindowStyle Hidden -Wait -PassThru
    if ($proc.ExitCode -ne 0) { throw "NSIS exit $($proc.ExitCode)" }
}
function Install-VerifiedBuild([string]$root,[string]$name) {
    $manifest = Get-Content "$root/dist-electron/build-manifest.json" -Raw | ConvertFrom-Json
    $file = Join-Path "$root/dist-electron" $manifest.installer
    if ($manifest.name -ne $name -or (Get-FileHash -LiteralPath $file).Hash -ne $manifest.installerSha256) { throw 'Wrong setup' }
    Invoke-TestInstaller $file
    $reg = Get-ItemProperty -LiteralPath $key
    Write-Host "Registered $($reg.DisplayName) $($reg.DisplayVersion)"
    if ($reg.DisplayVersion -ne $manifest.version -or $reg.DisplayName -notlike "$name*") { throw 'Registration mismatch' }
    $app = Join-Path $installPath "$name.exe"
    $src = "$root/dist-electron/win-unpacked"
    foreach ($f in (Get-ChildItem "$src" -File -Recurse)) {
        $relative = [IO.Path]::GetRelativePath($src,$f.FullName)
        if ((Get-FileHash -LiteralPath (Join-Path $installPath $relative)).Hash -ne (Get-FileHash -LiteralPath $f.FullName).Hash) {
            throw "Changed after NSIS installation: $relative"
        }
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($where in @('Desktop','Programs')) {
        $folder = [Environment]::GetFolderPath($where)
        $lnk = Join-Path $folder "$name.lnk"
        if (!(Test-Path -LiteralPath $lnk) -or $shell.CreateShortcut($lnk).TargetPath -ne $app) { throw "Broken $where shortcut" }
        if ($name -eq '知屿' -and (Test-Path -LiteralPath (Join-Path $folder 'LearnSpace.lnk'))) { throw 'Stale Beta shortcut' }
    }
    if ($name -eq '知屿' -and (Test-Path -LiteralPath "$installPath/LearnSpace.exe")) { throw 'Stale Beta executable' }
    Write-Host "PASS identity, shortcuts, installed payload $name"
}
function Remove-TestInstall {
    $uninstaller = Join-Path $installPath 'Uninstall 知屿.exe'
    if (!(Test-Path -LiteralPath $uninstaller)) { throw 'Uninstaller missing' }
    Invoke-TestInstaller $uninstaller
    for ($i=0;$i -lt 30 -and (Test-Path -LiteralPath $key);$i++) { Start-Sleep 1 }
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath "$installPath/知屿.exe")) { throw 'Uninstall failed' }
    Write-Host 'PASS uninstall'
}
function Invoke-CourseCheck([string]$mode) {
    node ./scripts/windows-qa/installed.cjs $mode
    if ($LASTEXITCODE) { throw "Installed runtime failed: $mode" }
    if (Test-Path -LiteralPath "$env:APPDATA\知屿") { throw 'Unexpected separate data directory' }
}
Install-VerifiedBuild $env:GITHUB_WORKSPACE '知屿'
Remove-TestInstall
Install-VerifiedBuild "$env:RUNNER_TEMP/beta" 'LearnSpace'
Invoke-CourseCheck seed
Install-VerifiedBuild $env:GITHUB_WORKSPACE '知屿'
Invoke-CourseCheck upgrade
Invoke-CourseCheck restart
$index = Join-Path $homePath 'data/l2/index.db'
$hash = (Get-FileHash -LiteralPath $index).Hash
Remove-TestInstall
if ((Get-FileHash -LiteralPath $index).Hash -ne $hash) { throw 'Index changed on uninstall' }
Write-Host 'PASS preserved synthetic user data'
