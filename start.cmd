@echo off
cd /d "%~dp0"
set HOST=127.0.0.1
if not defined PORT set PORT=3789
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)"
if errorlevel 1 (
  echo Please install Node.js 24 or newer from https://nodejs.org/
  pause
  exit /b 1
)
node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health',{signal:AbortSignal.timeout(1200)}).then(r=>r.json()).then(s=>process.exit(s.game==='yugong'?(s.gm&&s.accounts?0:1):2)).catch(()=>process.exit(2))"
if errorlevel 2 goto check
if errorlevel 1 (
  echo Port %PORT% is already running a different game version. Stop it before launching this version.
  pause
  exit /b 1
)
start "" http://127.0.0.1:%PORT%
exit /b 0
:check
if not exist runtime\local.cjs goto build
if not exist runtime\desktop\index.html goto build
if exist dist\index.html goto launch
:build
  call npm ci || exit /b 1
  call npm run build || exit /b 1
:launch
start "" /B cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:%PORT%"
node runtime\local.cjs
if errorlevel 1 pause
