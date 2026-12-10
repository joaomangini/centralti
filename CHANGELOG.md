# Changelog

Todas as mudanças relevantes do CentralTI.
Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/).

## [0.9.1] — 2026-12-10

### Corrigido

- **Nível de toner**: considera só o cartucho de toner; cilindro (drum), toner usado,
  fusor etc. não entram mais no menor nível nem no alerta de toner baixo.
- **Brother**: o nível do toner agora é lido pela MIB própria (a padrão só informa
  "sem nível").
- **Leitura SNMP**: contador e número de série pedidos separadamente (um OID ausente
  derrubava o contador), tabela de suprimentos lida por colunas, tempo de espera
  maior, e a leitura automática pula impressoras com IP "USB".

## [0.9.0] — 2026-12-05

### Adicionado

- **Acesso pelo navegador** (desligado por padrão, em Configurações): login com
  usuário e senha, perfis leitura/operador/admin, lista de IPs permitidos, VNC pelo
  navegador, relatórios para baixar e atualização em tempo real. Senhas VNC nunca
  vão ao navegador; o histórico pela web só acrescenta registros.
- **Ações em lote** nas máquinas (reiniciar, desligar, bloquear etc.) e sonda VNC.
- **Monitoramento mais rápido** (ping e WMI em fases, cache) com filtros, ordenação,
  limites de CPU/RAM, alerta de offline e exportação em Excel/CSV.
- **Importação com mesclagem** (CSV e formato WayMon) sem apagar o que já existe.

### Removido

- **Licenciamento/ativação**: o app abre direto, sem chave.

### Segurança

- Limite de tentativas de login também por conta; sessões web encerradas cortam o
  fluxo de eventos; log sem quebras de linha forjadas.

## [0.6.0] — 2026-11-20

### Alterado

- **Monitoramento reformulado por perfil (setor):** barra de perfis no topo; ao
  escolher um perfil aparecem só as máquinas dele (com as telas ao vivo). Sem
  perfil escolhido, um relatório geral com KPIs, gráficos de disponibilidade e
  de uso médio (CPU/RAM) por perfil e uma tabela clicável.
- **Visualizador VNC** maior e com botão **"Tamanho real"** (1:1, mais nítido).
- **Estoque de toner** mostra quantos estão "em uso" por modelo.
- Electron atualizado de 33 para **45.2.3**.
- Janelas com **sandbox** do renderer ativado; navegação para fora do app, janelas
  novas e pedidos de permissão (câmera, microfone…) bloqueados.
- "Ver máquina" na aba Problemas também abre máquinas sem setor (perfil "Sem setor").

### Corrigido

- **Monitoramento:** CPU/RAM/disco de uma máquina cujo WMI passou a falhar nunca
  eram apagados, porque a idade era medida pela última _tentativa_ e não pelo
  último _sucesso_.
- **Cadastro:** ao editar um registro, um campo esvaziado voltava ao valor padrão
  (ex.: senha VNC `teste`).
- **Inventário:** a busca casava com texto interno dos resultados SNMP (`[object Object]`).
- **Estoque baixo:** Dashboard e Pendências usavam regras diferentes; agora ambos
  contam só o que está "Em estoque".
- **Ping:** host começando com `-` era lido pelo ping como opção; agora é validado antes.
- **Ações remotas:** o atraso do `shutdown.exe` é validado (inteiro de 0 a 600 s).
- **Importar backup:** arquivo JSON inválido agora mostra erro em vez de falhar em silêncio.
- Timers pendurados na ponte VNC (tokens) e no envio do WhatsApp.
- WhatsApp: o listener de eventos podia ficar órfão ao sair da aba rápido.
- Escape de aspas simples no HTML gerado pela UI.

## [0.5.2] — 2026-08-13

### Corrigido

- **Ações ficavam sem nome depois de cadastrar os operadores.** Ao cadastrar o
  primeiro operador, o app passava a _exigir_ login mas não pedia o PIN até ser
  reaberto. Nesse intervalo ninguém estava autenticado e tudo o que fosse feito
  (inclusive abrir chamado de toner ou reparo) era gravado **sem identificação**,
  em silêncio. Agora o PIN é pedido imediatamente após o cadastro.
- **Remover o operador que estava logado não encerrava a sessão** — as ações
  seguintes continuariam sendo gravadas no nome de alguém que já não existia.

## [0.5.1] — 2026-08-13

### Adicionado

- **Aba Histórico** (Relatórios → Histórico): tudo o que foi feito no app —
  cadastros, edições, remoções, pedidos de toner e reparo ao fornecedor, ações
  remotas e importações — **com o nome de quem fez**. Filtros por período,
  pessoa, tipo de ação e busca livre; exporta para Excel com uma aba extra de
  resumo por pessoa. Até agora o autor era gravado mas só aparecia em Chamados.
- **Sair sozinho por inatividade** (Configurações → Operadores, padrão 10 min,
  0 desliga). Num PC compartilhado, sem isso tudo o que os colegas fizessem
  saía no nome de quem abriu o app de manhã. Não interrompe quem está com um
  formulário aberto.

## [0.5.0] — 2026-08-13

### Corrigido (crítico — perda de dados)

- **Arquivo de dados podia corromper** quando duas gravações aconteciam ao
  mesmo tempo (o usuário salvando enquanto a leitura automática das impressoras
  também salvava): as duas escreviam no mesmo arquivo temporário e o conteúdo
  se misturava. As gravações passaram a ser enfileiradas.
- **Banco danificado fazia o app abrir vazio, sem avisar** — e o primeiro
  cadastro apagava de vez o arquivo original. Agora o app restaura sozinho a
  partir da cópia de segurança mais recente e **avisa na tela** o que aconteceu;
  não havendo backup utilizável, avisa para NÃO cadastrar nada antes do suporte.

### Adicionado

- **Ligar máquina pela rede (Wake-on-LAN)**: completa as ações remotas — as
  outras exigem a máquina ligada, esta é justamente para quando está desligada.
  Novo campo "MAC" no cadastro e opção no menu do Monitoramento.
- **Operadores com PIN e trilha de auditoria**: o histórico passa a registar
  QUEM fez cada ação, não só o quê. É opt-in: enquanto nenhum operador for
  cadastrado, o app abre sem pedir nada, exatamente como antes.
- **Importação de máquinas do Active Directory**: traz a lista do domínio em vez
  de cadastrar uma a uma. Mostra só as que ainda não estão no inventário e deixa
  escolher quais entram — nunca sobrescreve cadastro existente.
- **Atualização automática** (electron-updater), desligada até configurar a URL
  de distribuição em `src/main/updater.js` e `package.json > build.publish`.
- **Testes automatizados** (98) e **CI no GitHub Actions** com lint, formatação,
  checagem de tipos, testes e auditoria semanal de dependências.

### Corrigido

- **Senhas VNC ficavam em texto puro** no banco, numa pasta que qualquer
  utilizador Windows da máquina consegue ler. Agora AES-256-GCM com chave
  protegida por DPAPI de máquina; senhas antigas são recifradas ao abrir.
- **Injeção de fórmula nos relatórios Excel**: um nome de máquina começando por
  `=`, `+`, `-` ou `@` era executado como fórmula ao abrir o arquivo.
- **Licença nunca expirava** se a data de validade viesse malformada
  (`Invalid Date` fazia a comparação dar sempre "não expirou").
- **Prazo de carência da licença era burlável** editando um JSON ou atrasando o
  relógio do Windows. O estado passou a ser selado com HMAC e o "agora" nunca
  anda para trás.
- **Monitor podia congelar de vez**: o `stderr` do ping não era lido e não havia
  timeout — pipe cheio pendurava a verificação para sempre.
- **Monitor não escalava**: disparava um `ping` por máquina, todos ao mesmo
  tempo. Agora no máximo 32 em paralelo (parques menores não mudam em nada).
- **Ponte VNC aceitava qualquer destino** e deixava túneis TCP abertos depois de
  fechar a janela.
- **Erros importantes eram invisíveis em produção**: cinco `console.error` do
  processo principal (incluindo "banco corrompido") não iam para lado nenhum num
  app empacotado. Agora vão para o log, com níveis.
- Dependência `xlsx` desatualizada (prototype pollution e ReDoS) e código-fonte
  distribuído fora do `asar`.

## [0.4.0] — 2026-06-11

### Adicionado

- **Aba "Problemas"** na barra lateral (entre Monitoramento e Relatórios):
  reúne num só lugar, atualizado ao vivo, tudo o que dispara os avisos do
  Windows — máquina offline, disco quase cheio, memória alta (≥ 90%) e toner
  baixo. Críticos aparecem primeiro; cada linha tem atalho "Ver máquina"
  (abre o Monitoramento já no setor certo) ou "Pedir toner".

### Corrigido

- **Captura de tela "sumida"**: o aviso de sucesso não dizia onde o arquivo
  foi salvo. Agora mostra o caminho (`Imagens\CentralTI\Capturas`), é clicável
  (abre o Explorer com o PNG recém-salvo já selecionado) e o menu de botão
  direito ganhou "Abrir pasta de capturas".

## [0.3.0] — 2026-06-11

### Adicionado

- **Leitura SNMP automática das impressoras**: o app lê contador e toner de
  todas as impressoras sozinho (padrão a cada 60 min, configurável; 0 desliga).
- **Alertas como notificação do Windows**: toner baixo (com atalho que abre o
  pedido de troca pronto), máquina que caiu durante o expediente e disco quase
  cheio. Limites configuráveis em Configurações; clicar na notificação abre a
  tela certa.
- **Relatório de impressão (páginas por mês)**: nova aba Relatórios → Impressão
  com o volume impresso por impressora por mês (controle de franquia/custo),
  alimentada pelas leituras de contador (manuais e automáticas) + exportação
  Excel com 12 meses e leituras brutas.
- **Chamados com status**: cada chamado nasce "Aberto" e pode ser marcado como
  "Resolvido" em Relatórios → Chamados; a tela e o Excel mostram o tempo de
  atendimento, e o dashboard avisa quantos chamados seguem abertos.
- **Pendências mais úteis no dashboard**: toner baixo detectado por SNMP (com
  botão "Pedir toner") e chamados em aberto (com atalho para a lista).
- **Backup automático do banco**: cópia diária em `backups/` (mantém as últimas 7) e cópia extra antes de qualquer importação — importar deixou de ser um
  risco de perder tudo.

### Corrigido

- **Multiusuário no mesmo PC**: o Windows só dava permissão de escrita ao
  usuário que criou o arquivo de dados em `C:\ProgramData\CentralTI` — o
  segundo usuário da máquina não conseguia salvar nada. O app agora garante a
  permissão correta (grupo Usuários: Modificar) a cada inicialização.
- **Log de diagnóstico sem limite**: o log do WhatsApp crescia para sempre;
  agora rotaciona ao passar de 1 MB.

### Alterado

- **Telemetria em cadência própria**: CPU/RAM/disco via WMI agora rodam a cada
  5 min (configurável) em vez de a cada ping (30 s) — com ~100 máquinas isso
  corta dezenas de processos PowerShell por ciclo sem perder o status
  online/offline, que continua no ritmo do ping. "Verificar agora" força a
  leitura completa.
- Configurações ganhou os campos: intervalo do ping, telemetria, leitura
  automática SNMP e os três limites de alerta.

## [0.2.2] — 2026-06-10

### Corrigido

- **WhatsApp não iniciava no app instalado** (`Cannot find module 'pino-std-serializers'`).
  Havia duas versões do `pino` (a nossa v10 e a v9 do Baileys), o que confundia o
  empacotador e deixava um módulo de fora. Alinhamos o `pino` para `^9.6` (mesma
  versão do Baileys) → uma única cópia, sem conflito.

## [0.2.1] — 2026-06-10

### Alterado

- **Rotação da chave de licenciamento**: novo par de chaves Ed25519 (a chave
  privada anterior foi perdida). A chave pública embutida foi atualizada. Builds
  a partir desta versão só aceitam licenças emitidas com a nova chave privada.
  Instalações antigas em operação seguem funcionando com a licença que já têm.

## [0.2.0] — 2026-06-09

### Adicionado

- **Captura de tela no monitoramento**: opção "Capturar tela" no menu de botão
  direito dos cards. Tira um PNG em resolução cheia do canvas VNC (silencioso,
  o usuário remoto não percebe) e salva em `Imagens/CentralTI/Capturas`.
- **Descrição nos chamados**: os pedidos de manutenção e troca de toner passam a
  guardar a descrição do problema (ou o toner trocado), exibida numa nova coluna
  "Descrição" na aba Relatórios → Chamados e na planilha Excel exportada.

### Manutenção

- Ferramental de qualidade de código: ESLint 9 + Prettier, config do VS Code e
  normalização de quebras de linha (LF) via `.gitattributes`.

## [0.1.0] — 2026-05-31

Primeira versão completa. Unifica o inventário (antigo _Controle de Toner_) e o
monitoramento (antigo _WayMon VNC_) num único app Electron.

### Adicionado

**Base (Fase 1)**

- App Electron com navegação (Dashboard, Inventário, Monitoramento, Relatórios, Configurações)
- Persistência local em JSON com escrita atômica
- Tema escuro/claro
- Exportar/importar dados (backup)

**Inventário (Fase 2)**

- Cadastro de máquinas, impressoras e toners (criar/editar/remover)
- Busca, filtro por setor e contador de resultados
- Estoque de toner por modelo com alerta de estoque baixo
- Painel de pendências (estoque baixo, impressora sem toner)
- Histórico/auditoria de todas as operações
- Dashboard com contadores

**Monitoramento (Fase 3)**

- Ping em paralelo das máquinas cadastradas (status online/offline + latência)
- Telemetria de CPU, RAM e disco via WMI sobre **DCOM** (sem exigir WinRM)
- Coleta limitada por semáforo (não sobrecarrega) e só consulta quem responde ping
- Atualização automática periódica + botão "Verificar agora" com contagem regressiva

**Tela remota e ações (Fase 4)**

- Visualizador **VNC ao vivo** embutido (noVNC + ponte TCP↔WebSocket no processo principal)
- Botão Ctrl+Alt+Del no visualizador
- Ações remotas: reiniciar, desligar, cancelar desligamento e enviar mensagem
- Menu de contexto (botão direito) e botões nos cards

**Relatórios (Fase 5)**

- Exportação do inventário em Excel (.xlsx) com 3 abas
- Gráfico de consumo/movimentação de toner
- Etiquetas com QR Code para impressão
- Instalador Windows (NSIS, electron-builder)

### Segurança

- Senha de VNC criptografada em disco com **DPAPI** (`safeStorage`); transparente
  para a interface, com fallback para texto puro se indisponível
- Busca do inventário não varre campos sensíveis (senha)
- Validação de host antes de chamar comandos de sistema (proteção contra injeção)

### Notas

- Executável **sem assinatura digital** (SmartScreen avisa "editor desconhecido")
- Tela VNC e ações remotas dependem de configuração na rede — ver `docs/CONFIGURACAO.md`
- Tela VNC ao vivo e ações remotas ainda **pendentes de teste em ambiente real**
