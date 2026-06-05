# CentralTI

**Plataforma unificada de inventário e monitoramento de TI hospitalar.**

O CentralTI junta, num app só, as duas metades da gestão de TI do hospital:
o **inventário** de máquinas, impressoras e toners, e o **monitoramento ao vivo**
das máquinas (status, telemetria, tela remota e ações). Tudo a partir de um
**cadastro único** — a mesma máquina que está no inventário é a que aparece no
painel de monitoramento.

É um aplicativo de desktop **Electron** (Windows), local, sem servidor.
Os dados ficam num arquivo JSON na sua máquina.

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

### Impressoras de rede (SNMP)
- Leitura automática de **nível de toner**, **contador de páginas** e **número de série**
- Abre a página de administração da impressora no navegador

### Integração com WhatsApp
- Conecta uma vez por **QR Code** e **envia pedidos de toner/reparo** ao fornecedor
  automaticamente, com baixa de estoque e registro do chamado

### Relatórios
- **Inventário** e **chamados** em Excel (.xlsx)
- **Consumo de toner**: gráfico de movimentação dos últimos meses
- **Etiquetas com QR Code** para impressão

### Geral
- Tema **escuro/claro**
- **Dados compartilhados** entre os usuários do mesmo computador
- **Backup**: exportar e importar todos os dados (JSON)
- **Licenciamento** por assinatura com ativação por máquina (ver abaixo)

---

## 🚀 Instalação (uso normal)

1. Pegue o instalador **`CentralTI Setup 0.1.0.exe`** (pasta `dist`).
2. Execute e siga o assistente (dá pra escolher a pasta de instalação).
3. Ao abrir pela primeira vez, o Windows **SmartScreen** pode avisar
   *"editor desconhecido"* — isso é normal, o app não tem assinatura digital.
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
│  │  ├─ printers.js    leitura de impressoras via SNMP
│  │  ├─ whatsappBot.js bot de WhatsApp (Baileys)
│  │  ├─ license.js     licenciamento (verificação Ed25519)
│  │  └─ reports.js     Excel (SheetJS) e QR Code
│  └─ renderer/
│     ├─ index.html
│     ├─ styles.css     tema escuro/claro
│     ├─ app.js         toda a interface
│     ├─ activation.*   tela de ativação de licença
│     └─ novnc-loader.js  carrega a lib noVNC
├─ tools/               geração de chaves de licença (NÃO empacotado)
└─ assets/icon.png
```

### Arquitetura, em uma frase
A interface (renderer) nunca acessa o sistema direto: ela conversa pela
`window.api` com o **processo principal**, que é quem faz ping, roda PowerShell,
abre a ponte VNC e grava os dados.

---

## 🌐 Requisitos de rede (importante)

Para o monitoramento e as ações funcionarem **nas máquinas remotas**:

| Recurso | Requisito |
|---|---|
| Ping / status | Máquina responde ICMP (ping liberado no firewall) |
| Telemetria (CPU/RAM/disco) | WMI/DCOM acessível e a conta que roda o CentralTI com **direito administrativo** na máquina remota |
| Reiniciar / desligar / mensagem | Mesmo direito administrativo (RPC / `shutdown.exe` e `msg.exe`) |
| Tela remota (VNC) | Um **servidor VNC** rodando na máquina (porta padrão 5900) |

> A telemetria usa **DCOM** (e não WinRM), então normalmente funciona sem
> configuração extra numa rede de domínio.

📖 **Passo a passo completo** (firewall, WMI/DCOM, servidor VNC, GPO):
veja [`docs/CONFIGURACAO.md`](docs/CONFIGURACAO.md).

---

## 💾 Onde ficam os dados

Num arquivo JSON **compartilhado por todos os usuários do computador**:

```
C:\ProgramData\CentralTI\centralti-data.json
```

Assim, qualquer conta Windows que abra o app na mesma máquina enxerga o mesmo
inventário. Faça backup por aí ou use **Configurações → Exportar dados**.

> A autenticação do WhatsApp continua **por usuário**
> (`%APPDATA%\CentralTI\wa-auth`), pois cada um usa o próprio número.

---

## 🔑 Licenciamento

O CentralTI é **software proprietário**, licenciado por **assinatura** com
ativação **por máquina** (chave assinada com Ed25519). Sem licença válida, o app
abre apenas a tela de ativação.

O fluxo de emissão de chaves (ferramentas em `tools/`, que **não** são
empacotadas no instalador) está documentado em
[`docs/LICENCIAMENTO.md`](docs/LICENCIAMENTO.md).

> ⚠️ A **chave privada** (`tools/private-key.pem`) nunca deve ser versionada
> nem distribuída. Faça backup dela em local seguro.

---

## ⚠️ Limitações conhecidas

- O executável **não é assinado digitalmente** (SmartScreen avisa na instalação).
- VNC ao vivo e ações remotas **precisam de teste na rede real** do hospital.
- Sendo um app desktop, o licenciamento **dissuade cópia casual**, mas não é à
  prova de engenharia reversa.

---

## 📦 Versão

`0.1.0` — inventário + monitoramento + VNC + impressoras SNMP + WhatsApp +
relatórios + licenciamento. Histórico completo em [`CHANGELOG.md`](CHANGELOG.md).

---

## 📄 Licença

Proprietário — © 2026 João Leonardo. Todos os direitos reservados. Ver
[`LICENSE`](LICENSE).
