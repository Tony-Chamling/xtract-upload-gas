@echo off
REM ============================================================
REM  Start Xtract Upload - opens the phone web app in the browser.
REM  ONE thing to fill in, once: paste your Apps Script /exec link
REM  between the quotes on the next line (right-click > Edit).
REM ============================================================
set "XTRACT_URL=PASTE-YOUR-EXEC-URL-HERE"

if "%XTRACT_URL%"=="PASTE-YOUR-EXEC-URL-HERE" (
  echo.
  echo  Xtract Upload is not linked yet.
  echo  Right-click this file, choose Edit, and paste your web-app
  echo  /exec link into the XTRACT_URL line at the top. Save, done.
  echo.
  pause
  exit /b
)
start "" "%XTRACT_URL%"
