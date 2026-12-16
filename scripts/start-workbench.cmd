@echo off
setlocal
chcp 65001 >nul
title Lumenrealm 工作台
cd /d "%~dp0.."

set "URL=http://127.0.0.1:8787/"
set "HEALTH=http://127.0.0.1:8787/api/health"

rem 已有服务在运行则直接打开界面
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri '%HEALTH%' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if not errorlevel 1 goto open

rem 选择 node：优先 PATH，其次本机已知位置
set "NODE_EXE=node"
where node >nul 2>nul
if errorlevel 1 set "NODE_EXE=C:\Users\HW\.workbuddy\binaries\node\versions\22.23.4-6\node.exe"
if not "%NODE_EXE%"=="node" if not exist "%NODE_EXE%" echo 找不到 node，请先安装 Node.js 22.13 或更高版本。 & pause & exit /b 1

rem 没有前端构建产物时先构建（首次运行）
if not exist "canvas\dist\index.html" (
  echo 首次运行：正在构建前端，请稍候...
  "%NODE_EXE%" "node_modules\vite\bin\vite.js" build --config canvas\vite.config.ts
)

rem 以最小化窗口启动后端；关闭该窗口即停止服务
start "Lumenrealm 工作台（关闭此窗口即停止服务）" /min cmd /c ""%NODE_EXE%" "node_modules\tsx\dist\cli.mjs" backend\src\main.ts"

rem 等待服务就绪（最多 30 秒）
powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { $r = Invoke-WebRequest -Uri '%HEALTH%' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1"
if errorlevel 1 (
  echo 启动失败：后端没有在 30 秒内就绪，请查看最小化的「Lumenrealm 工作台」窗口中的错误信息。
  pause
  exit /b 1
)

:open
if not defined LUMEN_NO_BROWSER start "" "%URL%"
exit /b 0
