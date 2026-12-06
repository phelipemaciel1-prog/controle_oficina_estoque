# Manual de Instalação – ESTOQUE TEC. MOVIMENTAÇÃO (Windows 10 / 11 64-bit)

## Opção 1: Instalador de Um Clique (`EstoqueTec_Setup_v2.6.0.exe` — Recomendado)
1. Baixe o artefato gerado pelo GitHub Actions (`ControleEstoqueTEC-Windows-x64`) e execute `EstoqueTec_Setup_v2.6.0.exe`.
2. Clique em **Avançar → Avançar → Instalar → Concluir**.
3. O instalador instala apenas os arquivos do programa em `Arquivos de Programas\ESTOQUE_TEC` (ou na pasta anterior), cria atalhos na Área de Trabalho e Menu Iniciar e libera automaticamente as portas **TCP 3000, 3443 (HTTPS), 5000, 8000, 8080 e 8888** no Firewall do Windows.
4. **Separação Total de Dados (`C:\TEC_Dados`)**: O banco de dados SQLite (`tec_estoque.db`), fotos, anexos da Oficina, PDFs, XMLs, inventários, certificados HTTPS e backups ficam sempre isolados em **`C:\TEC_Dados`** — nenhuma atualização ou reinstalação apaga esses dados.

## Opção 2: Pacote Portátil (`ControleEstoqueTEC-Windows-x64.zip`)
1. Extraia o `.zip` e execute `instalar_windows.bat` como **Administrador**.
2. O script instala o programa em `C:\TEC_Sistema\`, preserva `C:\TEC_Dados\` e configura o Firewall.

## Acesso pelo Celular na Rede Wi-Fi (HTTPS para Câmera)
1. Acesse **Configurações & Backup → Rede Wi-Fi, HTTPS & EXE**.
2. Leia o **QR Code HTTPS** no Chrome (Android) ou Safari (iPhone).
3. Baixe o certificado **`.crt`** (1x por aparelho) e confie nele nas configurações de segurança do celular para liberar a câmera nas leituras de **Código de Barras**, **QR Code** e **OCR de RG**.
4. **Opcional**: execute `configurar_inicializacao_automatica.bat` para iniciar o servidor junto com o Windows.
