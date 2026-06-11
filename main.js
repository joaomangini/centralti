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
// Sem isto as notificações nativas do Windows não aparecem (toast precisa do AppUserModelID).
app.setAppUserModelId('br.com.centralti');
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
// Rotação: ao passar de 1 MB vira .old (mantém 1 geração) — nunca cresce sem limite.
const _logPath = path.join(app.getPath('userData'), 'centralti-wa-debug.log');
const _LOG_MAX = 1024 * 1024;
let _logSize = null;
const _log = (...args) => {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}\n`;
  process.stdout.write(line);
  try {
    if (_logSize === null) {
      try {
        _logSize = fs.statSync(_logPath).size;
      } catch (_) {
        _logSize = 0;
      }
    }
    if (_logSize > _LOG_MAX) {
      try {
        fs.rmSync(_logPath + '.old', { force: true });
        fs.renameSync(_logPath, _logPath + '.old');
      } catch (_) {}
      _logSize = 0;
    }
    fs.appendFileSync(_logPath, line);
    _logSize += line.length;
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
      if (err) _log('[acl] aviso (sem permissão p/ ajustar ACL?):', err.message);
    }
  );
}

/* --------------------------- notificações ---------------------------- */

// Notificação nativa do Windows; clicar foca o app e navega para a view dada.
function notify(title, body, view) {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({
      title,
      body,
      icon: path.join(__dirname, 'assets', 'icon.png')
    });
    n.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        if (view) mainWindow.webContents.send('ui:navigate', view);
      }
    });
    n.show();
  } catch (e) {
    _log('[notify] erro:', e.message);
  }
}

/* ------------------------ alertas do monitor -------------------------- */

// Estado dos alertas (só desta sessão): evita repetir a mesma notificação.
const AlertState = {
  offline: new Map(), // deviceId -> { since, notified } (só após ter sido visto online)
  seenOnline: new Set(), // ids vistos online nesta sessão (não alarma máquina já desligada no boot)
  disk: new Map(), // deviceId -> timestamp do último aviso
  toner: new Map() // deviceId -> timestamp do último aviso
};

function checkMonitorAlerts(state) {
  const s = store.getSettings();
  const offMin = Number(s.alertOfflineMin) || 0;
  const diskPct = Number(s.diskAlertPct) || 0;
  const now = Date.now();

  Object.values(state).forEach((e) => {
    if (!e || !e.id) return;

    if (e.online === true) {
      AlertState.seenOnline.add(e.id);
      AlertState.offline.delete(e.id);
    } else if (e.online === false && offMin > 0 && AlertState.seenOnline.has(e.id)) {
      // só alarma quem CAIU durante a sessão — máquina que já abriu offline
      // (desligada de propósito) não gera ruído no boot
      let a = AlertState.offline.get(e.id);
      if (!a) {
        a = { since: now, notified: false };
        AlertState.offline.set(e.id, a);
      }
      if (!a.notified && now - a.since >= offMin * 60000) {
        a.notified = true;
        notify(
          'Máquina offline',
          `${e.nome} (${e.host}) está sem responder há ${offMin} min.`,
          'monitoramento'
        );
      }
    }

    if (diskPct > 0 && typeof e.disk === 'number') {
      if (e.disk >= diskPct) {
        const last = AlertState.disk.get(e.id) || 0;
        if (now - last > 24 * 3600 * 1000) {
          // no máximo 1 aviso por dia por máquina
          AlertState.disk.set(e.id, now);
          const livre = e.diskFree != null ? ` (livre ${e.diskFree} GB)` : '';
          notify(
            'Disco quase cheio',
            `${e.nome}: disco C: em ${e.disk}%${livre}.`,
            'monitoramento'
          );
        }
      } else if (e.disk < diskPct - 5) {
        AlertState.disk.delete(e.id); // liberou espaço — rearma o alerta
      }
    }
  });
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
    if (snmpTimer) {
      clearTimeout(snmpTimer);
      snmpTimer = null;
    }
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
    // a importação SUBSTITUI o banco — guarda o atual antes (recuperável em backups/)
    store.backup('pre-import', 5);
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

  // dados p/ a tabela de páginas por mês (a UI mostra 6 meses; o Excel sai com 12)
  ipcMain.handle('report:impressaoData', (_e, months) =>
    reports.monthlyPages(store.getAll(), Math.max(1, Math.min(24, Number(months) || 6)))
  );

  ipcMain.handle('report:impressao', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Salvar relatório de impressão',
      defaultPath: `impressao-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    const buf = reports.generateImpressaoXlsx(store.getAll(), 12);
    fs.writeFileSync(filePath, buf);
    return { ok: true, path: filePath };
  });
  // Captura de tela: recebe um PNG (dataURL) vindo do canvas VNC no renderer e
  // grava na pasta de Imagens do operador. Silencioso: o VNC é viewOnly, então
  // o usuário da máquina remota não percebe nada.
  // Pasta onde as capturas são gravadas (pasta de Imagens do operador).
  const capturasDir = () => path.join(app.getPath('pictures'), 'CentralTI', 'Capturas');

  ipcMain.handle('capture:save', async (_e, deviceName, dataUrl) => {
    try {
      const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
      if (!m) return { ok: false, error: 'Imagem inválida' };
      const buf = Buffer.from(m[1], 'base64');
      const dir = capturasDir();
      fs.mkdirSync(dir, { recursive: true });
      const safe =
        String(deviceName || 'tela')
          .replace(/[^\w.\- ]+/g, '_')
          .trim() || 'tela';
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = path.join(dir, `${safe}_${ts}.png`);
      fs.writeFileSync(file, buf);
      return { ok: true, path: file, dir };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Abre o Explorer com a captura recém-salva já selecionada.
  // Por segurança, só aceita arquivos dentro da pasta de capturas.
  ipcMain.handle('capture:showFile', async (_e, file) => {
    try {
      const real = path.resolve(String(file || ''));
      if (!real.startsWith(capturasDir() + path.sep) || !fs.existsSync(real)) {
        return { ok: false, error: 'Arquivo não encontrado' };
      }
      shell.showItemInFolder(real);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Abre a pasta de capturas no Explorer (cria se ainda não existir).
  ipcMain.handle('capture:openFolder', async () => {
    try {
      const dir = capturasDir();
      fs.mkdirSync(dir, { recursive: true });
      const err = await shell.openPath(dir);
      return err ? { ok: false, error: err } : { ok: true, path: dir };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('qr:generate', async (_e, text, width) => {
    return reports.generateQr(text, width);
  });

  /* -------------------- IPC: impressoras (SNMP) + Edge -------------------- */

  ipcMain.handle('printer:read', async (_e, ip, deviceId) => {
    const r = await printers.readPrinter(ip, store.getSettings().snmpCommunity || 'public');
    // leitura manual também alimenta o histórico de contadores (relatório mensal)
    if (r && r.ok && r.counter != null && deviceId) {
      const dev = (store.getAll().devices || []).find((d) => d.id === deviceId);
      if (dev) {
        recordCounterSample(dev, r.counter);
        store.save();
      }
    }
    return r;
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
    try {
      checkMonitorAlerts(state);
    } catch (e) {
      _log('[alertas] erro:', e.message);
    }
  });
  monitor.start();
}

/* -------------------- SNMP automático das impressoras -------------------- */

// Guarda a leitura de contador no histórico (1 amostra por impressora por dia —
// a última do dia vale). É daqui que sai o relatório de páginas por mês.
function recordCounterSample(device, counter) {
  const db = store.getAll();
  if (!Array.isArray(db.counters)) db.counters = [];
  const day = new Date().toISOString().slice(0, 10);
  const ex = db.counters.find((c) => c.deviceId === device.id && c.day === day);
  if (ex) {
    ex.counter = counter;
    ex.ts = new Date().toISOString();
    ex.nome = device.nome;
    ex.setor = device.setor || '';
  } else {
    db.counters.push({
      id: mainUid(),
      deviceId: device.id,
      nome: device.nome,
      setor: device.setor || '',
      day,
      ts: new Date().toISOString(),
      counter
    });
  }
  // retenção: ~25 meses cobre relatório de 12 + margem de comparação anual
  const cut = new Date();
  cut.setMonth(cut.getMonth() - 25);
  const cutDay = cut.toISOString().slice(0, 10);
  db.counters = db.counters.filter((c) => c.day >= cutDay);
}

// Alerta de toner baixo após leitura automática (1 aviso/dia por impressora;
// rearma quando o nível sobe — toner trocado).
function checkTonerAlert(device, reading) {
  const pct = Number(store.getSettings().tonerAlertPct) || 0;
  if (!(pct > 0) || !reading || !reading.ok) return;
  const known = (reading.toners || []).filter((t) => typeof t.pct === 'number' && t.pct >= 0);
  if (!known.length) return;
  const min = Math.min(...known.map((t) => t.pct));
  if (min > pct) {
    AlertState.toner.delete(device.id);
    return;
  }
  const last = AlertState.toner.get(device.id) || 0;
  if (Date.now() - last < 24 * 3600 * 1000) return;
  AlertState.toner.set(device.id, Date.now());
  notify(
    'Toner baixo',
    `${device.nome}${device.setor ? ' (' + device.setor + ')' : ''}: toner em ${min}%. Clique para pedir a troca.`,
    'dashboard'
  );
}

let snmpTimer = null;

// Varre todas as impressoras com IP (lotes de 5, como na leitura manual).
async function snmpSweep() {
  const s = store.getSettings();
  const devices = store.getAll().devices || [];
  const imps = devices.filter((d) => d.tipo === 'impressora' && d.ip);
  if (!imps.length) return;
  _log('[snmp-auto] lendo', imps.length, 'impressora(s)');
  const BATCH = 5;
  for (let i = 0; i < imps.length; i += BATCH) {
    await Promise.all(
      imps.slice(i, i + BATCH).map(async (p) => {
        const r = await printers.readPrinter(p.ip, s.snmpCommunity || 'public');
        p.snmp = r;
        if (r && r.ok) {
          if (r.counter != null) recordCounterSample(p, r.counter);
          checkTonerAlert(p, r);
        }
      })
    );
  }
  store.setCollection('devices', devices);
  // renderer pode estar com a tela de impressoras aberta — manda o banco fresco
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('db:changed', dbForRenderer());
  }
}

// Reagenda-se sozinho; mudanças no intervalo (Configurações) valem no próximo ciclo.
function scheduleSnmpAuto(delayMs) {
  if (snmpTimer) clearTimeout(snmpTimer);
  snmpTimer = setTimeout(async () => {
    const min = Number(store.getSettings().snmpAutoMin) || 0;
    if (min > 0) {
      try {
        await snmpSweep();
      } catch (e) {
        _log('[snmp-auto] erro:', e.message);
      }
    }
    scheduleSnmpAuto(Math.max(5, min > 0 ? min : 5) * 60000);
  }, delayMs);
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
  if (!isShoot) {
    migrateDefaultVnc();
    store.backup('auto', 7); // cópia diária de segurança (mantém as últimas 7)
    ensureSharedAcl(); // garante escrita p/ todos os utilizadores Windows da máquina
  }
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
    scheduleSnmpAuto(2 * 60000); // 1ª varredura SNMP ~2 min após abrir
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
