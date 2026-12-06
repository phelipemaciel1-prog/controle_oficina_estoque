; ============================================================
; ESTOQUE TEC. MOVIMENTAÇÃO - Script Inno Setup para Setup.exe
; Instalador Único de 1 Clique (Windows 10/11 64-bit)
; REGRA ABSOLUTA: Dados ficam isolados em C:\TEC_Dados
; ============================================================

#define MyAppName "ESTOQUE TEC. MOVIMENTACAO"
#define MyAppVersion "2.6.0"
#define MyAppPublisher "ESTOQUE TEC. MOVIMENTACAO"
#define MyAppURL "https://github.com/phelipemaciel1-prog/controle-estoque-2"
#define MyAppExeName "ControleEstoqueTEC.exe"

[Setup]
AppId={{5A113FD3-4290-4C83-A1CA-D9F410563E2B}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\ESTOQUE_TEC
UsePreviousAppDir=yes
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=force
RestartApplications=no
OutputDir=..\dist_installer
OutputBaseFilename=EstoqueTec_Setup_v2.6.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin

[Languages]
Name: "portuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "startup"; Description: "Iniciar o servidor automaticamente junto com o Windows"; GroupDescription: "Inicializacao do Sistema:"; Flags: unchecked

[Dirs]
; Pasta fixa de dados fora do diretório do programa (NUNCA removida ou sobrescrita)
Name: "C:\TEC_Dados"; Permissions: users-modify; Flags: uninsneveruninstall

[Files]
Source: "..\dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\windows_scripts\*.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\docs\*"; DestDir: "{app}\docs"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\iniciar_servidor.bat"; WorkingDir: "{app}"
Name: "{autoprograms}\Parar Servidor TEC"; Filename: "{app}\parar_servidor.bat"; WorkingDir: "{app}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\iniciar_servidor.bat"; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{userstartup}\{#MyAppName}"; Filename: "{app}\iniciar_servidor.bat"; WorkingDir: "{app}"; Tasks: startup

[Run]
Filename: "taskkill"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""TEC Servidor Local (Portas HTTP e HTTPS)"""; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""TEC Servidor Local (Portas HTTP e HTTPS)"" dir=in action=allow protocol=TCP localport=3000,3443,5000,8000,8080,8888"; Flags: runhidden
Filename: "{app}\iniciar_servidor.bat"; Description: "Iniciar o sistema ESTOQUE TEC. MOVIMENTAÇÃO agora"; Flags: postinstall shellexec skipifsilent

[UninstallRun]
Filename: "taskkill"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden; RunOnceId: "KillTecBeforeUninstall"
