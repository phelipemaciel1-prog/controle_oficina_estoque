# AUDITORIA REFRIMAXX (CAMPO)

O módulo **Auditoria Refrimaxx (Campo)** registra visitas a PDVs em uma área própria, sem compartilhar tabelas, anexos ou backups com Estoque e Oficina.

## Acesso e configuração

- Um Administrador cria a conta na tela **Configurações → Usuários & Permissões**, escolhendo o perfil **AUDITOR**. Essa conta só pode consultar e registrar auditorias; o servidor também bloqueia as demais APIs para esse perfil.
- Administradores e Supervisores mantêm o acesso habitual ao sistema e também podem consultar o módulo.
- O Administrador pode alterar o título do módulo, os nomes dos campos, os títulos e rótulos do PDF, a cor de destaque, a logomarca e as perguntas do checklist. O título é salvo em maiúsculas.
- Administradores e Supervisores podem criar backups e escolher a pasta independente de dados.
- A mudança de pasta copia os dados existentes e mantém a origem; arquivos com conteúdo conflitante não são sobrescritos.

## Visitas e relatórios

Cada registro reúne nome, endereço, CNPJ, responsável, telefone e data do PDV; respostas do checklist e fotografias da fachada, produto, conexões/mangueiras e etiquetas; limpeza, localização das etiquetas, satisfação do cliente, contato, última assepsia, chamado e observações. Fotos e arquivos PDF complementares podem ser anexados. O checklist pode ser ajustado nas configurações.

Ao salvar uma visita, o sistema anexa e baixa um PDF com os dados do PDV, checklist, laudo do auditor e fotos dimensionadas lado a lado. Use os filtros por período e PDV para consultar visitas e os indicadores de satisfação. Os botões **PDF** e **Planilha** exportam os registros atualmente filtrados; os títulos e cabeçalhos usam os rótulos configurados pelo Administrador.

Os dados ficam por padrão em `C:\TEC_Dados\auditoria_campo_refrimaxx`, com fotos em `attachments`. A pasta pode ser configurada diretamente no módulo; nenhuma alteração de pasta do Estoque/Oficina é necessária.
