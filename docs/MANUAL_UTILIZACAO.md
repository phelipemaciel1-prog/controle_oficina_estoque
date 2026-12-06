# Manual de Utilização – ESTOQUE TEC. MOVIMENTAÇÃO

## Acesso Inicial
- **admin** / `tec1234` (Administrador)
- **supervisor** / `sup1234` (Supervisor)
- **operador** / `op1234` (Operador)
- **consulta** / `con1234` (Somente Consulta)
*(Altere as senhas e configure as 27 permissões individuais em Configurações & Backup → Usuários & Permissões).*

## Principais Módulos
- **Painel de Estoque**: Exibe as colunas do Log Smart com reordenação e presets. Permite editar individualmente ou em lote, marcar equipamentos (`Observação`, `Retrabalho`, `Aguardando Avaliação`, etc.), imprimir etiquetas **Pimaco 4083** com **Código de Barras** ou **Ver no QR code**, e abrir o **Prontuário Unificado** por RG (incluindo aba **Oficina (OS)**).
- **Oficina (OS)**: Controle de Ordens de Serviço (Orçamento/Reprocesso, Peças, Fotos/Anexos, Etiquetas QR Code, Impressão em Lote, Compartilhamento WhatsApp e Catálogo de Peças) integrado em tempo real com o Estoque.
- **Busca Global (`Ctrl+K`) & Alertas**: Pesquisa rápida simultânea em Estoque Ativo, Histórico de Saídas e Oficina (OS), além do sino de Alertas Operacionais (OS atrasadas, equipamentos há vários dias em manutenção, peças baixas e pendências de inventário/importação) e Log de Auditoria Global.
- **Scanner / OCR & Leitura Sonora**:
  - 3 modos na câmera: **Códigos de Barras**, **QR Code** (lê RG simples ou QR completo da Oficina) e **OCR de RG** (faixa horizontal centralizada com botão **Capturar RG (OCR)** e limpeza automática de palavras da placa).
  - Feedback sonoro em **3 tons distintos** (`válido`, `duplicado`, `não encontrado`) + opção **Ver no QR code** na consulta.
- **Inventário**: Contagem simultânea entre PC e celulares via Wi-Fi com barra de progresso, prevenção de leitura duplicada (exige confirmação de Supervisor/Admin com motivo), fila **Para Conferir** para códigos não cadastrados e exportação/aprovação.
- **Importar Log Smart, Sucatas/Fiscal & Relatórios PDF**: Conferência de versões `.xlsx`/`.xls`/`.csv`, controle de NF Retorno/Armazenagem, controle de sucatas, histórico de saídas e PDFs configuráveis (checkboxes para escolher quais seções imprimir).
- **Atualização do Sistema (Administrador)**: Em *Configurações & Backup → Atualização do Sistema*, envie o `.zip` ou `.exe` do GitHub para atualizar mantendo `C:\TEC_Dados` intacta com backup automático e opção de reversão.
