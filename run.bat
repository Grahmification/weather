@echo off
rem Serves the src folder locally and opens the site in your browser.
rem Close this window (or press Ctrl+C) to stop the server.

cd /d "%~dp0"
set PORT=8000

rem Prefer "python"; fall back to the Windows "py" launcher.
set PY=
where python >nul 2>nul && set PY=python
if not defined PY where py >nul 2>nul && set PY=py
if not defined PY (
  echo Python was not found. Install it from https://www.python.org/downloads/
  pause
  exit /b 1
)

rem Open the browser after a short delay so the server is ready.
start "" cmd /c "timeout /t 1 /nobreak >nul & start http://localhost:%PORT%/"

echo Serving %CD%\src at http://localhost:%PORT%/
echo Close this window or press Ctrl+C to stop.
%PY% -m http.server %PORT% --bind 127.0.0.1 --directory src
if errorlevel 1 (
  echo.
  echo The server stopped with an error. If port %PORT% is already in use, edit PORT in run.bat.
  pause
)
