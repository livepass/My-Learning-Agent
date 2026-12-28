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
# WScript can represent a non-ASCII target through the host ANSI code page.
# Resolve the actual link using its Unicode interface and compare canonical paths.
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class NativeLink {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,
                     int size, IntPtr data, uint flags);
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern uint GetLongPathName(string input, StringBuilder result, uint capacity);
    public static string FullName(string file) {
        var path = new StringBuilder(32768);
        var count = GetLongPathName(file, path, (uint)path.Capacity);
        if (count == 0 || count >= path.Capacity) throw new Exception("Missing target: " + file);
        return path.ToString();
    }
    public static string Target(string file) {
        var link = new ShellLink();
        try {
            ((IPersistFile)link).Load(file, 0);
            var target = new StringBuilder(32768);
            ((IShellLinkW)link).GetPath(target, target.Capacity, IntPtr.Zero, 4);
            return target.ToString();
        } finally { Marshal.FinalReleaseComObject(link); }
    }
}
"@
$shortcutFailures = [Collections.Generic.List[string]]::new()
function Test-InstalledShortcut([string]$folderName,[string]$name,[string]$expected) {
    $folder = [Environment]::GetFolderPath($folderName)
    $lnk = Join-Path $folder "$name.lnk"
    try {
        if (!(Test-Path -LiteralPath $lnk -PathType Leaf)) {
            $links = @(Get-ChildItem -LiteralPath $folder -Filter '*.lnk' | Select-Object -ExpandProperty Name)
            throw "Missing $name.lnk under $folderName. Found $($links -join ', ')"
        }
        $target = [NativeLink]::Target($lnk)
        $legacyTarget = try { (New-Object -ComObject WScript.Shell).CreateShortcut($lnk).TargetPath } catch { 'Unavailable' }
        Write-Host "Link $folderName/$name.lnk Unicode=[$target] WScript=[$legacyTarget] expected=[$expected]"
        if ([NativeLink]::FullName($target) -ne [NativeLink]::FullName($expected)) { throw 'Incorrect shortcut destination' }
        if ($name -eq '知屿' -and (Test-Path -LiteralPath (Join-Path $folder 'LearnSpace.lnk'))) { throw 'Stale Beta shortcut' }
        Write-Host "PASS $folderName/$name.lnk"
    } catch {
        $shortcutFailures.Add("$folderName $name $($_.Exception.Message)")
        Write-Warning $shortcutFailures[-1]
    }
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
    foreach ($where in @('Desktop','Programs')) {
        Test-InstalledShortcut $where $name $app
    }
    if ($name -eq '知屿' -and (Test-Path -LiteralPath "$installPath/LearnSpace.exe")) { throw 'Stale Beta executable' }
    Write-Host "PASS identity and installed payload $name"
}
function Remove-TestInstall {
    $uninstaller = Join-Path $installPath 'Uninstall 知屿.exe'
    if (!(Test-Path -LiteralPath $uninstaller)) { throw 'Uninstaller missing' }
    Invoke-TestInstaller $uninstaller
    for ($i=0;$i -lt 30 -and (Test-Path -LiteralPath $key);$i++) { Start-Sleep 1 }
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath "$installPath/知屿.exe")) { throw 'Uninstall failed' }
    Write-Host 'PASS uninstall'
}
$profileFailures = [Collections.Generic.List[string]]::new()
function Invoke-CourseCheck([string]$mode) {
    node ./scripts/windows-qa/installed.cjs $mode
    if ($LASTEXITCODE) { throw "Installed runtime failed: $mode" }
    # After upgrade the two Beta sources were readable, but the product-name
    # directory existed. Check on-disk contents, not just directory creation.
    foreach ($entry in @('config/config.json','data/l2/index.db','data/l2/manifest.jsonl')) {
        $item = Get-Item -LiteralPath (Join-Path $homePath $entry) -Force
        if ($item.PSIsContainer -or !$item.Length) { throw "Missing LearnSpace state: $entry" }
    }
    $extra = Join-Path $env:APPDATA '知屿'
    if (Test-Path -LiteralPath $extra) {
        $dir = Get-Item -LiteralPath $extra -Force
        if (!$dir.PSIsContainer -or $dir.LinkType) { throw 'Unexpected product path' }
        $items = @(Get-ChildItem -LiteralPath $extra -Force -Recurse)
        Write-Host "Product folder after $mode contains $($items.Count) entries"
        if ($items.Count) {
            $items | Select-Object -First 20 | ForEach-Object { Write-Host ([IO.Path]::GetRelativePath($extra,$_.FullName)) }
            $profileFailures.Add($mode)
        }
    }
    Write-Host "PASS LearnSpace config, index and source manifest after $mode"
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
if ($shortcutFailures.Count) { throw ($shortcutFailures -join ' / ') }
if ($profileFailures.Count) { throw "Unexpected profile contents after $profileFailures" }
