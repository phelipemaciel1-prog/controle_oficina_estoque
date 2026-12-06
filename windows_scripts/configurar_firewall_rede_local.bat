@echo off
title TEC - Liberar Firewall Wi-Fi Local (HTTP + HTTPS Camera)
echo Execute este arquivo como Administrador caso celulares no Wi-Fi nao consigam abrir o sistema ou usar a camera HTTPS.
set /p PORTA_EXTRA="Digite uma porta extra para liberar ou pressione ENTER para liberar as portas padrao (3000,3443,5000,8000,8080,8888): "
netsh advfirewall firewall delete rule name="TEC Controle de Estoque (Portas Locais)" >nul 2>&1
netsh advfirewall firewall delete rule name="TEC Controle de Estoque (Porta 3000)" >nul 2>&1
if "%PORTA_EXTRA%"=="" (
  netsh advfirewall firewall add rule name="TEC Controle de Estoque (Portas Locais)" dir=in action=allow protocol=TCP localport=3000,3443,5000,8000,8080,8888
) else (
  netsh advfirewall firewall add rule name="TEC Controle de Estoque (Portas Locais)" dir=in action=allow protocol=TCP localport=3000,3443,5000,8000,8080,8888,%PORTA_EXTRA%
)
echo Regra de Firewall aplicada para acesso Wi-Fi local HTTP e HTTPS!
pause
