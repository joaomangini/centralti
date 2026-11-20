'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  safeStorage,
  shell,
  Notification
} = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const appState = require('./src/main/appState');
const logger = require('./src/main/logger');
const { createVncPasswords } = require('./src/main/vncPasswords');
const { normalizeImport } = require('./src/main/importers');
const { recordCounterSample } = require('./src/main/counters');
const { createAlertManager } = require('./src/main/alerts');
const { createSnmpScheduler } = require('./src/main/snmpScheduler');
const { createWindows } = require('./src/main/windows');
const { startUpdater, stopUpdater } = require('./src/main/updater');
const { createAuth } = require('./src/main/operators');
const { registerAll: registerAllIpc } = require('./src/main/ipc');

const { Store } = require('./src/main/store');
const { Monitor } = require('./src/main/monitor');
const actions = require('./src/main/actions');
const reports = require('./src/main/reports');
const printers = require('./src/main/printers');
const { WhatsAppBot } = require('./src/main/whatsappBot');
const license = require('./src/main/license');

const isDev = process.argv.includes('--dev');
const isShoot = process.argv.includes('--shoot'); // modo de captura de telas (tooling)

// Dados partilhados entre TODOS os utilizadores Windows desta máquina.
// Deve ser definido ANTES do app.whenReady() para o Electron usar o caminho correto.
app.setPath('userData', path.join('C:\\ProgramData', 'CentralTI'));
// Sem isto as notificações nativas do Windows não aparecem (toast precisa do AppUserModelID).
app.setAppUserModelId('br.com.centralti');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

logger.init(app.getPath('userData'), { level: isDev ? 'debug' : 'info' });
const log = logger;

const vncPasswords = createVncPasswords({
  getUserDataDir: () => app.getPath('userData'),
  safeStorage
});

const { createWindow, createActivationWindow, iconPath } = createWindows({
  BrowserWindow,
  appRoot: __dirname,
  isDev,
  isShoot,
  appState,
  onMainWindowClosed: () => {
    if (appState.monitor) appState.monitor.stop();
    if (appState.bridge) appState.bridge.stop();
    if (appState.waBot) appState.waBot.stop();
    snmpScheduler.stop();
    stopUpdater();
  }
});

const alerts = createAlertManager({
  Notification,
  iconPath,
  log,
  getMainWindow: () => appState.mainWindow
});

const snmpScheduler = createSnmpScheduler({
  getStore: () => appState.store,
  printers,
  recordCounterSample,
  checkTonerAlert: alerts.checkTonerAlert,
  log,
  onSweepDone: () => {
    // renderer pode estar com a tela de impressoras aberta — manda o banco fresco
    if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
      appState.mainWindow.webContents.send('db:changed', dbForRenderer());
    }
  }
});

// Instância única: evita duas instâncias a gravar no MESMO ficheiro de dados ao
// mesmo tempo (uma sobrepõe a outra → perda de dados). A 2ª instância apenas
// foca a janela já aberta e sai. (Exceto no modo de captura, que pode abrir várias.)
if (!isShoot && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (appState.mainWindow) {
      if (appState.mainWindow.isMinimized()) appState.mainWindow.restore();
      appState.mainWindow.show();
      appState.mainWindow.focus();
    }
  });
}

async function migrateDefaultVnc() {
  const devices = appState.store.getAll().devices || [];
  let changed = false;
  devices.forEach((d) => {
    if (d.tipo !== 'maquina') return;
    if (!d.vncPorta) {
      d.vncPorta = '5900';
      changed = true;
    }
    if (!d.vncSenha) {
      d.vncSenha = 'teste';
      changed = true;
    }
  });
  // Recifra senhas em formato antigo (texto puro de antes desta correção, ou
  // DPAPI por-usuário de versões bem antigas) para o novo formato AES-256-GCM.
  if (changed || vncPasswords.hasLegacyVncSenha(devices)) {
    await appState.store.setCollection(
      'devices',
      vncPasswords.encDevices(vncPasswords.decDevices(devices))
    );
  }
}

function migrateOldUserData() {
  const newDb = path.join(app.getPath('userData'), 'centralti-data.json');
  if (fs.existsSync(newDb)) return;
  const oldDb = path.join(
    require('os').homedir(),
    'AppData',
    'Roaming',
    'CentralTI',
    'centralti-data.json'
  );
  if (!fs.existsSync(oldDb)) return;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const raw = JSON.parse(fs.readFileSync(oldDb, 'utf8'));
    if (Array.isArray(raw.devices)) {
      raw.devices = raw.devices.map((d) =>
        d && d.vncSenha ? { ...d, vncSenha: vncPasswords.decField(d.vncSenha) } : d
      );
    }
    fs.writeFileSync(newDb, JSON.stringify(raw, null, 2), 'utf8');
    log.info('[migração] dados copiados para diretório partilhado:', newDb);
  } catch (e) {
    log.error('[migração] erro ao migrar dados:', e.message);
  }
}

// Os dados em ProgramData são partilhados, mas o Windows só dá "modificar" ao
// utilizador que CRIOU cada ficheiro — o segundo utilizador da máquina não
// conseguiria gravar (o save falhava em silêncio). Garante Users:Modificar na
// pasta toda. SID S-1-5-32-545 = grupo "Users" em qualquer idioma do Windows.
function ensureSharedAcl() {
  execFile(
    'icacls',
    [app.getPath('userData'), '/grant', '*S-1-5-32-545:(OI)(CI)M', '/T', '/C', '/Q'],
    { windowsHide: true },
    (err) => {
      if (err) log.warn('[acl] aviso (sem permissão p/ ajustar ACL?):', err.message);
    }
  );
}

function dbForRenderer() {
  const all = appState.store.getAll();
  return { ...all, devices: vncPasswords.decDevices(all.devices) };
}

/* ----------------------------- monitor ----------------------------- */

function startMonitor() {
  appState.monitor = new Monitor(appState.store, (state) => {
    if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
      appState.mainWindow.webContents.send('monitor:update', state);
    }
    try {
      alerts.checkMonitorAlerts(appState.store, state);
    } catch (e) {
      log.error('[alertas] erro:', e.message);
    }
  });
  appState.monitor.start();
}

function startWhatsappBot() {
  // WhatsApp auth é POR UTILIZADOR Windows — cada um usa o seu número pessoal.
  // Os dados do app (máquinas, toners) continuam partilhados em ProgramData.
  const authDir = path.join(require('os').homedir(), 'AppData', 'Roaming', 'CentralTI', 'wa-auth');
  log.info('[WA] authDir=', authDir, 'isPaired=', fs.existsSync(path.join(authDir, 'creds.json')));
  appState.waBot = new WhatsAppBot(authDir, (st) => {
    log.debug('[WA] evento status=', st.status, 'error=', st.error || '-');
    if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
      appState.mainWindow.webContents.send('whatsapp:event', st);
    } else {
      log.warn('[WA] mainWindow indisponível — evento não enviado ao renderer!');
    }
  });
  if (appState.waBot.isPaired())
    appState.waBot.start().catch((e) => log.error('[WA] auto-start erro:', e.message));
}

/* ------------------------------- ciclo -------------------------------- */

app.whenReady().then(async () => {
  if (isShoot) {
    const os = require('os');
    app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-shoot-')));
  } else {
    migrateOldUserData();
  }
  appState.store = new Store(app.getPath('userData'));
  // Sessão de operadores. Fica sem exigir login enquanto ninguém for cadastrado
  // (ver operators.js) — instalações existentes não mudam de comportamento.
  appState.auth = createAuth(() => appState.store.getSettings().operadores || []);
  if (!isShoot) {
    await migrateDefaultVnc();
    appState.store.backup('auto', 7); // cópia diária de segurança (mantém as últimas 7)
    ensureSharedAcl(); // garante escrita p/ todos os utilizadores Windows da máquina
  }
  if (isShoot) await seedShootData(appState.store);

  registerAllIpc({
    ipcMain,
    app,
    dialog,
    shell,
    dbForRenderer,
    vncPasswords,
    normalizeImport,
    recordCounterSample,
    reports,
    printers,
    actions,
    license,
    log
  });

  // Gate de licença: sem licença válida, abre a tela de ativação e não inicia o app.
  // (--shoot p/ capturas e --no-license p/ desenvolvimento ignoram o gate.)
  if (!isShoot && !process.argv.includes('--no-license')) {
    const lic = await license.evaluate(app.getPath('userData'));
    if (lic.status !== 'ok') {
      createActivationWindow(lic);
      return;
    }
  }

  startApp();
  if (isShoot) {
    runShoot();
    return;
  }

  avisarSeBancoFoiRecuperado();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && !appState.licenseWindow) createWindow();
  });
});

/**
 * Se o banco estava corrompido no arranque, DIZ isso a quem está a usar.
 * Sem este aviso a app abria silenciosamente vazia (ou com dados de ontem) e a
 * pessoa concluía que perdera o inventário — recadastrava tudo, e a primeira
 * gravação apagava de vez o ficheiro original.
 */
function avisarSeBancoFoiRecuperado() {
  const r = appState.store && appState.store.recuperacao;
  if (!r) return;

  const detalhe = [
    r.copiaDoCorrompido ? `Cópia do arquivo com problema: ${r.copiaDoCorrompido}` : null,
    r.backupUsado ? `Backup utilizado: ${r.backupUsado}` : null
  ]
    .filter(Boolean)
    .join('\n');

  const msg = r.backupUsado
    ? 'O arquivo de dados estava danificado e foi restaurado a partir da cópia de segurança mais recente. Confira se o inventário está completo — alterações feitas depois dessa cópia podem faltar.'
    : 'O arquivo de dados estava danificado e não havia cópia de segurança utilizável. O CentralTI abriu VAZIO. NÃO cadastre nada antes de falar com o suporte: os dados originais ainda podem ser recuperáveis.';

  logger.error('[store] aviso de recuperação mostrado ao utilizador:', msg);
  dialog.showMessageBoxSync(appState.mainWindow, {
    type: r.backupUsado ? 'warning' : 'error',
    title: 'Dados do CentralTI',
    message: msg,
    detail: detalhe || undefined
  });
}

/** Inicia a aplicação propriamente dita (já com licença válida). */
function startApp() {
  createWindow();
  startMonitor();
  if (!isShoot) {
    startWhatsappBot();
    startLicenseWatch();
    startUpdater({ dialog, getMainWindow: () => appState.mainWindow, isDev });
    snmpScheduler.start(2 * 60000); // 1ª varredura SNMP ~2 min após abrir
  }
}

/* ------------------------------ licença ------------------------------- */

// Revalida a licença periodicamente enquanto o app roda (pega revogação online "na hora").
function startLicenseWatch() {
  if (appState.licenseTimer) clearInterval(appState.licenseTimer);
  appState.licenseTimer = setInterval(
    async () => {
      const lic = await license.evaluate(app.getPath('userData'));
      if (lic.status !== 'ok') {
        if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
          dialog.showMessageBoxSync(appState.mainWindow, {
            type: 'warning',
            title: 'Licença',
            message: lic.reason || 'A licença deixou de ser válida.',
            detail: 'O aplicativo será fechado. Reabra para ativar uma nova licença.'
          });
        }
        app.quit();
      }
    },
    6 * 60 * 60 * 1000
  ); // a cada 6 horas
}

/* ------------------------- captura de telas ------------------------- */

async function seedShootData(s) {
  const now = new Date();
  const iso = (m) => new Date(now.getFullYear(), now.getMonth() - m, 10).toISOString();
  s.db.devices = [
    {
      id: 'd1',
      tipo: 'maquina',
      nome: 'PC-RECEPCAO-01',
      setor: 'Recepção',
      host: '127.0.0.1',
      usuario: 'ana.paula',
      patrimonio: 'PAT-1001',
      criadoEm: iso(3)
    },
    {
      id: 'd2',
      tipo: 'maquina',
      nome: 'PC-FARMACIA-02',
      setor: 'Farmácia',
      host: 'localhost',
      usuario: 'carlos.melo',
      patrimonio: 'PAT-1002',
      criadoEm: iso(2)
    },
    {
      id: 'd3',
      tipo: 'maquina',
      nome: 'PC-UTI-05',
      setor: 'UTI',
      host: '10.255.255.1',
      usuario: 'enf.julia',
      patrimonio: 'PAT-1003',
      criadoEm: iso(1)
    },
    {
      id: 'd4',
      tipo: 'maquina',
      nome: 'PC-TI-NOTE',
      setor: 'TI',
      host: '',
      usuario: 'suporte',
      patrimonio: 'PAT-1004',
      criadoEm: iso(1)
    },
    {
      id: 'p1',
      tipo: 'impressora',
      nome: 'IMP-RECEPCAO',
      setor: 'Recepção',
      modelo: 'HP LaserJet M428',
      ip: '192.168.0.31',
      tonerModelo: 'HP CF259A',
      patrimonio: 'PAT-2001'
    },
    {
      id: 'p2',
      tipo: 'impressora',
      nome: 'IMP-FARMACIA',
      setor: 'Farmácia',
      modelo: 'Brother HL-L2360',
      ip: '192.168.0.32',
      tonerModelo: '',
      patrimonio: 'PAT-2002'
    }
  ];
  s.db.toners = [
    {
      id: 't1',
      marca: 'HP',
      modelo: 'CF259A',
      status: 'Em estoque',
      setor: 'Recepção',
      criadoEm: iso(4)
    },
    {
      id: 't2',
      marca: 'HP',
      modelo: 'CF259A',
      status: 'Em estoque',
      setor: 'Almoxarifado',
      criadoEm: iso(2)
    },
    {
      id: 't3',
      marca: 'HP',
      modelo: 'CF259A',
      status: 'Em uso',
      setor: 'Recepção',
      impressora: 'IMP-RECEPCAO',
      criadoEm: iso(1)
    },
    {
      id: 't4',
      marca: 'Brother',
      modelo: 'TN-2370',
      status: 'Em estoque',
      setor: 'Almoxarifado',
      criadoEm: iso(1)
    },
    {
      id: 't5',
      marca: 'Samsung',
      modelo: 'MLT-D111S',
      status: 'Em estoque',
      setor: 'TI',
      criadoEm: iso(0)
    }
  ];
  s.db.settings.fornecedorNome = 'FG Copiadora';
  s.db.settings.fornecedorWhats = '67 99999-9999';
  s.db.history = [
    { id: 'h1', ts: iso(4), tipo: 'Cadastro', alvo: 'Toner HP CF259A' },
    { id: 'h2', ts: iso(3), tipo: 'Cadastro', alvo: 'Toner HP CF259A' },
    { id: 'h3', ts: iso(2), tipo: 'Remoção', alvo: 'Toner HP CF259A' },
    { id: 'h4', ts: iso(2), tipo: 'Cadastro', alvo: 'Toner Brother TN-2370' },
    { id: 'h5', ts: iso(1), tipo: 'Remoção', alvo: 'Toner Brother TN-2370' },
    { id: 'h6', ts: iso(1), tipo: 'Cadastro', alvo: 'Toner Samsung MLT-D111S' },
    { id: 'h7', ts: iso(0), tipo: 'Remoção', alvo: 'Toner HP CF259A' },
    {
      id: 'c1',
      ts: iso(0),
      tipo: 'Chamado',
      kind: 'toner',
      alvo: 'IMP-RECEPCAO',
      setor: 'Recepção',
      titulo: 'Pedir troca de toner'
    },
    {
      id: 'c2',
      ts: iso(0),
      tipo: 'Chamado',
      kind: 'reparo',
      alvo: 'IMP-FARMACIA',
      setor: 'Farmácia',
      titulo: 'Solicitar reparo'
    },
    {
      id: 'c3',
      ts: iso(0),
      tipo: 'Chamado',
      kind: 'toner',
      alvo: 'IMP-RECEPCAO',
      setor: 'Recepção',
      titulo: 'Pedir troca de toner'
    },
    {
      id: 'c4',
      ts: iso(1),
      tipo: 'Chamado',
      kind: 'reparo',
      alvo: 'IMP-RECEPCAO',
      setor: 'Recepção',
      titulo: 'Solicitar reparo'
    }
  ];
  await s.save();
}

async function runShoot() {
  const dir = path.join(__dirname, 'docs', 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const wc = appState.mainWindow.webContents;
  await new Promise((r) => wc.once('did-finish-load', r));
  await delay(5000); // deixa o 1º ciclo do monitor concluir (ping + WMI)
  try {
    if (appState.monitor) appState.monitor.stop();
  } catch (_) {} // sem reagendamentos durante a captura

  const shots = [
    ['dashboard', 'navigate("dashboard")', 900],
    ['inventario', 'Inv.seg="maquina"; navigate("inventario")', 900],
    ['inventario-impressora', 'Inv.seg="impressora"; navigate("inventario")', 900],
    ['inventario-toner', 'Inv.seg="toner"; navigate("inventario")', 900],
    ['monitoramento-perfis', 'Mon.openGroup=null; navigate("monitoramento")', 1500],
    ['monitoramento', 'Mon.openGroup="Recepção"; navigate("monitoramento")', 3500],
    ['problemas', 'navigate("problemas")', 1500],
    ['relatorios-chamados', 'Rel.seg="chamados"; navigate("relatorios")', 1200],
    ['relatorios-consumo', 'Rel.seg="consumo"; navigate("relatorios")', 1300],
    ['relatorios-etiquetas', 'Rel.seg="etiquetas"; navigate("relatorios")', 2200],
    ['whatsapp', 'navigate("whatsapp")', 7000],
    ['config', 'navigate("config")', 800]
  ];
  for (const [name, js, wait] of shots) {
    try {
      await wc.executeJavaScript(js, true);
      await delay(wait);
      const img = await wc.capturePage();
      fs.writeFileSync(path.join(dir, name + '.png'), img.toPNG());
      console.log('shot:', name);
    } catch (e) {
      console.log('shot-erro', name, e.message);
    }
  }
  app.quit();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
