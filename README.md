# ESTOQUE TEC. MOVIMENTAÇÃO

Sistema completo de controle de estoque, inventário em rede Wi-Fi local, conferência de planilhas Log Smart, controle fiscal e geração de executável Windows 10/11 (64-bit). A versão 2.8.10 evita que um celular inicialize ou substitua o estado compartilhado da Oficina com uma lista local vazia; também preserva OS locais quando o servidor retorna vazio, além das proteções de sincronização da v2.8.9.

Consulte [o manual da Auditoria Campo](docs/MANUAL_AUDITORIA_CAMPO.md) para configurar o perfil Auditor, o checklist e a pasta independente de dados.

## Como gerar o `.exe` pelo GitHub Actions

1. Faça login como **Administrador** no sistema e baixe o pacote completo em **Configurações & Backup → Rede Wi-Fi, Pastas & EXE → Baixar Kit Windows + GitHub EXE (.zip)**.
2. Extraia o arquivo `.zip` em uma pasta no seu computador.
3. Crie um repositório no GitHub (ex.: `estoque-tec-movimentacao`).
4. Envie os arquivos extraídos para a branch `main` usando os comandos do Git (ou upload direto mantendo a pasta `.github/workflows/build-exe.yml`).
5. No GitHub, acesse a aba **Actions → Build ESTOQUE TEC. MOVIMENTAÇÃO (Windows x64 EXE)**, aguarde concluir e baixe o artefato **ControleEstoqueTEC-Windows-x64**.
6. No Windows, extraia o pacote baixado e execute `instalar_windows.bat` como Administrador.
