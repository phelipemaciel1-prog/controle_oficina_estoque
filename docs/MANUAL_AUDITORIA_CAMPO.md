# Auditoria Campo

O módulo **Auditoria Campo Refrimaxx** registra visitas a PDVs em uma área própria, sem compartilhar tabelas, anexos ou backups com Estoque e Oficina.

## Acesso e configuração

- Um Administrador cria a conta na tela **Configurações → Usuários & Permissões**, escolhendo o perfil **AUDITOR**. Essa conta só pode consultar e registrar auditorias; o servidor também bloqueia as demais APIs para esse perfil.
- Administradores e Supervisores mantêm o acesso habitual ao sistema e também podem consultar o módulo.
- Administradores e Supervisores podem personalizar a identificação do módulo, ativar/desativar perguntas e escolher a pasta independente de dados.
- A mudança de pasta copia os dados existentes e mantém a origem; arquivos com conteúdo conflitante não são sobrescritos.

## Visitas e relatórios

Cada registro reúne nome, endereço, CNPJ, responsável, telefone e data do PDV; respostas do checklist e fotografias da fachada, produto, conexões/mangueiras e etiquetas; limpeza, localização das etiquetas, satisfação do cliente, contato, última assepsia e número de chamado. Fotos e arquivos PDF complementares podem ser anexados. O checklist pode ser ajustado nas configurações.

Use os filtros por período e PDV para consultar visitas e os indicadores de satisfação. Os botões **PDF** e **Planilha** exportam os registros atualmente filtrados.

Os dados ficam por padrão em `C:\TEC_Dados\auditoria_campo_refrimaxx`, com fotos em `attachments`. A pasta pode ser configurada diretamente no módulo; nenhuma alteração de pasta do Estoque/Oficina é necessária.
