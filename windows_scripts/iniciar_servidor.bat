@echo off
title ESTOQUE TEC. MOVIMENTACAO - Servidor Local
cd /d "%~dp0"
set "PORTA_ARG="
if not "%~1"=="" set "PORTA_ARG=--port %~1"
echo Iniciando servidor ESTOQUE TEC. MOVIMENTACAO (HTTP + HTTPS local para camera no celular)...
echo Pasta de dados padrao no Windows: C:\TEC_Dados (preservada entre atualizacoes)
echo Dica: para escolher uma porta HTTP diferente, execute: iniciar_servidor.bat 8080
echo Portas alternativas suportadas automaticamente: 3000, 5000, 8000, 8080, 8888 (HTTPS: 3443)
start "" "%~dp0ControleEstoqueTEC.exe" %PORTA_ARG%
