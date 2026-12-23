@echo off
title Star Wars Nameplate Studio
cd /d "%~dp0"
echo Starting local Star Wars Nameplate Studio server on http://127.0.0.1:8765 ...
echo Close this window when you are done.
start "" /min cmd /c "timeout /t 1 /nobreak >nul & start http://127.0.0.1:8765"
python -m http.server 8765 --bind 127.0.0.1
