' Mở Aoi Minato Dịch trên Windows không hiện cửa sổ dòng lệnh đen
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

desktopDir = fso.GetParentFolderName(WScript.ScriptFullName)
pythonw = desktopDir & "\.venv\Scripts\pythonw.exe"
appScript = desktopDir & "\app.py"

If Not fso.FileExists(pythonw) Then
  pythonw = "pythonw.exe"
End If

shell.CurrentDirectory = desktopDir
shell.Run """" & pythonw & """ """ & appScript & """", 0, False
