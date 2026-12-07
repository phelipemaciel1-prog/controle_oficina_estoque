# Manual de Instalação – ESTOQUE TEC. MOVIMENTAÇÃO (Windows 10 / 11 64-bit)

## Opção 1: Instalador de Um Clique (`EstoqueTec_Setup_v2.8.10.exe` — Recomendado)
1. Baixe o artefato `ControleEstoqueTEC-Windows-x64` no GitHub Actions ou a versão permanente na aba **Releases** e execute `EstoqueTec_Setup_v2.8.10.exe`.
2. No assistente, escolha a pasta dos backups completos; ela será preservada nas próximas atualizações. O instalador também oferece iniciar o servidor com o Windows e cria atalhos na Área de Trabalho e Menu Iniciar.
3. O servidor inicia oculto em segundo plano; o atalho da Área de Trabalho abre a interface existente sem iniciar uma segunda cópia. O instalador libera as portas **TCP 3000, 3443 (HTTPS), 5000, 8000, 8080 e 8888** no Firewall do Windows.
4. **Separação dos dados**: o banco SQLite, fotos, anexos da Oficina, PDFs, XMLs, inventários e certificados permanecem em **`C:\TEC_Dados`**. Atualizações substituem somente os arquivos do programa. Backups completos reúnem Estoque e Oficina em um único ZIP.

## Opção 2: Pacote Portátil (`ControleEstoqueTEC-Windows-x64.zip`)
Para atualizar pelo painel do sistema, selecione este pacote da aba **Releases**. O arquivo “Source code (zip)” do GitHub não contém o executável e não é um pacote de atualização.
1. Extraia o `.zip` e execute `instalar_windows.bat` como **Administrador**.
2. O script instala o programa em `C:\TEC_Sistema\`, preserva `C:\TEC_Dados\` e configura o Firewall.

## Acesso pelo Celular na Rede Wi-Fi (HTTPS para Câmera)
1. Acesse **Configurações & Backup → Rede Wi-Fi, HTTPS & EXE**.
2. Leia o **QR Code HTTPS** no Chrome (Android) ou Safari (iPhone).
3. Baixe o certificado **`.crt`** (1x por aparelho) e confie nele nas configurações de segurança do celular para liberar a câmera nas leituras de **Código de Barras**, **QR Code** e **OCR de RG**.
4. O início automático pode ser alterado reinstalando e marcando/desmarcando a opção correspondente; também é possível executar `configurar_inicializacao_automatica.bat`.

> Para alterar a pasta dos backups depois da instalação, acesse **Configurações & Backup → Backup Completo**, informe um caminho acessível pelo computador servidor e salve. O navegador não consegue escolher pastas locais do servidor.
