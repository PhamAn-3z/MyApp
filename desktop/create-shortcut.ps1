# Tạo shortcut "Aoi Minato Dịch" trên Desktop Windows (mở 1 chạm, không hiện cửa sổ đen)
$ErrorActionPreference = 'Stop'

$desktopDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $desktopDir
$vbsPath = Join-Path $desktopDir 'launch.vbs'
$icoPath = Join-Path $desktopDir 'aoi-minato.ico'
$pngPath = Join-Path $rootDir 'extension\icons\icon-128.png'
$venvPython = Join-Path $desktopDir '.venv\Scripts\python.exe'

# Tạo file .ico chuẩn từ icon 128px sẵn có nếu chưa tồn tại
if (-not (Test-Path $icoPath) -and (Test-Path $pngPath) -and (Test-Path $venvPython)) {
  & $venvPython -c "from PIL import Image; img = Image.open(r'$pngPath').convert('RGBA'); img.save(r'$icoPath', format='ICO', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128)])"
}

$userDesktop = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $userDesktop 'Aoi Minato Dich.lnk'

$wsh = New-Object -ComObject WScript.Shell
$shortcut = $wsh.CreateShortcut($shortcutPath)
$shortcut.TargetPath = 'wscript.exe'
$shortcut.Arguments = "`"$vbsPath`""
$shortcut.WorkingDirectory = $desktopDir
$shortcut.Description = 'Aoi Minato - Chup & Dich tieng Nhat/Trung tren Windows'
if (Test-Path $icoPath) {
  $shortcut.IconLocation = "$icoPath,0"
}
$shortcut.Save()

Write-Output "Da tao shortcut: $shortcutPath"
