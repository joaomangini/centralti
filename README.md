# CentralTI

[![CI](https://github.com/joaomangini/centralti/actions/workflows/ci.yml/badge.svg)](https://github.com/joaomangini/centralti/actions/workflows/ci.yml)

**Plataforma unificada de inventário e monitoramento de TI hospitalar.** Em uso no Hospital Regional monitorando 124 computadores e 50 impressoras via SNMP, com 155 chamados registrados e mais de 3,2 milhões de páginas impressas acompanhadas.

O CentralTI junta, num app só, as duas metades da gestão de TI do hospital:
o **inventário** de máquinas, impressoras e toners, e o **monitoramento ao vivo**
das máquinas (status, telemetria, tela remota e ações). Tudo a partir de um
**cadastro único** — a mesma máquina que está no inventário é a que aparece no
painel de monitoramento.

É um aplicativo de desktop **Electron** (Windows), local, sem servidor.
Os dados ficam num arquivo JSON na sua máquina.

## 🐳 Demo em Docker

O CentralTI tem uma **demo reproduzível em Docker** (Dockerfile + Docker Compose) com **dados fictícios**, para conhecer a interface sem instalar o app. Ela sobe com Docker Compose definindo a variável `CENTRALTI_DEMO_PASSWORD` e fica acessível em http://127.0.0.1:8080 com o usuário `demo`. A demo não usa dados reais e não monitora a rede real — o monitoramento segue no aplicativo Windows. Passo a passo em [docker/README.md](docker/README.md).

---

## 📸 Telas

**Dashboard** — contadores e pendências
![Dashboard](docs/screenshots/dashboard.png)

**Monitoramento ao vivo** — status, ping e telemetria (CPU/RAM/disco)
![Monitoramento](docs/screenshots/monitoramento.png)

**Inventário** — máquinas, impressoras e toners
![Inventário](docs/screenshots/inventario.png)

**Relatórios — consumo de toner**
![Consumo](docs/screenshots/relatorios-consumo.png)

**Relatórios — etiquetas com QR Code**
![Etiquetas](docs/screenshots/relatorios-etiquetas.png)

---

## ✨ Funcionalidades

### Inventário

- Cadastro de **máquinas**, **impressoras** e **toners** (criar / editar / remover)
- Busca em tempo real, filtro por setor e contador de resultados
- **Estoque de toner por modelo** com alerta de estoque baixo
- **Painel de pendências** (estoque baixo, impressora sem toner definido)
- **Histórico/auditoria** automático de cadastros, edições, remoções e ações

### Monitoramento ao vivo

- Grade de cards com **status (online/offline)** e ping de cada máquina
- **Telemetria** por máquina: CPU, RAM e disco (via WMI/DCOM)
- Atualização automática periódica + botão "Verificar agora"
- Aviso de máquinas sem host configurado

### Tela remota (VNC) e ações

- **Visualizador VNC ao vivo** embutido (ver e controlar a tela da máquina)
- Botão **Ctrl+Alt+Del** no visualizador
- Ações remotas pelo menu (botão direito no card): **Reiniciar**, **Desligar**,
  **Cancelar desligamento** e **Enviar mensagem**

### Relatórios

- **Inventário em Excel** (.xlsx) com abas de Máquinas, Impressoras e Toners
- **Consumo de toner**: gráfico de movimentação dos últimos meses
- **Etiquetas com QR Code** para impressão

### Acesso pelo navegador

- Desligado por padrão; ligue em **Configurações → Acesso pelo navegador** (porta, IPs permitidos e usuários)
- Perfis **leitura**, **operador** e **admin**; VNC, ações em lote e relatórios também funcionam pela web
- Senhas VNC nunca são enviadas ao navegador

### Geral

- Tema **escuro/claro**
- **Backup**: exportar e importar todos os dados (JSON)

---

## 🚀 Instalação (uso normal)

1. Pegue o instalador **`CentralTI Setup 0.1.0.exe`** (pasta `dist`).
2. Execute e siga o assistente (dá pra escolher a pasta de instalação).
3. Ao abrir pela primeira vez, o Windows **SmartScreen** pode avisar
   _"editor desconhecido"_ — isso é normal, o app não tem assinatura digital.
   Clique em **"Mais informações" → "Executar assim mesmo"**.

> Também existe a versão **portátil** em `dist\win-unpacked\CentralTI.exe`,
> que roda sem instalar.

---

## 🧑‍💻 Desenvolvimento

Requisitos: **Node.js** (18+) e Windows.

```bash
npm install      # instala dependências
npm start        # roda o app
npm run dev      # roda com DevTools aberto
npm run build    # gera o instalador em dist\ (electron-builder)
```

### Estrutura

```
CentralTI/
├─ main.js              processo principal (motor: dados, monitor, VNC, ações)
├─ preload.js           ponte segura renderer ↔ main (window.api)
├─ src/
│  ├─ main/
│  │  ├─ store.js       persistência em JSON (escrita atômica)
│  │  ├─ monitor.js     ping + telemetria WMI/DCOM
│  │  ├─ vncbridge.js   ponte TCP ↔ WebSocket para o noVNC
│  │  ├─ actions.js     ações remotas (shutdown.exe / msg.exe)
│  │  └─ reports.js     Excel (SheetJS) e QR Code
│  └─ renderer/
│     ├─ index.html
│     ├─ styles.css     tema escuro/claro
│     ├─ app.js         toda a interface
│     └─ novnc-loader.js  carrega a lib noVNC
└─ assets/icon.png
```

### Arquitetura, em uma frase

A interface (renderer) nunca acessa o sistema direto: ela conversa pela
`window.api` com o **processo principal**, que é quem faz ping, roda PowerShell,
abre a ponte VNC e grava os dados.

---

## 🌐 Requisitos de rede (importante)

Para o monitoramento e as ações funcionarem **nas máquinas remotas**:

| Recurso                         | Requisito                                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| Ping / status                   | Máquina responde ICMP (ping liberado no firewall)                                                  |
| Telemetria (CPU/RAM/disco)      | WMI/DCOM acessível e a conta que roda o CentralTI com **direito administrativo** na máquina remota |
| Reiniciar / desligar / mensagem | Mesmo direito administrativo (RPC / `shutdown.exe` e `msg.exe`)                                    |
| Tela remota (VNC)               | Um **servidor VNC** rodando na máquina (porta padrão 5900)                                         |

> A telemetria usa **DCOM** (e não WinRM), então normalmente funciona sem
> configuração extra numa rede de domínio.

📖 **Passo a passo completo** (firewall, WMI/DCOM, servidor VNC, GPO):
veja [`docs/CONFIGURACAO.md`](docs/CONFIGURACAO.md).

---

## 💾 Onde ficam os dados

Num arquivo JSON no perfil do usuário Windows:

```
%APPDATA%\CentralTI\centralti-data.json
```

Faça backup por aí ou use **Configurações → Exportar dados**.
As **senhas de VNC** são gravadas **criptografadas** (DPAPI, atreladas ao seu
usuário do Windows) — quem copiar o arquivo não consegue lê-las.

---

## ⚠️ Limitações conhecidas

- O executável **não é assinado digitalmente** (SmartScreen avisa na instalação).
- As senhas de VNC criptografadas são atreladas ao usuário do Windows:
  ao **restaurar um backup em outro usuário/máquina**, será preciso digitá-las de novo.
- VNC ao vivo e ações remotas **precisam de teste na rede real** do hospital.

---

## 📦 Versão

`0.9.0` — união da versão modular com o acesso web, monitoramento rápido e ações em lote; sem licenciamento.
Histórico completo em [`CHANGELOG.md`](CHANGELOG.md).
