@echo off
REM Puts an "Xtract Upload" icon on the Desktop (uses xtract.ico).
REM Double-click once; the shortcut then launches Start Xtract Upload.bat.
powershell -NoProfile -Command ^
  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Xtract Upload.lnk');" ^
  "$s.TargetPath='%~dp0Start Xtract Upload.bat';" ^
  "$s.WorkingDirectory='%~dp0';" ^
  "$s.IconLocation='%~dp0xtract.ico';" ^
  "$s.Description='Xtract Upload - bills, checklists and vendor cards straight to the office sheets';" ^
  "$s.Save()"
if exist "%USERPROFILE%\Desktop\Xtract Upload.lnk" (
  echo Desktop icon created: "Xtract Upload"
) else (
  echo Done. If you use OneDrive Desktop the icon is there instead.
)
pause
