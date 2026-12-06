@echo off
title TEC - Inicializacao Automatica com o Windows
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%STARTUP%\ControleEstoqueTEC.lnk'); $s.TargetPath = (Join-Path $env:WINDIR 'System32\wscript.exe'); $s.Arguments = ('""{0}""' -f '%~dp0iniciar_servidor_silencioso.vbs'); $s.WorkingDirectory = '%~dp0'; $s.WindowStyle = 7; $s.Save()"
echo Inicializacao automatica configurada na pasta Inicializar do Windows!
pause
