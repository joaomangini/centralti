/* global require, process, __dirname, console */
'use strict';

/**
 * CentralTI — entrada HEADLESS para a demo em Docker (sem Electron).
 *
 * O que sobe: o mesmo Store, os mesmos handlers (ipc/*) e o mesmo servidor web
 * do app desktop; só o que depende do Windows/desktop é trocado por um stub.
 *
 * Regras desta demo:
 *   - Os dados vivem SÓ em CENTRALTI_DATA (volume do container). Este arquivo
 *     nunca olha C:\ProgramData nem qualquer pasta do host.
 *   - Nenhuma conexão sai do container: o monitor é SIMULADO (sem ping/WMI),
 *     as impressoras devolvem leituras de mentira e ações remotas, VNC,
 *     Wake-on-LAN, AD e WhatsApp respondem "indisponível na demo".
 *   - A senha do login web vem só de variável de ambiente; não há padrão.
 *
 * Variáveis: CENTRALTI_DATA (padrão /data), CENTRALTI_PORT (8080),
 * CENTRALTI_DEMO_USER (demo), CENTRALTI_DEMO_PASSWORD (obrigatória, 8+ chars),
 * CENTRALTI_WEB_ALLOW (opcional, lista de IPs/CIDR), CENTRALTI_LOG_LEVEL (info).
 */

const fs = require('fs');
const path = require('path');

const pkg = require('../package.json');
const appState = require('../src/main/appState');
const logger = require('../src/main/logger');
const { Store } = require('../src/main/store');
const { Monitor } = require('../src/main/monitor');
const { createAuth } = require('../src/main/operators');
const { createRegistry } = require('../src/main/ipc/registry');
const { registerAll } = require('../src/main/ipc');
const { createWebService } = require('../src/main/webService');
const { recordCounterSample } = require('../src/main/counters');
const { MIN_PASS } = require('../src/main/webauth');
const reports = require('../src/main/reports');
const { seedIfMissing, OFFLINE_DEMO } = require('./seed');

const INDISPONIVEL = 'Indisponível na demo em Docker (só no app Windows).';

function falhar(msg) {
  console.error('[centralti-demo] ' + msg);
  process.exit(1);
}

/* ------------------------------ configuração ------------------------------ */

const dataDir = path.resolve(process.env.CENTRALTI_DATA || '/data');
if (/programdata/i.test(dataDir)) {
  falhar('CENTRALTI_DATA não pode apontar para ProgramData: a demo não toca nos dados reais.');
}
const port = Number(process.env.CENTRALTI_PORT) || 8080;
const usuario = (process.env.CENTRALTI_DEMO_USER || 'demo').trim();
const senha = process.env.CENTRALTI_DEMO_PASSWORD || '';
if (senha.length < MIN_PASS) {
  falhar(
    `defina CENTRALTI_DEMO_PASSWORD com pelo menos ${MIN_PASS} caracteres (veja .env.example).`
  );
}

/* ------------------------- stubs do que é desktop ------------------------- */

const app = {
  getPath: () => dataDir,
  getVersion: () => pkg.version
};
const naoHaTela = async () => ({ canceled: true });
const dialog = {
  showSaveDialog: naoHaTela,
  showOpenDialog: naoHaTela,
  showMessageBoxSync: () => 0
};
const shell = {
  openExternal: async () => {
    throw new Error(INDISPONIVEL);
  },
  openPath: async () => INDISPONIVEL,
  showItemInFolder: () => {}
};
const ipcMain = { handle() {}, on() {}, once() {}, removeHandler() {}, removeAllListeners() {} };

// Ações remotas (shutdown/qwinsta/PowerShell) não existem no Linux.
const actions = {
  runOne: async () => ({ ok: false, err: INDISPONIVEL, error: INDISPONIVEL }),
  runBatch: async (_type, hosts) => ({
    ok: false,
    details: (hosts || []).map((host) => ({ host, ok: false, err: INDISPONIVEL }))
  })
};

// Leitura SNMP simulada: nada de tráfego para a rede, nem a fictícia.
const impressoras = {
  readPrinter: async (ip) => {
    const h = [...String(ip)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const dias = Math.floor(Date.now() / 86400000);
    return {
      ok: true,
      counter: 20000 + (h % 30000) + (dias % 5000),
      serial: `DEMO${String(h).slice(-6)}`,
      toners: [
        { desc: 'Toner Preto', pct: 8 + (h % 90) },
        { desc: 'Cilindro', pct: 40 + (h % 55) }
      ]
    };
  }
};

// As senhas VNC não existem na demo, então não há o que cifrar (e a cifra real usa DPAPI).
const vncPasswords = {
  encDevices: (d) => d,
  decDevices: (d) => d,
  decField: (v) => v,
  hasLegacyVncSenha: () => false
};

/* --------------------------- monitor simulado ---------------------------- */

/**
 * Mesma classe do app (estado, avisos à tela, refresh), mas o ciclo não faz
 * ping nem WMI: inventa números plausíveis para os dispositivos da demo.
 */
class MonitorDemo extends Monitor {
  async _tick() {
    if (!this._running) return;
    this._ticking = true;
    try {
      const devices = (this.store.getAll().devices || []).filter(
        (d) => d.tipo === 'maquina' && d.host
      );
      this._pruneState(devices);
      const agora = new Date();
      const iso = agora.toISOString();
      const boot = new Date(agora.getTime() - 3 * 86400000).toISOString();
      const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
      devices.forEach((d, i) => {
        const prev = this.state[d.id] || {};
        const online = !OFFLINE_DEMO.includes(d.id);
        const e = { ...prev, id: d.id, nome: d.nome, host: d.host, lastCheck: iso };
        e.fromCache = false;
        e.online = online;
        if (!online) {
          Object.assign(e, { latency: null, cpu: null, ram: null, disk: null });
        } else {
          const base = 15 + ((i * 37) % 45);
          e.latency = 1 + ((i * 7 + agora.getSeconds()) % 9);
          e.cpu = clamp(Math.round((prev.cpu ?? base) + (Math.random() - 0.5) * 16), 3, 97);
          e.ram = clamp(Math.round((prev.ram ?? 35 + base) + (Math.random() - 0.5) * 8), 10, 96);
          e.disk = 38 + ((i * 11) % 50);
          e.diskTotal = i % 2 ? 512 : 256;
          e.diskFree = Math.round(e.diskTotal * (1 - e.disk / 100) * 10) / 10;
          e.user = d.usuario || null;
          e.model = 'Desktop Demo';
          e.vendor = 'Demo Corp';
          e.serial = `DEMO-${d.id.toUpperCase()}`;
          e.boot = boot.replace(/\D/g, '').slice(0, 14);
          e.osname = 'Windows 11 Pro';
          e.osver = '10.0.22631';
          e.ip = d.host;
          e.mac = `02:00:00:00:00:${(i + 16).toString(16).padStart(2, '0').toUpperCase()}`;
          e.lastSeen = iso;
          e.wmiAt = iso;
          e.lastWmiOk = iso;
          e.wmiErr = null;
          e.cpuHist = [...(prev.cpuHist || []), e.cpu].slice(-12);
          e.ramHist = [...(prev.ramHist || []), e.ram].slice(-12);
        }
        this.state[d.id] = e;
      });
      this._emitNow();
    } finally {
      this._ticking = false;
      if (this._running) this._schedule(10000);
    }
  }
}

/* --------------------------------- start --------------------------------- */

async function main() {
  fs.mkdirSync(dataDir, { recursive: true });
  logger.init(dataDir, { level: process.env.CENTRALTI_LOG_LEVEL || 'info' });
  const log = logger;

  const criou = seedIfMissing(dataDir);
  log.info(
    criou
      ? '[demo] dados fictícios criados em ' + dataDir
      : '[demo] dados existentes mantidos em ' + dataDir
  );

  appState.store = new Store(dataDir);
  appState.auth = createAuth(() => appState.store.getSettings().operadores || []);

  const webAllow = (process.env.CENTRALTI_WEB_ALLOW || '').trim();
  await appState.store.setSettings({
    webEnabled: true,
    webPort: port,
    webBind: 'todas', // dentro do container precisa ser 0.0.0.0; quem restringe é o compose (127.0.0.1)
    ...(webAllow ? { webAllow } : {})
  });

  const dbForRenderer = () => appState.store.getAll();
  const registry = createRegistry(ipcMain);

  appState.webService = createWebService({
    app,
    appState,
    handlers: registry.handlers,
    dbForRenderer,
    getBridge: () => ({
      createToken() {
        throw new Error(INDISPONIVEL);
      },
      stop() {}
    }),
    reports,
    rendererDir: path.join(__dirname, '..', 'src', 'renderer'),
    novncDir: path.join(__dirname, '..', 'node_modules', '@novnc', 'novnc'),
    log: (...a) => log.info(...a),
    notifyDbChanged: () => appState.webService.broadcast('db:changed', {})
  });

  registerAll({
    ipcMain: registry.ipc,
    getWebService: () => appState.webService,
    app,
    dialog,
    shell,
    dbForRenderer,
    vncPasswords,
    recordCounterSample,
    reports,
    printers: impressoras,
    actions,
    log
  });

  // Canais que o módulo ipc/* liga direto a rede/Windows, sem passar por stub.
  const semDemo = async () => ({ ok: false, error: INDISPONIVEL, err: INDISPONIVEL });
  ['wol:wake', 'vnc:probe', 'ad:list', 'open:edge'].forEach((canal) => {
    registry.handlers[canal] = { fn: semDemo };
  });

  appState.monitor = new MonitorDemo(appState.store, (estado) =>
    appState.webService.broadcast('monitor:update', estado)
  );
  appState.monitor.start();

  // Login da demo: recriado a cada partida, para a senha do .env sempre valer.
  appState.webService.users.upsert(usuario, senha, 'admin');

  const estado = await appState.webService.apply();
  if (!estado.running) falhar('servidor web não subiu: ' + (estado.error || 'erro desconhecido'));
  log.info(
    `[demo] CentralTI ${pkg.version} (demo) em http://0.0.0.0:${estado.port} — usuário: ${usuario}`
  );

  const encerrar = (sinal) => {
    log.info('[demo] encerrando (' + sinal + ')');
    appState.monitor.stop();
    appState.webService.stop();
    process.exit(0);
  };
  process.on('SIGTERM', () => encerrar('SIGTERM'));
  process.on('SIGINT', () => encerrar('SIGINT'));
}

main().catch((e) => falhar(e && e.stack ? e.stack : String(e)));
