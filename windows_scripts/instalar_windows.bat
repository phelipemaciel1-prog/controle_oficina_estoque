@echo off
title ESTOQUE TEC. MOVIMENTACAO - Instalador Windows 10/11 64-bit
echo ============================================================
echo   ESTOQUE TEC. MOVIMENTACAO (Instalador Local Windows)
echo ============================================================
echo.
set "DESTINO=C:\TEC_Sistema"
set "DADOS=C:\TEC_Dados"

echo Encerrando servidor em execucao (se houver)...
taskkill /F /IM ControleEstoqueTEC.exe >nul 2>&1
timeout /t 1 /nobreak >nul

echo Instalando arquivos do programa em: %DESTINO%
if not exist "%DESTINO%" mkdir "%DESTINO%"
if not exist "%DADOS%" mkdir "%DADOS%"
copy /Y "%~dp0ControleEstoqueTEC.exe" "%DESTINO%\" >nul 2>&1
copy /Y "%~dp0*.bat" "%DESTINO%\" >nul 2>&1
if exist "%~dp0docs" xcopy /E /I /Y "%~dp0docs" "%DESTINO%\docs" >nul 2>&1

echo Criando atalho na Area de Trabalho...
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\ESTOQUE TEC. MOVIMENTACAO.lnk'); $s.TargetPath = '%DESTINO%\iniciar_servidor.bat'; $s.WorkingDirectory = '%DESTINO%'; $s.Save()"

echo Liberando portas HTTP (3000,5000,8000,8080,8888) e HTTPS local (3443) no Firewall...
netsh advfirewall firewall delete rule name="TEC Controle de Estoque (Portas Locais)" >nul 2>&1
netsh advfirewall firewall delete rule name="TEC Controle de Estoque (Porta 3000)" >nul 2>&1
netsh advfirewall firewall add rule name="TEC Controle de Estoque (Portas Locais)" dir=in action=allow protocol=TCP localport=3000,3443,5000,8000,8080,8888 >nul 2>&1

echo.
echo Instalacao concluida!
echo Programa em: %DESTINO%
echo Dados preservados em: %DADOS%
echo Use o atalho "ESTOQUE TEC. MOVIMENTACAO" na Area de Trabalho.
pause
