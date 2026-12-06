# Passo a Passo para Gerar o EXE e o Setup.exe pelo GitHub Actions

1. Envie as alterações para o repositório no GitHub (`https://github.com/phelipemaciel1-prog/controle-estoque-2`).
   - Você também pode baixar o pacote completo pronto dentro do próprio sistema em **Configurações & Backup → Rede Wi-Fi, HTTPS & EXE → Baixar Kit Windows + GitHub EXE (.zip)** (visível para Administrador).
2. No GitHub, acesse a aba **Actions** → **Build ESTOQUE TEC. MOVIMENTAÇÃO (Windows x64 EXE + Setup.exe)**.
3. O workflow compila o frontend (`npm run build`), empacota o servidor Python FastAPI via PyInstaller (`ControleEstoqueTEC.exe`), gera o pacote portátil `ControleEstoqueTEC-Windows-x64.zip` (com `manifest.json`) e compila o instalador único **`EstoqueTec_Setup_v2.6.0.exe`** com Inno Setup.
4. Ao concluir (check verde), clique na execução e baixe o artefato **`ControleEstoqueTEC-Windows-x64`**.
5. **Para atualizar um computador que já tem o programa instalado**:
   - Você pode rodar o novo **`EstoqueTec_Setup_v2.6.0.exe`**, **OU**
   - Entrar como Administrador no próprio sistema em **Configurações & Backup → Atualização do Sistema**, selecionar o arquivo `.zip` ou `ControleEstoqueTEC.exe` baixado do GitHub e clicar em **Atualizar Sistema**. O sistema valida o pacote, cria um backup automático completo antes de qualquer alteração e mantém `C:\TEC_Dados` intacta.
6. *(Opcional)* Para publicar em **Releases**, crie uma tag começando com `v` (`git tag v2.6.0 && git push origin v2.6.0`).
