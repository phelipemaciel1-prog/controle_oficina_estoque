# Passo a Passo para Gerar o EXE e o Setup.exe pelo GitHub Actions

1. Envie as alterações para o repositório no GitHub (`https://github.com/phelipemaciel1-prog/controle_oficina_estoque`).
   - Você também pode baixar o pacote completo pronto dentro do próprio sistema em **Configurações & Backup → Rede Wi-Fi, HTTPS & EXE → Baixar Kit Windows + GitHub EXE (.zip)** (visível para Administrador).
2. No GitHub, acesse a aba **Actions** → **Build ESTOQUE TEC. MOVIMENTAÇÃO (Windows x64 EXE + Setup.exe)**.
3. O workflow compila o frontend (`npm run build`), executa os testes de backup, auditoria, geração de PDF e sincronização Oficina–Estoque, empacota o servidor Python FastAPI via PyInstaller (`ControleEstoqueTEC.exe`), gera o pacote portátil `ControleEstoqueTEC-Windows-x64.zip` (com `manifest.json`) e compila o instalador único **`EstoqueTec_Setup_v2.8.10.exe`** com Inno Setup.
4. Ao concluir (check verde), clique na execução e baixe o artefato **`ControleEstoqueTEC-Windows-x64`**.
5. **Para atualizar um computador que já tem o programa instalado**:
   - Você pode executar o novo **`EstoqueTec_Setup_v2.8.10.exe`**, **OU**
   - Entrar como Administrador no próprio sistema em **Configurações & Backup → Atualização do Sistema**, selecionar o arquivo `.zip` ou `ControleEstoqueTEC.exe` baixado do GitHub e clicar em **Atualizar Sistema**. O sistema valida o pacote, cria um backup completo antes de alterar os arquivos e inicia a aplicação do atualizador automaticamente; não é necessário abrir o `.bat` manualmente.
6. Para publicar uma versão permanente em **Releases**, crie e envie uma tag começando com `v` (por exemplo, `git tag v2.8.10 && git push origin v2.8.10`).
