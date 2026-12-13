@echo off
setlocal
cd /d "%~dp0"

echo ================================================
echo   ScriptCut AI - Local Backend Server
echo ================================================
echo.

if not exist ".venv\Scripts\activate.bat" (
  echo [ERROR] Python virtual environment not found in backend\.venv
  echo.
  echo Please run the one-time setup first:
  echo   py -3.11 -m venv .venv
  echo   .venv\Scripts\activate.bat
  echo   pip install -r requirements.txt
  echo.
  pause
  exit /b 1
)

call ".venv\Scripts\activate.bat"

where ffmpeg >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [WARNING] FFmpeg was not found on your system PATH.
  echo Audio extraction and MP4 export require FFmpeg.
  echo See backend\README_LOCAL_SETUP.md for installation instructions.
  echo.
)

echo Starting ScriptCut AI local backend at http://127.0.0.1:8000
echo Keep this window open while using ScriptCut AI in your browser.
echo Press Ctrl+C to stop the server.
echo.

uvicorn main:app --host 127.0.0.1 --port 8000
pause
