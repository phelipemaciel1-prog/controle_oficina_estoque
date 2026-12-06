; ============================================================
; ESTOQUE TEC. MOVIMENTAÇÃO - Script Inno Setup para Setup.exe
; Instalador Único de 1 Clique (Windows 10/11 64-bit)
; REGRA ABSOLUTA: Dados ficam isolados em C:\TEC_Dados
; ============================================================

#define MyAppName "ESTOQUE TEC. MOVIMENTACAO"
#define MyAppVersion "2.7.0"
#define MyAppPublisher "ESTOQUE TEC. MOVIMENTACAO"
#define MyAppURL "https://github.com/phelipemaciel1-prog/controle_oficina_estoque"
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
OutputBaseFilename=EstoqueTec_Setup_v2.7.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin

[Languages]
Name: "portuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "startup"; Description: "Iniciar o servidor automaticamente junto com o Windows (em segundo plano)"; GroupDescription: "Inicializacao do Sistema:"

[Dirs]
; Pasta fixa de dados fora do diretório do programa (NUNCA removida ou sobrescrita)
Name: "C:\TEC_Dados"; Permissions: users-modify; Flags: uninsneveruninstall

[Files]
Source: "..\dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\windows_scripts\*.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\windows_scripts\iniciar_servidor_silencioso.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\docs\*"; DestDir: "{app}\docs"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\iniciar_servidor.bat"; WorkingDir: "{app}"
Name: "{autoprograms}\Parar Servidor TEC"; Filename: "{app}\parar_servidor.bat"; WorkingDir: "{app}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\iniciar_servidor.bat"; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{userstartup}\{#MyAppName}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\iniciar_servidor_silencioso.vbs"""; WorkingDir: "{app}"; Tasks: startup

[Run]
Filename: "taskkill"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""TEC Servidor Local (Portas HTTP e HTTPS)"""; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""TEC Servidor Local (Portas HTTP e HTTPS)"" dir=in action=allow protocol=TCP localport=3000,3443,5000,8000,8080,8888"; Flags: runhidden
Filename: "{app}\iniciar_servidor.bat"; Description: "Iniciar o sistema ESTOQUE TEC. MOVIMENTAÇÃO agora"; Flags: postinstall shellexec skipifsilent

[UninstallRun]
Filename: "taskkill"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden; RunOnceId: "KillTecBeforeUninstall"

[Code]
var
  BackupDirPage: TInputDirWizardPage;

procedure InitializeWizard;
var
  ExistingBackupLines: TArrayOfString;
begin
  BackupDirPage := CreateInputDirPage(
    wpSelectDir,
    'Pasta dos backups completos',
    'Escolha onde salvar os backups de Estoque e Oficina',
    'O instalador preserva a pasta selecionada nas atualizações. O backup inclui banco de dados, fotos, documentos e anexos sincronizados.',
    False,
    ''
  );
  BackupDirPage.Add('Pasta dos backups:');
  BackupDirPage.Values[0] := 'C:\TEC_Dados\backups';
  if LoadStringsFromUTF8File('C:\TEC_Dados\backup_location.txt', ExistingBackupLines) and
     (GetArrayLength(ExistingBackupLines) > 0) then
    BackupDirPage.Values[0] := Trim(ExistingBackupLines[0]);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  BackupDir: String;
  DataRootPrefix: String;
  DefaultBackupDir: String;
  TestFile: String;
begin
  Result := True;
  if CurPageID <> BackupDirPage.ID then
    exit;

  BackupDir := RemoveBackslashUnlessRoot(Trim(BackupDirPage.Values[0]));
  DataRootPrefix := 'C:\TEC_Dados\';
  DefaultBackupDir := 'C:\TEC_Dados\backups';

  if (BackupDir = '') or (ExtractFileDrive(BackupDir) = '') or
     (CompareText(BackupDir, AddBackslash(ExtractFileDrive(BackupDir))) = 0) or
     (Pos('..', BackupDir) > 0) then
  begin
    MsgBox('Informe uma pasta válida, sem segmentos "..".', mbError, MB_OK);
    Result := False;
    exit;
  end;
  if (CompareText(Copy(BackupDir, 1, Length(DataRootPrefix)), DataRootPrefix) = 0) and
     (CompareText(BackupDir, DefaultBackupDir) <> 0) and
     (CompareText(Copy(BackupDir, 1, Length(DefaultBackupDir) + 1), DefaultBackupDir + '\') <> 0) then
  begin
    MsgBox('Escolha C:\TEC_Dados\backups ou uma pasta fora de C:\TEC_Dados.', mbError, MB_OK);
    Result := False;
    exit;
  end;
  if not ForceDirectories(BackupDir) then
  begin
    MsgBox('Não foi possível criar a pasta selecionada.', mbError, MB_OK);
    Result := False;
    exit;
  end;
  TestFile := AddBackslash(BackupDir) + '.tec-setup-write-test';
  if not SaveStringToFile(TestFile, 'ok', False) then
  begin
    MsgBox('Não foi possível gravar na pasta selecionada. Verifique as permissões.', mbError, MB_OK);
    Result := False;
    exit;
  end;
  DeleteFile(TestFile);
  BackupDirPage.Values[0] := BackupDir;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  BackupDir: String;
  BackupLocationLines: TArrayOfString;
begin
  if CurStep = ssPostInstall then
  begin
    BackupDir := RemoveBackslashUnlessRoot(Trim(BackupDirPage.Values[0]));
    ForceDirectories('C:\TEC_Dados');
    SetArrayLength(BackupLocationLines, 1);
    BackupLocationLines[0] := BackupDir;
    SaveStringsToUTF8File('C:\TEC_Dados\backup_location.txt', BackupLocationLines, False);
  end;
end;
