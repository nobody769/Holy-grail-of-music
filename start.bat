@echo off
rem Starts the site on this computer. First run installs everything into .venv.
cd /d "%~dp0"
if not exist .venv py -3 -m venv .venv
.venv\Scripts\python -m pip install -q -U -r requirements.txt || echo Could not update, starting with what is installed.
.venv\Scripts\python app.py %*
pause
