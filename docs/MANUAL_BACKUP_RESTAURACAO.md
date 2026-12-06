# Manual de Backup, Restauração e Atualização Segura – TEC

- **Pasta Isolada de Dados**: Todos os dados ficam fora da pasta do programa, em **`C:\TEC_Dados`** (ou pasta configurada pelo Administrador em `Rede Wi-Fi, HTTPS & EXE`).
- **Backup Manual Completo**: Em *Configurações & Backup → Backup & Restauração*, clique em **Gerar Backup Agora** para criar um `.zip` com `tec_estoque.db`, fotografias, anexos da Oficina, PDFs, XMLs, planilhas, certificados e configurações.
- **Backup Automático**:
  - Diário às `23:00` (mantendo os últimos 14 por padrão).
  - Preventivo automático **antes de importações**, **antes de migrações de banco** e **antes de cada atualização do sistema**.
- **Restauração e Reversão (Rollback)**:
  - Em *Backup & Restauração*, envie qualquer `.zip` para validar o manifesto antes de restaurar (um snapshot de segurança da base atual é salvo antes).
  - Em *Atualização do Sistema* (Administrador), cada atualização aplicada fica registrada no histórico com botão **Reverter para Backup**.
