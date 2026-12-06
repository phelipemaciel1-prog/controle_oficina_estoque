import React, { useState, useMemo } from 'react';
import {
  X,
  BookOpen,
  Search,
  Monitor,
  ClipboardList,
  PlusCircle,
  Edit3,
  Paperclip,
  CheckCircle2,
  Printer,
  FileSpreadsheet,
  Database,
  Settings,
  ZoomIn,
  Calendar,
  AlertCircle,
  Sparkles,
  Wifi,
} from 'lucide-react';

interface SystemManualModalProps {
  isOpen: boolean;
  onClose: () => void;
  systemTitle: string;
}

interface ManualSection {
  id: string;
  title: string;
  shortTitle: string;
  icon: React.ReactNode;
  summary: string;
  keywords: string;
  items: {
    subtitle: string;
    steps: string[];
    tip?: string;
  }[];
}

const MANUAL_SECTIONS: ManualSection[] = [
  {
    id: 'overview',
    title: '1. Visão Geral e Programa no PC',
    shortTitle: 'Programa no PC',
    icon: <Monitor className="w-4 h-4" />,
    summary: 'Como funciona offline, instalação no computador e atualizações sem perda de dados.',
    keywords: 'instalar pc windows offline programa atualizar versao dados',
    items: [
      {
        subtitle: 'Como instalar como programa no computador (Windows / Chrome / Edge)',
        steps: [
          'Clique no botão "Instalar PC" no topo da barra superior (ou no ícone de instalar na barra de endereço do navegador).',
          'Confirme a instalação para criar um atalho na Área de Trabalho e no Menu Iniciar.',
          'Após instalado, o sistema abre em janela própria (sem barra de navegador) e funciona mesmo sem internet.',
        ],
        tip: 'Todos os dados (OS, peças, anexos PDF/fotos, logo e cores) ficam gravados localmente no seu computador.',
      },
      {
        subtitle: 'Como atualizar o programa sem perder seus dados',
        steps: [
          'Quando houver uma nova versão disponível, o botão "Atualizar" no topo ficará piscando em verde ("Atualizar Agora!").',
          'Você também pode clicar em "Atualizar" a qualquer momento para verificar e aplicar melhorias.',
          'Seus dados são preservados e migrados automaticamente entre versões.',
        ],
        tip: 'Antes de grandes mudanças ou se trocar de computador/endereço, faça um Backup Completo (.json) para segurança extra.',
      },
    ],
  },
  {
    id: 'controle-geral',
    title: '2. Controle Geral (OS em Aberto) & Zoom',
    shortTitle: 'Controle Geral & Zoom',
    icon: <ClipboardList className="w-4 h-4" />,
    summary: 'Busca, filtros por coluna, ordenação, cores por situação e controle de zoom da tabela.',
    keywords: 'controle geral tabela filtro busca ordenar reprocesso orcamento zoom tela',
    items: [
      {
        subtitle: 'O que aparece no Controle Geral',
        steps: [
          'Mostra todas as Ordens de Serviço em aberto (incluindo OS Orçamento e OS Reprocesso lado a lado).',
          'Ordens com Situação "CONCLUIDO" / "PRONTO PARA RETIRADA" ou Status "ENCERRADA" / "OK" vão automaticamente para a aba Concluídos / Encerrados.',
        ],
      },
      {
        subtitle: 'Dar Zoom na Tela de OS',
        steps: [
          'Na barra da tela de Controle Geral e na tela de Concluídos, utilize os botões de Zoom (-, %, +) ou escolha um percentual rápido (70% a 140%).',
          'Diminua o zoom (ex: 75% ou 85%) para enxergar mais colunas de uma só vez em telas menores, ou aumente (ex: 115% ou 125%) para facilitar a leitura.',
          'O nível de zoom escolhido fica salvo automaticamente para os próximos acessos.',
        ],
      },
      {
        subtitle: 'Filtros, Busca Rápida e Ordenação',
        steps: [
          'Use a caixa "Busca rápida" no topo para procurar por OS Orçamento, OS Reprocesso, RG, Logo, Modelo ou Peças.',
          'Logo abaixo dos títulos de cada coluna existem filtros individuais (Data, CDD, Orç., Reproc., RG, Logo, Modelo, Parecer, Checklist, Status e Situação).',
          'Clique em qualquer título de coluna para ordenar de A-Z / Z-A ou por data crescente/decrescente.',
          'Clique em "Limpar Filtros" sempre que quiser voltar a exibir todas as OS.',
        ],
      },
    ],
  },
  {
    id: 'nova-os',
    title: '3. Nova OS, Datas e Seleção de Peças',
    shortTitle: 'Nova OS & Datas',
    icon: <PlusCircle className="w-4 h-4" />,
    summary: 'Cadastro de nova OS com campos limpos, bloqueio de duplicidade, mini calendário e peças.',
    keywords: 'nova os cadastrar duplicada calendario data dd/mm/aaaa pecas multipla',
    items: [
      {
        subtitle: 'Cadastrar uma Nova OS',
        steps: [
          'Clique no botão "Nova OS" no canto superior direito.',
          'Os seletores (CDD, Logo, Parecer, Checklist, Status e Situação) vêm em branco para evitar preenchimento errado por descuido.',
          'Preencha pelo menos OS Orçamento e RG (obrigatórios). Se houver OS Reprocesso, preencha no campo específico.',
          'O sistema bloqueia automaticamente números de OS Orçamento ou OS Reprocesso já cadastrados (pode ser ajustado em Configurações).',
        ],
      },
      {
        subtitle: 'Usar Datas (DD/MM/AAAA) e Mini Calendário',
        steps: [
          'Todos os campos de data usam o padrão brasileiro Dia/Mês/Ano (DD/MM/AAAA).',
          'Você pode digitar os números diretamente (as barras "/" são inseridas automaticamente) ou clicar no ícone de calendário para abrir o mini calendário.',
          'No mini calendário você pode trocar o mês/ano, clicar em um dia, clicar em "Hoje" para preencher a data atual ou "Limpar".',
        ],
      },
      {
        subtitle: 'Selecionar Múltiplas Peças',
        steps: [
          'Use o filtro "Filtrar peças do catálogo..." dentro da janela da OS e clique nas peças aplicadas.',
          'O campo "Resumo das Peças" é preenchido automaticamente com tudo que você marcou (e pode ser ajustado manualmente se desejar).',
        ],
      },
    ],
  },
  {
    id: 'edicao-massa',
    title: '4. Edição Direta na Tabela & Alterações em Massa',
    shortTitle: 'Edição & Massa',
    icon: <Edit3 className="w-4 h-4" />,
    summary: 'Como editar qualquer célula clicando nela e como alterar dezenas de linhas juntas.',
    keywords: 'editar celula direto tabela massa selecionar varias linhas excluir concluir reabrir',
    items: [
      {
        subtitle: 'Editar diretamente na célula da tabela',
        steps: [
          'Clique diretamente sobre qualquer célula da tabela (Data, CDD, OS Orçamento, OS Reprocesso, RG, Logo, Modelo, Parecer, Checklist, Status, Situação ou Resumo de Peças).',
          'Para textos e datas: digite ou escolha no calendário e pressione Enter ou clique fora para salvar (Esc cancela).',
          'Para listas (CDD, Status, Situação, Parecer, etc.): selecione a nova opção e ela salva imediatamente.',
        ],
        tip: 'Se digitar uma OS que já existe em outro registro, o sistema avisará e bloqueará a duplicação.',
      },
      {
        subtitle: 'Alterações em Massa (várias OS de uma vez)',
        steps: [
          'Marque as caixas de seleção à esquerda das linhas desejadas (ou marque a caixa do cabeçalho para selecionar toda a página).',
          'Na barra azul que aparece acima da tabela, você também pode clicar em "Selecionar todas filtradas" para marcar todas as OS do filtro atual.',
          'Escolha o campo em "Alterar em massa", informe/selecione o novo valor e clique em "Aplicar".',
          'Nessa mesma barra você também pode Concluir, Reabrir, Imprimir ou Excluir todas as OS marcadas.',
        ],
      },
    ],
  },
  {
    id: 'anexos',
    title: '5. Anexos da OS (7 Arquivos PDF e Imagens)',
    shortTitle: 'Anexos (PDF/Fotos)',
    icon: <Paperclip className="w-4 h-4" />,
    summary: 'Anexar até 7 arquivos por OS com nome padronizado e visualizador interno.',
    keywords: 'anexo arquivo pdf foto imagem checklist equip rg pronto visualizar abrir',
    items: [
      {
        subtitle: 'Arrastar, Colar do WhatsApp (Ctrl+V) ou Procurar da Pasta',
        steps: [
          'Ao criar ou editar uma OS, você tem 7 espaços opcionais: Checklist, Foto do Equipamento, Foto/Doc. do RG, Equipamento Pronto, Outros 1, Outros 2 e Outros 3.',
          'Arrastar: arraste uma imagem/PDF direto de uma pasta do seu computador OU do navegador para cima do quadro desejado.',
          'WhatsApp Web / Print: clique com o botão direito na imagem do Zap -> "Copiar imagem" e aperte Ctrl+V na janela da OS (ou clique no botão Colar do slot).',
          'Cada arquivo é salvo automaticamente com o número da OS (ex: 14200100_CHECKLIST.pdf).',
        ],
      },
      {
        subtitle: 'Pasta de Anexos & Pasta Real no Windows',
        steps: [
          'Clique em "Pasta Anexos" no topo do sistema para abrir todas as pastas organizadas por OS.',
          'Na aba "Pasta do PC", você pode vincular uma pasta real do seu Windows (ex: Documentos/Fotos_Oficina). Todos os novos anexos passarão a ser salvos automaticamente lá dentro para você abrir manualmente pelo Windows Explorer sempre que quiser!',
          'Você também pode clicar no botão "Pasta" dentro de qualquer slot da OS para procurar uma foto diretamente na pasta vinculada.',
        ],
      },
      {
        subtitle: 'Abrir PDF e Fotos dentro do próprio programa',
        steps: [
          'Clique no ícone de olho para abrir o PDF ou a imagem em tela cheia dentro do próprio sistema.',
          'Para imagens, o visualizador permite dar zoom e girar; para PDFs, exibe o documento completo com opção de baixar.',
        ],
      },
    ],
  },
  {
    id: 'concluidos',
    title: '6. Aba Concluídos / Encerrados',
    shortTitle: 'Concluídos',
    icon: <CheckCircle2 className="w-4 h-4" />,
    summary: 'Como encerrar uma OS, controlar Data de Finalização e reabrir se necessário.',
    keywords: 'concluido encerrada finalizar data finalizacao reabrir voltar controle geral',
    items: [
      {
        subtitle: 'Como uma OS vai para Concluídos',
        steps: [
          'Clique no botão verde de check (Concluir OS) na linha da tabela ou clique em "Salvar e Concluir OS" ao editar.',
          'Também vai automaticamente sempre que você mudar a Situação Atual para "CONCLUIDO" / "PRONTO PARA RETIRADA" ou o Status da OS para "ENCERRADA" / "OK" / "CONCLUIDO".',
          'A Data Finalização é preenchida automaticamente com a data de hoje (DD/MM/AAAA) caso esteja vazia, e pode ser editada depois.',
        ],
      },
      {
        subtitle: 'Como Reabrir uma OS encerrada',
        steps: [
          'Na aba "Concluídos / Encerrados", clique no botão de seta circular (Reabrir OS) na linha desejada ou use o botão "Reabrir" na barra em massa.',
          'A OS volta imediatamente para o Controle Geral em andamento.',
        ],
      },
    ],
  },
  {
    id: 'impressao',
    title: '7. Impressão de Linhas Selecionadas',
    shortTitle: 'Impressão',
    icon: <Printer className="w-4 h-4" />,
    summary: 'Imprimir ou gerar PDF apenas das OS marcadas em formato Tabela ou Fichas.',
    keywords: 'imprimir impressao pdf linhas selecionadas tabela fichas relatorio logo',
    items: [
      {
        subtitle: 'Como imprimir várias OS selecionadas',
        steps: [
          'Marque as caixas de seleção das OS que deseja imprimir (tanto no Controle Geral quanto em Concluídos).',
          'Clique em "Imprimir Linhas" na barra de seleção (ou em "Etiquetas Pimaco 4083" para imprimir até 10 etiquetas QR por folha Carta).',
          'Escolha entre o modo "Tabela" (lista compacta) ou "Fichas" (blocos individuais detalhados).',
          'Se você cadastrou uma Logo nas Configurações, ela aparecerá automaticamente no cabeçalho do relatório impresso.',
          'Clique em "Imprimir Agora" e escolha sua impressora ou "Salvar como PDF". Se estiver usando em modo pré-visualização e o navegador bloquear a janela de impressão, clique em "Baixar p/ Imprimir" para abrir o arquivo pronto direto no Chrome/Edge.',
        ],
      },
    ],
  },
  {
    id: 'excel',
    title: '8. Importar e Exportar Planilhas (XLSX / CSV)',
    shortTitle: 'Excel (XLSX)',
    icon: <FileSpreadsheet className="w-4 h-4" />,
    summary: 'Baixar modelo Excel, importar em massa e exportar relatório com todas as abas.',
    keywords: 'excel xlsx csv importar exportar planilha modelo',
    items: [
      {
        subtitle: 'Importar Planilha',
        steps: [
          'Clique em "Importar" no topo. Você pode baixar o "Modelo XLSX" pronto com todas as colunas e catálogo de peças.',
          'Envie o arquivo .xlsx / .xls / .csv ou cole linhas copiadas direto do Excel.',
          'Escolha "Adicionar aos registros atuais" (recomendado; ignora OS duplicadas automaticamente) ou "Substituir base atual".',
        ],
      },
      {
        subtitle: 'Exportar XLSX',
        steps: [
          'Clique em "Exportar XLSX" no topo para baixar uma planilha Excel completa com 3 abas: Controle Geral, Concluídos e Todos os Registros.',
        ],
      },
    ],
  },
  {
    id: 'backup',
    title: '9. Backup Completo e Recuperação',
    shortTitle: 'Backup & Dados',
    icon: <Database className="w-4 h-4" />,
    summary: 'Backup .json com OS, peças, anexos, logo e recuperação de versões antigas.',
    keywords: 'backup restaurar json anexo recuperacao versao antiga pc',
    items: [
      {
        subtitle: 'Exportar e Restaurar Backup Completo (.json)',
        steps: [
          'Clique em "Backup" no topo para abrir a central de proteção de dados.',
          'Clique em "Baixar Backup Completo (.json)" para salvar um único arquivo contendo TODAS as OS, Peças, Configurações, Logo, Cores e todos os Anexos (PDF/Fotos).',
          'Para restaurar em outro PC ou recuperar dados, clique em "Selecionar Backup (.json)" e escolha entre Substituir tudo ou Mesclar apenas as OS novas.',
        ],
        tip: 'Guarde periodicamente uma cópia do arquivo .json em pendrive, Google Drive ou e-mail para nunca perder nada mesmo se formatar o computador.',
      },
      {
        subtitle: 'Recuperar dados de versões anteriores neste PC',
        steps: [
          'Na janela de Backup, se existir qualquer registro salvo por uma versão anterior instalada neste computador, aparecerá a caixa "Dados de Versões Anteriores Encontrados Neste PC" com botões para Mesclar ou Restaurar.',
        ],
      },
    ],
  },
  {
    id: 'config',
    title: '10. Configurações, Logo, Cores, Peças e Dashboard',
    shortTitle: 'Config. & Logo/Cores',
    icon: <Settings className="w-4 h-4" />,
    summary: 'Personalizar logo, cores padrão, editar listas de opções, catálogo de peças e dashboard.',
    keywords: 'configuracoes logo cor tema situacao editar opcoes cdd marca parecer catalogo pecas dashboard',
    items: [
      {
        subtitle: 'Logo Personalizada e Cores Padrão',
        steps: [
          'Clique no ícone de Engrenagem (Configurações) no topo.',
          'Na aba "Geral, Logo & Cores", envie a imagem da sua logo (PNG, JPG ou SVG) — ela aparecerá na barra superior e nos relatórios impressos.',
          'Altere as Cores do Tema (Topo, Destaque/Botões e Fundo da Tela) usando os seletores ou os temas prontos.',
          'Personalize as Cores Padrão por Situação (Fundo, Borda e Texto de cada status da linha) ou clique em "Restaurar Cores Padrão".',
        ],
      },
      {
        subtitle: 'Adicionar, Editar e Excluir Opções das Listas',
        steps: [
          'Nas demais abas das Configurações (CDD, Logo, Modelos, Parecer, Checklist, Status OS, Situação, Técnicos e Tipos QR), você pode adicionar novos itens, clicar no lápis para renomear um item já criado ou na lixeira para remover.',
          'Ao renomear um item (ex: corrigir um nome de CDD ou Parecer), todas as OS que já usavam aquele texto são atualizadas automaticamente.',
        ],
      },
      {
        subtitle: 'Catálogo de Peças & Dashboard',
        steps: [
          'Na aba "Catálogo de Peças", gerencie a lista oficial de peças que aparece ao preencher uma OS.',
          'Na aba "Dashboard", acompanhe gráficos e contadores em tempo real por CDD, Status, Parecer, Logos e Peças mais trocadas.',
        ],
      },
    ],
  },
  {
    id: 'modulos-avancados',
    title: '11. Módulos Avançados (Ativar, Desativar e Editar)',
    shortTitle: 'Módulos Avançados',
    icon: <Sparkles className="w-4 h-4" />,
    summary: 'Prontuário por RG, SLA de atraso, WhatsApp, Técnico/Checklist/Linha do Tempo, Estoque, QR Code e Lembrete de Backup.',
    keywords: 'prontuario rg sla atraso whatsapp tecnico checklist historico timeline estoque qr code etiqueta lembrete backup modulos configuravel',
    items: [
      {
        subtitle: 'Tudo Editável e Desativável nas Configurações',
        steps: [
          'Abra Configurações (ícone de Engrenagem) > aba "Geral, Logo & Cores" > bloco "Módulos & Recursos do Sistema".',
          'Você pode marcar ou desmarcar individualmente cada um dos 7 módulos e ajustar prazos (SLA, dias de garantia e dias para lembrete de backup).',
          'Também existem abas próprias para cadastrar, editar ou remover Técnicos Responsáveis e Itens do Checklist Técnico de Refrigeração.',
        ],
      },
      {
        subtitle: '1) Prontuário / Histórico por RG e Alerta de Retorno',
        steps: [
          'Quando um mesmo RG tiver mais de uma OS, um selo numérico aparece ao lado do RG na tabela e um alerta de garantia/reincidência aparece ao abrir a OS.',
          'Clique no selo ou em "Ver Prontuário" para enxergar todas as OS anteriores daquele equipamento, peças já trocadas e técnicos.',
        ],
      },
      {
        subtitle: '2) SLA de Atendimento (Dias em Aberto)',
        steps: [
          'Mostra automaticamente quantos dias cada OS está aberta em Controle Geral (verde, amarelo para atenção e vermelho para crítico) e libera o filtro rápido "Atrasadas".',
        ],
      },
      {
        subtitle: '3) Enviar / Copiar Resumo para WhatsApp em 1 Clique',
        steps: [
          'Clique no ícone verde de WhatsApp na tabela, no resumo da OS ou dentro da edição da OS.',
          'A mensagem traz por padrão apenas OS Orçamento, RG, Logo e, se houver, OS de Reprocesso e Status (detalhes extras são opcionais).',
        ],
      },
      {
        subtitle: '4) Técnico, Checklist Técnico de Refrigeração e Linha do Tempo',
        steps: [
          'Atribua o Técnico Responsável pela OS (também editável na tabela e em massa), marque os testes técnicos (compressor, degelo, vedação, gás, termostato etc.) e registre a Temperatura Final.',
          'Toda alteração de status, situação ou edição fica registrada automaticamente na Linha do Tempo da OS.',
        ],
      },
      {
        subtitle: '5) Estoque Mínimo de Peças & 6) Etiqueta QR Pimaco 4083 (até 10/folha) & 7) Lembrete de Backup',
        steps: [
          'No Catálogo de Peças, controle Quantidade e Estoque Mínimo, filtre itens em falta, exporte Lista de Compras em XLSX e opcionalmente habilite a baixa automática ao salvar OS.',
          'Ao clicar no ícone de QR Code de uma única linha, abre somente a etiqueta daquela OS. Para imprimir várias de uma vez, marque até 10 linhas na tabela e clique em "Etiquetas Pimaco 4083" (folha Carta 50,8 × 101,6 mm). Antes de imprimir, edite o tipo no QR (SUCATA, TROCA DE PEÇA, HIGIENIZAÇÃO etc.) e escolha a posição inicial.',
          'Quando passar o prazo configurado sem download de backup manual (.json), o botão Backup no topo destaca um aviso visual.',
        ],
      },
    ],
  },
  {
    id: 'uso-em-rede',
    title: '12. Uso em Rede Local (Vários PCs / Celulares)',
    shortTitle: 'Uso em Rede',
    icon: <Wifi className="w-4 h-4" />,
    summary: 'Como conectar vários computadores e celulares na mesma rede Wi-Fi ou cabo compartilhando OS, peças e anexos.',
    keywords: 'rede lan wifi servidor varios pcs computadores sincronizar compartilhar ip porta 3000 firewall anexos',
    items: [
      {
        subtitle: 'Como funciona o sistema em Rede Local',
        steps: [
          'O sistema possui um servidor integrado que salva o banco de dados compartilhado (data/oficina-db.json) e todos os anexos (data/attachments/) no PC principal (Servidor).',
          'Sempre que você abre pelo endereço de rede do PC principal, o botão "Rede" no topo fica verde indicando que a sincronização automática está ativa.',
        ],
      },
      {
        subtitle: 'Como conectar outros PCs, notebooks e celulares da oficina',
        steps: [
          'No computador principal onde o servidor está rodando, clique no botão "Rede" na barra superior.',
          'Copie o endereço exibido em "Endereços para abrir em outros PCs ou Celulares" (por exemplo: http://192.168.1.50:3000).',
          'Nos outros computadores ou celulares conectados ao mesmo Wi-Fi ou cabo de rede da oficina, abra o Chrome ou Edge e acesse esse endereço.',
          'Você também pode instalar como aplicativo ("Instalar PC") em cada máquina da rede; todas continuarão lendo e gravando no mesmo servidor.',
        ],
        tip: 'Se outros computadores não conseguirem acessar o endereço, verifique no PC Servidor o Firewall do Windows e libere conexões de entrada na porta TCP 3000 (ou marque a rede como "Rede Privada").',
      },
      {
        subtitle: 'Sincronização em tempo real e segurança',
        steps: [
          'Toda OS criada, editada ou concluída em um computador aparece automaticamente nos demais em poucos segundos (ou na hora ao clicar em "Sincronizar" dentro do botão Rede).',
          'Anexos (PDF e fotos) enviados por qualquer computador ficam salvos na pasta data/attachments do servidor e podem ser abertos por todos.',
          'Mesmo que o cabo de rede caia temporariamente, os dados continuam salvos localmente no navegador até a conexão voltar.',
        ],
      },
    ],
  },
];

export const SystemManualModal: React.FC<SystemManualModalProps> = ({
  isOpen,
  onClose,
  systemTitle,
}) => {
  const [selectedId, setSelectedId] = useState<string>(MANUAL_SECTIONS[0].id);
  const [search, setSearch] = useState('');

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return MANUAL_SECTIONS;
    return MANUAL_SECTIONS.filter(
      s =>
        s.title.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.keywords.toLowerCase().includes(q) ||
        s.items.some(
          it =>
            it.subtitle.toLowerCase().includes(q) ||
            it.steps.some(st => st.toLowerCase().includes(q)) ||
            (it.tip && it.tip.toLowerCase().includes(q))
        )
    );
  }, [search]);

  if (!isOpen) return null;

  const activeSection =
    filteredSections.find(s => s.id === selectedId) || filteredSections[0] || null;

  return (
    <div className="no-print fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800">
        {/* Header */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-5 sm:px-6 py-4 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center space-x-3 min-w-0">
            <div
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-white shadow shrink-0"
            >
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold truncate">
                Manual Completo do Sistema — {systemTitle}
              </h3>
              <p className="text-xs text-amber-300 truncate">
                Guia passo a passo de todas as funções, atalhos, zoom, datas, anexos, backup e configurações
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition shrink-0"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Search Bar */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Pesquisar no manual (ex: zoom, calendário, anexo, backup, logo, reabrir, imprimir)..."
              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-10 pr-4 py-2 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>
          <div className="flex items-center space-x-2 text-[11px] font-bold text-slate-500 dark:text-slate-300 shrink-0">
            <span className="inline-flex items-center space-x-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 rounded-lg">
              <ZoomIn className="w-3.5 h-3.5 text-amber-600" />
              <span>Zoom na OS</span>
            </span>
            <span className="inline-flex items-center space-x-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 rounded-lg">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>DD/MM/AAAA</span>
            </span>
          </div>
        </div>

        {/* Body: Sidebar + Content */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
          {/* Sidebar Navigation */}
          <aside className="md:w-72 bg-slate-50/70 dark:bg-slate-950/50 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 p-3 overflow-x-auto md:overflow-y-auto shrink-0">
            <div className="flex md:flex-col gap-1.5">
              {filteredSections.map(sec => {
                const isActive = activeSection?.id === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setSelectedId(sec.id)}
                    style={isActive ? { backgroundColor: 'var(--tec-primary)' } : undefined}
                    className={`flex items-center space-x-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-bold transition whitespace-nowrap md:whitespace-normal shrink-0 ${
                      isActive
                        ? 'text-white shadow-sm'
                        : 'bg-white dark:bg-slate-900 md:bg-transparent text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 border md:border-0 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <span className={isActive ? 'text-amber-400' : 'text-slate-500 dark:text-slate-400'}>
                      {sec.icon}
                    </span>
                    <span className="leading-snug">{sec.title}</span>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Content Area */}
          <div className="flex-1 p-5 sm:p-6 overflow-y-auto bg-white dark:bg-slate-900 space-y-5 text-slate-700 dark:text-slate-200">
            {!activeSection ? (
              <div className="text-center py-12 text-slate-400">
                <AlertCircle className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                <p className="text-sm font-semibold">
                  Nenhum tópico encontrado para "{search}".
                </p>
              </div>
            ) : (
              <>
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div className="inline-flex items-center space-x-2 text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2.5 py-1 rounded-lg mb-2">
                    {activeSection.icon}
                    <span>{activeSection.shortTitle}</span>
                  </div>
                  <h2 className="text-xl font-black text-slate-900 dark:text-slate-100">{activeSection.title}</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{activeSection.summary}</p>
                </div>

                <div className="space-y-4">
                  {activeSection.items.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-4 sm:p-5 space-y-3"
                    >
                      <h4 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100">
                        {item.subtitle}
                      </h4>
                      <ul className="space-y-2">
                        {item.steps.map((step, sIdx) => (
                          <li key={sIdx} className="flex items-start space-x-2.5 text-xs sm:text-sm">
                            <span className="w-5 h-5 rounded-full bg-amber-500 text-white font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                              {sIdx + 1}
                            </span>
                            <span className="text-slate-700 dark:text-slate-300 leading-relaxed">{step}</span>
                          </li>
                        ))}
                      </ul>
                      {item.tip && (
                        <div className="bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200 px-3.5 py-2.5 rounded-xl text-xs font-semibold">
                          <strong>Dica:</strong> {item.tip}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            {filteredSections.length} seções disponíveis no manual
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: 'var(--tec-primary)' }}
            className="px-5 py-2 hover:opacity-90 text-white rounded-xl text-xs sm:text-sm font-bold transition"
          >
            Fechar Manual
          </button>
        </div>
      </div>
    </div>
  );
};
