@echo off
title ESTOQUE TEC. MOVIMENTACAO - Servidor Local
cd /d "%~dp0"
set "PORTA_ARG="
if not "%~1"=="" set "PORTA_ARG=--port %~1"
if not "%~1"=="" goto start_server
set "PORTA_ATIVA=3000"
if exist "C:\TEC_Dados\configuracoes\server_port.txt" set /p PORTA_ATIVA=<"C:\TEC_Dados\configuracoes\server_port.txt"
tasklist /FI "IMAGENAME eq ControleEstoqueTEC.exe" | find /I "ControleEstoqueTEC.exe" >nul
if errorlevel 1 goto start_server

for /L %%I in (1,1,20) do (
  powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:%PORTA_ATIVA%/api/system/health' -TimeoutSec 2; if ($r.ok) { exit 0 } } catch {}; exit 1" >nul 2>&1
  if not errorlevel 1 (
    start "" "http://127.0.0.1:%PORTA_ATIVA%"
    exit /b 0
  )
  timeout /t 1 /nobreak >nul
)

:start_server
echo Iniciando servidor ESTOQUE TEC. MOVIMENTACAO em segundo plano...
echo A interface será aberta assim que o servidor estiver pronto.
start "" "%~dp0ControleEstoqueTEC.exe" %PORTA_ARG%
