# Changelog

Todas as mudanças relevantes do CentralTI.
Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/).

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
