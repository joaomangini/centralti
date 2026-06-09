'use strict';

const { app, BrowserWindow, ipcMain, dialog, safeStorage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./src/main/store');
const { Monitor } = require('./src/main/monitor');
const { VncBridge } = require('./src/main/vncbridge');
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
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// Instância única: evita duas instâncias a gravar no MESMO ficheiro de dados ao
// mesmo tempo (uma sobrepõe a outra → perda de dados). A 2ª instância apenas
// foca a janela já aberta e sai. (Exceto no modo de captura, que pode abrir várias.)
if (!isShoot && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// Log de diagnóstico — na pasta de dados da app (sempre existe; não depende de
// OneDrive nem do idioma do Windows, ao contrário do antigo caminho no Desktop).
const _logPath = path.join(app.getPath('userData'), 'centralti-wa-debug.log');
const _log = (...args) => {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}\n`;
  process.stdout.write(line);
  try {
    fs.appendFileSync(_logPath, line);
  } catch (_) {}
};

let mainWindow = null;
let licenseWindow = null;
let store = null;
let monitor = null;
let bridge = null;
let waBot = null;
let licenseTimer = null;

function migrateDefaultVnc() {
  const devices = store.getAll().devices || [];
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
  if (changed) store.setCollection('devices', encDevices(devices));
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
        d && d.vncSenha ? { ...d, vncSenha: decField(d.vncSenha) } : d
      );
    }
    fs.writeFileSync(newDb, JSON.stringify(raw, null, 2), 'utf8');
    _log('[migração] dados copiados para diretório partilhado:', newDb);
  } catch (e) {
    _log('[migração] erro ao migrar dados:', e.message);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0f1422',
    title: 'CentralTI',
    show: !isShoot, // no modo de captura a janela fica oculta
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  if (isDev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (monitor) monitor.stop();
    if (bridge) bridge.stop();
    if (waBot) waBot.stop();
  });
}

/* ----- criptografia da senha VNC (DPAPI via safeStorage) ----- */
// Cifrada em disco, transparente para a UI: decifra ao entregar p/ o renderer,
// cifra ao receber. Quem copiar o JSON não lê as senhas.

const ENC_PREFIX = 'enc:v1:';

function encField(plain) {
  // Sem DPAPI: dados em ProgramData (acesso restrito no Windows) e partilhados entre utilizadores.
  return plain || '';
}

function decField(val) {
  if (typeof val === 'string' && val.startsWith(ENC_PREFIX)) {
    try {
      return safeStorage.decryptString(Buffer.from(val.slice(ENC_PREFIX.length), 'base64'));
    } catch (_) {
      return '';
    } // ex.: backup restaurado em outro usuário Windows
  }
  return val;
}

const encDevices = (items) =>
  (items || []).map((d) => (d && d.vncSenha ? { ...d, vncSenha: encField(d.vncSenha) } : d));
const decDevices = (items) =>
  (items || []).map((d) => (d && d.vncSenha ? { ...d, vncSenha: decField(d.vncSenha) } : d));

function dbForRenderer() {
  const all = store.getAll();
  return { ...all, devices: decDevices(all.devices) };
}

/* ----- importação tolerante a formatos (CentralTI e WayMon antigo) ----- */

function mainUid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function looksLikeMachine(v) {
  return (
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    typeof v.host === 'string' &&
    (typeof v.name === 'string' || typeof v.nome === 'string')
  );
}

// converte um registro (WayMon: name/sector/port/password/user) em device do CentralTI
function toDevice(m) {
  if (m.tipo) return m; // já está no formato CentralTI
  const porta = m.port && Number(m.port) !== 5900 ? String(m.port) : m.vncPorta || '';
  return {
    id: m.id || mainUid(),
    tipo: 'maquina',
    nome: m.name || m.nome || '(sem nome)',
    setor: m.sector || m.setor || '',
    host: m.host || '',
    vncPorta: porta,
    vncSenha: m.password || m.vncSenha || '',
    usuario: m.user || m.usuario || '',
    patrimonio: m.patrimonio || '',
    obs: m.obs || '',
    criadoEm: m.criadoEm || new Date().toISOString()
  };
}

function normalizeImport(raw) {
  // formato 1: array de máquinas (WayMon maquinas.json)
  if (Array.isArray(raw)) {
    return { devices: raw.filter(looksLikeMachine).map(toDevice), toners: [], history: [] };
  }
  // formato 2/3: objeto (backup CentralTI e/ou máquinas em chaves numéricas)
  if (raw && typeof raw === 'object') {
    const out = {
      devices: Array.isArray(raw.devices) ? raw.devices.slice() : [],
      toners: Array.isArray(raw.toners) ? raw.toners : [],
      history: Array.isArray(raw.history) ? raw.history : [],
      settings: raw.settings,
      meta: raw.meta
    };
    Object.keys(raw).forEach((k) => {
      if (['devices', 'toners', 'history', 'settings', 'meta'].includes(k)) return;
      if (looksLikeMachine(raw[k])) out.devices.push(toDevice(raw[k]));
    });
    return out;
  }
  throw new Error('formato de arquivo não reconhecido');
}

/* ----------------------------- IPC: dados ----------------------------- */

function registerIpc() {
  ipcMain.handle('db:getAll', () => dbForRenderer());

  ipcMain.handle('db:setCollection', (_e, name, items) => {
    return store.setCollection(name, name === 'devices' ? encDevices(items) : items);
  });

  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:set', (_e, patch) => store.setSettings(patch));

  ipcMain.handle('db:export', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar dados do CentralTI',
      defaultPath: `centralti-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false };
    fs.writeFileSync(filePath, JSON.stringify(store.getAll(), null, 2), 'utf8');
    return { ok: true, path: filePath };
  });

  ipcMain.handle('db:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Importar dados do CentralTI',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePaths || !filePaths[0]) return { ok: false };
    const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    const norm = normalizeImport(raw);
    norm.devices = encDevices(norm.devices); // cifra senhas VNC ao importar
    store.importDb(norm);
    return { ok: true, db: dbForRenderer(), count: norm.devices.length };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    name: 'CentralTI',
    userData: app.getPath('userData'),
    platform: process.platform
  }));

  /* -------------------- IPC: monitoramento -------------------- */

  ipcMain.handle('monitor:getSnapshot', () => (monitor ? monitor.getAll() : {}));

  ipcMain.handle('monitor:refresh', async () => {
    if (monitor) await monitor.refresh();
    return monitor ? monitor.getAll() : {};
  });

  /* -------------------- IPC: VNC -------------------- */

  // Cria uma sessão de ponte e devolve a URL ws://127.0.0.1 para o noVNC.
  ipcMain.handle('vnc:open', async (_e, host, port) => {
    if (!bridge) bridge = new VncBridge();
    const url = await bridge.createSession(host, port || store.getSettings().vncPort || 5900);
    return { ok: true, url };
  });

  /* -------------------- IPC: ações remotas -------------------- */

  /* -------------------- IPC: relatórios / QR -------------------- */

  ipcMain.handle('report:inventario', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Salvar relatório de inventário',
      defaultPath: `inventario-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    const buf = reports.generateInventarioXlsx(store.getAll());
    fs.writeFileSync(filePath, buf);
    return { ok: true, path: filePath };
  });

  ipcMain.handle('report:chamados', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Salvar relatório de chamados',
      defaultPath: `chamados-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    const buf = reports.generateChamadosXlsx(store.getAll().history);
    fs.writeFileSync(filePath, buf);
    return { ok: true, path: filePath };
  });
  // Captura de tela: recebe um PNG (dataURL) vindo do canvas VNC no renderer e
  // grava na pasta de Imagens do operador. Silencioso: o VNC é viewOnly, então
  // o usuário da máquina remota não percebe nada.
  ipcMain.handle('capture:save', async (_e, deviceName, dataUrl) => {
    try {
      const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
      if (!m) return { ok: false, error: 'Imagem inválida' };
      const buf = Buffer.from(m[1], 'base64');
      const dir = path.join(app.getPath('pictures'), 'CentralTI', 'Capturas');
      fs.mkdirSync(dir, { recursive: true });
      const safe =
        String(deviceName || 'tela')
          .replace(/[^\w.\- ]+/g, '_')
          .trim() || 'tela';
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = path.join(dir, `${safe}_${ts}.png`);
      fs.writeFileSync(file, buf);
      return { ok: true, path: file };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('qr:generate', async (_e, text, width) => {
    return reports.generateQr(text, width);
  });

  /* -------------------- IPC: impressoras (SNMP) + Edge -------------------- */

  ipcMain.handle('printer:read', async (_e, ip) => {
    return printers.readPrinter(ip, store.getSettings().snmpCommunity || 'public');
  });

  /* -------------------- IPC: WhatsApp bot (Baileys) -------------------- */

  ipcMain.handle('whatsapp:status', () =>
    waBot ? waBot.getStatus() : { status: 'disconnected', qr: null }
  );
  ipcMain.handle('whatsapp:connect', async () => {
    _log('[IPC] whatsapp:connect recebido, waBot=', !!waBot);
    if (waBot) {
      try {
        await waBot.connectQr();
        _log('[IPC] connectQr() concluído, status=', waBot.status);
      } catch (e) {
        _log('[IPC] connectQr() ERRO:', e.message);
      }
    }
    return waBot ? waBot.getStatus() : { status: 'disconnected', qr: null };
  });
  ipcMain.handle('whatsapp:connectWithCode', async (_e, phone) => {
    _log('[IPC] whatsapp:connectWithCode recebido, waBot=', !!waBot);
    if (!waBot) return { ok: false, error: 'bot indisponível' };
    try {
      return await waBot.connectWithCode(phone);
    } catch (e) {
      _log('[IPC] connectWithCode() ERRO:', e.message);
      return { ok: false, error: e.message };
    }
  });
  ipcMain.handle('whatsapp:logout', async () => (waBot ? waBot.logout() : { ok: true }));
  ipcMain.handle('whatsapp:send', async (_e, to, text) => {
    if (!waBot) return { ok: false, error: 'bot indisponível' };
    try {
      return await waBot.sendText(to, text);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // Abre a página da impressora (ou qualquer URL http) no Microsoft Edge.
  ipcMain.handle('open:edge', async (_e, url) => {
    if (!/^https?:\/\//i.test(url || '')) return { ok: false, error: 'URL inválida' };
    try {
      await shell.openExternal('microsoft-edge:' + url);
      return { ok: true };
    } catch (_e) {
      try {
        await shell.openExternal(url);
        return { ok: true, fallback: true };
      } catch (e2) {
        // navegador padrão
        return { ok: false, error: e2.message };
      }
    }
  });

  ipcMain.handle('action:run', async (_e, type, host, opts) => {
    try {
      switch (type) {
        case 'restart':
          return await actions.restart(host, opts);
        case 'shutdown':
          return await actions.shutdown(host, opts);
        case 'abort':
          return await actions.abort(host);
        case 'message':
          return await actions.message(host, opts && opts.text);
        default:
          return { ok: false, err: 'ação desconhecida' };
      }
    } catch (e) {
      return { ok: false, err: e.message };
    }
  });
}

/* ----------------------------- monitor ----------------------------- */

function startMonitor() {
  monitor = new Monitor(store, (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('monitor:update', state);
    }
  });
  monitor.start();
}

function startWhatsappBot() {
  // WhatsApp auth é POR UTILIZADOR Windows — cada um usa o seu número pessoal.
  // Os dados do app (máquinas, toners) continuam partilhados em ProgramData.
  const authDir = path.join(require('os').homedir(), 'AppData', 'Roaming', 'CentralTI', 'wa-auth');
  _log('[WA] authDir=', authDir, 'isPaired=', fs.existsSync(path.join(authDir, 'creds.json')));
  waBot = new WhatsAppBot(authDir, (st) => {
    _log('[WA] evento status=', st.status, 'error=', st.error || '-');
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('whatsapp:event', st);
    else _log('[WA] mainWindow indisponível — evento não enviado ao renderer!');
  });
  if (waBot.isPaired()) waBot.start().catch((e) => _log('[WA] auto-start erro:', e.message));
}

/* ------------------------------- ciclo -------------------------------- */

app.whenReady().then(async () => {
  if (isShoot) {
    const os = require('os');
    app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-shoot-')));
  } else {
    migrateOldUserData();
  }
  store = new Store(app.getPath('userData'));
  if (!isShoot) migrateDefaultVnc();
  if (isShoot) seedShootData(store);
  registerIpc();
  registerLicenseIpc();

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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && !licenseWindow) createWindow();
  });
});

/** Inicia a aplicação propriamente dita (já com licença válida). */
function startApp() {
  createWindow();
  startMonitor();
  if (!isShoot) {
    startWhatsappBot();
    startLicenseWatch();
  }
}

/* ------------------------------ licença ------------------------------- */

function createActivationWindow(lic) {
  licenseWindow = new BrowserWindow({
    width: 540,
    height: 700,
    resizable: false,
    backgroundColor: '#0f1422',
    title: 'Ativar CentralTI',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  licenseWindow.setMenuBarVisibility(false);
  licenseWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'activation.html'));
  licenseWindow.webContents.on('did-finish-load', () => {
    if (licenseWindow && !licenseWindow.isDestroyed())
      licenseWindow.webContents.send('license:state', lic);
  });
  licenseWindow.on('closed', () => {
    licenseWindow = null;
  });
}

// Revalida a licença periodicamente enquanto o app roda (pega revogação online "na hora").
function startLicenseWatch() {
  if (licenseTimer) clearInterval(licenseTimer);
  licenseTimer = setInterval(
    async () => {
      const lic = await license.evaluate(app.getPath('userData'));
      if (lic.status !== 'ok') {
        if (mainWindow && !mainWindow.isDestroyed()) {
          dialog.showMessageBoxSync(mainWindow, {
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

function registerLicenseIpc() {
  ipcMain.handle('license:get', () => license.evaluate(app.getPath('userData')));
  ipcMain.handle('license:machineId', () => license.getMachineId());
  ipcMain.handle('license:activate', async (_e, key) => {
    const res = license.verifyTokenOffline(key);
    if (!res.valid) return { ok: false, error: res.reason };
    const rev = await license.checkRevocation(license.getMachineId());
    if (rev.revoked)
      return { ok: false, error: rev.message || 'Licença bloqueada pelo fornecedor.' };
    try {
      license.saveLicense(app.getPath('userData'), key);
    } catch (e) {
      return { ok: false, error: 'Não foi possível salvar a licença: ' + e.message };
    }
    return { ok: true, payload: res.payload };
  });
  ipcMain.handle('license:restart', () => {
    app.relaunch();
    app.exit(0);
  });
}

/* ------------------------- captura de telas ------------------------- */

function seedShootData(s) {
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
  s.save();
}

async function runShoot() {
  const dir = path.join(__dirname, 'docs', 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const wc = mainWindow.webContents;
  await new Promise((r) => wc.once('did-finish-load', r));
  await delay(5000); // deixa o 1º ciclo do monitor concluir (ping + WMI)
  try {
    if (monitor) monitor.stop();
  } catch (_) {} // sem reagendamentos durante a captura

  const shots = [
    ['dashboard', 'navigate("dashboard")', 900],
    ['inventario', 'Inv.seg="maquina"; navigate("inventario")', 900],
    ['inventario-impressora', 'Inv.seg="impressora"; navigate("inventario")', 900],
    ['inventario-toner', 'Inv.seg="toner"; navigate("inventario")', 900],
    ['monitoramento', 'Mon.openGroup="Recepção"; navigate("monitoramento")', 3500],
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
