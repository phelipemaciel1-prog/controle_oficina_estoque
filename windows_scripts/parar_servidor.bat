@echo off
title TEC - Parar Servidor
echo Encerrando servidor ControleEstoqueTEC.exe...
taskkill /F /IM ControleEstoqueTEC.exe >nul 2>&1
echo Servidor encerrado com seguranca.
pause
