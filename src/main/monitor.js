'use strict';

const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { validHost: isValidHost } = require('./validHost');

const TCP_TIMEOUT_MS = 800;
const PING_TIMEOUT_MS = 1000;
const PING_CONCURRENCY = 32;
const WMI_TIMEOUT_MS = 10000;
const WMI_CONCURRENCY = 6;
// Métricas WMI mais antigas que isto (último sucesso) são apagadas da UI.
const WMI_STALE_MS = 5 * 60 * 1000;
const HIST_LEN = 12; // amostras de CPU/RAM guardadas p/ os minigráficos
const EMIT_THROTTLE_MS = 250;

/* ---------------------------- alcançabilidade ---------------------------- */

// Conecta numa porta TCP. Devolve a latência em ms, ou null se não houve resposta.
// "Conexão recusada" (RST) também prova que a máquina está ligada e respondeu.
function tcpProbe(host, port, timeout = TCP_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let done = false;
    const sock = net.connect({ host, port });
    const fim = (v) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch (_) {}
      resolve(v);
    };
    const lat = () => Math.max(1, Date.now() - t0);
    sock.setTimeout(timeout);
    sock.once('connect', () => fim(lat()));
    sock.once('timeout', () => fim(null));
    sock.once('error', (e) =>
      fim(e && /** @type {NodeJS.ErrnoException} */ (e).code === 'ECONNREFUSED' ? lat() : null)
    );
  });
}

// Fallback ICMP (só se nenhuma porta TCP respondeu).
function icmpPing(host) {
  return new Promise((resolve) => {
    const proc = spawn('ping', ['-n', '1', '-w', String(PING_TIMEOUT_MS), host], {
      windowsHide: true
    });
    let out = '';
    proc.stdout.on('data', (d) => {
      out += d.toString();
    });
    proc.on('close', (code) => {
      // Robusto p/ IPv4/IPv6 e saída localizada pt-BR/en: vivo só com tempo de
      // resposta e sem mensagem de "inacessível/timeout".
      const reply = /(?:tempo|time)\s*[=<]\s*(\d+)\s*ms/i.exec(out);
      const bad = /(inacess|unreachable|esgotad|timed out|expir)/i.test(out);
      resolve(code === 0 && reply && !bad ? Math.max(1, parseInt(reply[1], 10)) : null);
    });
    proc.on('error', () => resolve(null));
  });
}

// Testa a porta VNC da máquina e as portas do Windows (SMB 445, RPC 135) em
// paralelo; sem processo por máquina. Só recorre ao ICMP se nada respondeu.
async function pingHost(device) {
  const host = String(device.host || '').trim();
  // Valida ANTES de qualquer conexão: um host como "-t" seria lido pelo ping como opção.
  if (!isValidHost(host)) return { alive: false, latency: null };
  const vnc = Number(device.vncPorta);
  const portas = [
    ...new Set([Number.isInteger(vnc) && vnc > 0 && vnc < 65536 ? vnc : 5900, 445, 135])
  ];
  const res = await Promise.all(portas.map((p) => tcpProbe(host, p)));
  const ok = res.filter((v) => v !== null);
  if (ok.length) return { alive: true, latency: Math.min(...ok) };
  const ms = await icmpPing(host);
  return ms !== null ? { alive: true, latency: ms } : { alive: false, latency: null };
}

/* --------------------------------- WMI ---------------------------------- */

function wmiQuery(host) {
  if (!isValidHost(host)) return Promise.reject(new Error('host inválido'));
  const h = host.trim();
  const cmd = [
    `$ErrorActionPreference='Stop';$s=$null;`,
    `try{`,
    `$o=New-CimSessionOption -Protocol Dcom;`,
    `$s=New-CimSession -ComputerName '${h}' -SessionOption $o -OperationTimeoutSec 8 -EA Stop;`,
    `$cpu=[math]::Round((Get-CimInstance -CimSession $s Win32_Processor|Measure-Object LoadPercentage -Average).Average,1);`,
    `$os=Get-CimInstance -CimSession $s Win32_OperatingSystem;`,
    `$ram=[math]::Round(($os.TotalVisibleMemorySize-$os.FreePhysicalMemory)/$os.TotalVisibleMemorySize*100,1);`,
    `$d=Get-CimInstance -CimSession $s Win32_LogicalDisk -Filter "DeviceID='C:'";`,
    `$disk=[math]::Round(($d.Size-$d.FreeSpace)/$d.Size*100,1);`,
    `$dfGB=[math]::Round($d.FreeSpace/1GB,1);`,
    `$dtGB=[math]::Round($d.Size/1GB,1);`,
    `$cs=Get-CimInstance -CimSession $s Win32_ComputerSystem;`,
    `$usr=($cs.UserName -replace '.*\\\\','');`,
    `$bios=Get-CimInstance -CimSession $s Win32_BIOS;`,
    `$boot=$os.LastBootUpTime.ToString('yyyyMMddHHmmss');`,
    `$osname=($os.Caption -replace 'Microsoft ','');`,
    `$nic=Get-CimInstance -CimSession $s Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True'|Select-Object -First 1;`,
    `Remove-CimSession $s;`,
    `[pscustomobject]@{cpu=$cpu;ram=$ram;disk=$disk;dfGB=$dfGB;dtGB=$dtGB;usr=$usr;`,
    `model=$cs.Model;vendor=$cs.Manufacturer;serial=$bios.SerialNumber;`,
    `boot=$boot;osname=$osname;osver=$os.Version;`,
    `ip=$nic.IPAddress[0];mac=$nic.MACAddress}|ConvertTo-Json -Compress`,
    `}catch{if($s){try{Remove-CimSession $s -EA SilentlyContinue}catch{}};exit 1}`
  ].join('');

  return new Promise((resolve, reject) => {
    const proc = spawn(
      'powershell',
      ['-NonInteractive', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
      { windowsHide: true }
    );
    let out = '';
    proc.stdout.on('data', (d) => {
      out += d.toString();
    });
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('timeout'));
    }, WMI_TIMEOUT_MS);
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error('wmi-error'));
      try {
        resolve(JSON.parse(out.trim()));
      } catch {
        reject(new Error('wmi-parse'));
      }
    });
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

class Semaphore {
  constructor(n) {
    this._n = n;
    this._q = [];
  }
  acquire() {
    return new Promise((res) => {
      if (this._n > 0) {
        this._n--;
        res();
      } else this._q.push(res);
    });
  }
  release() {
    if (this._q.length) this._q.shift()();
    else this._n++;
  }
}

// Campos que sobrevivem ao reinício no cache em disco: identidade da máquina.
// (CPU/RAM/disco/uptime ficam de fora: seriam valores velhos passando por atuais.)
const CACHE_FIELDS = [
  'id',
  'nome',
  'host',
  'user',
  'model',
  'vendor',
  'serial',
  'osname',
  'osver',
  'ip',
  'mac',
  'lastSeen'
];

class Monitor {
  constructor(store, onUpdate) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.state = {};
    this._timer = null;
    this._running = false;
    this._ticking = false;
    this._pingSem = new Semaphore(PING_CONCURRENCY);
    this._sem = new Semaphore(WMI_CONCURRENCY);
    this._emitTimer = null;
    this._cacheFile =
      store && store.file ? path.join(path.dirname(store.file), 'monitor-cache.json') : null;
    this._loadCache();
  }

  /* ----- cache em disco: ao abrir já há o último usuário/modelo/IP conhecidos ----- */

  _loadCache() {
    if (!this._cacheFile) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this._cacheFile, 'utf8'));
      Object.keys(raw || {}).forEach((id) => {
        const c = raw[id];
        if (!c || typeof c !== 'object') return;
        const e = {};
        CACHE_FIELDS.forEach((k) => {
          if (c[k] != null) e[k] = c[k];
        });
        // Sem lastCheck: a UI mostra "Aguardando" até a 1ª verificação real.
        this.state[id] = { ...e, id, online: null, lastCheck: null, fromCache: true };
      });
    } catch (_) {
      /* sem cache ou ilegível: começa vazio */
    }
  }

  _saveCache() {
    if (!this._cacheFile) return;
    try {
      const out = {};
      Object.keys(this.state).forEach((id) => {
        const s = this.state[id],
          e = {};
        CACHE_FIELDS.forEach((k) => {
          if (s[k] != null) e[k] = s[k];
        });
        out[id] = e;
      });
      fs.writeFileSync(this._cacheFile, JSON.stringify(out), 'utf8');
    } catch (_) {
      /* cache é só conveniência: falhar não pode afetar o app */
    }
  }

  /* ----- ciclo de vida ----- */

  start() {
    if (this._running) return;
    this._running = true;
    this._schedule(0);
  }

  stop() {
    this._running = false;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._emitTimer) {
      clearTimeout(this._emitTimer);
      this._emitTimer = null;
    }
  }

  /** Verificação imediata; por padrão força também a telemetria WMI completa. */
  async refresh(force = true) {
    if (this._ticking) return;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    await this._tick(force);
  }

  getAll() {
    return this.state;
  }

  // A conexão VNC funcionou: a máquina está ligada, sem esperar o próximo ciclo.
  markOnline(id) {
    const s = this.state[id];
    if (!s) return;
    const now = new Date().toISOString();
    s.online = true;
    s.lastSeen = now;
    s.lastCheck = now;
    s.fromCache = false;
    this._emit();
  }

  _schedule(ms) {
    this._timer = setTimeout(() => this._tick(), ms);
  }

  // Envia o estado à UI, no máximo ~4x/s (o WMI de várias máquinas termina em rajada).
  _emit() {
    if (!this.onUpdate || this._emitTimer) return;
    this._emitTimer = setTimeout(() => {
      this._emitTimer = null;
      try {
        this.onUpdate(this.state);
      } catch (_) {}
    }, EMIT_THROTTLE_MS);
  }

  _emitNow() {
    if (this._emitTimer) {
      clearTimeout(this._emitTimer);
      this._emitTimer = null;
    }
    if (this.onUpdate) {
      try {
        this.onUpdate(this.state);
      } catch (_) {}
    }
  }

  async _tick(force = false) {
    if (!this._running) return;
    this._ticking = true;
    try {
      const devices = (this.store.getAll().devices || []).filter(
        (d) => d.tipo === 'maquina' && d.host
      );
      this._pruneState(devices); // máquinas removidas deixam de ocupar o estado

      // Fase 1: ping de TODAS em paralelo; o status online/offline já vai à tela.
      await Promise.all(devices.map((d) => this._pingPhase(d)));
      this._emitNow();

      // Fase 2: WMI das que responderam; cada uma aparece assim que termina.
      // O WMI (PowerShell + DCOM por máquina) é bem mais pesado que o ping: roda na
      // sua própria cadência (settings.telemetryIntervalSec), não a cada ping.
      const teleSec = Math.max(30, Number(this.store.getSettings().telemetryIntervalSec) || 300);
      const devidas = devices.filter((d) => {
        const e = this.state[d.id];
        if (!e || !e.online) return false;
        return force || !e.wmiAt || Date.now() - new Date(e.wmiAt).getTime() >= teleSec * 1000;
      });
      await Promise.all(devidas.map((d) => this._wmiPhase(d)));
      this._emitNow();
      this._saveCache();
    } finally {
      this._ticking = false;
      if (this._running) {
        const secs = Math.max(10, this.store.getSettings().pingIntervalSec || 30);
        this._schedule(secs * 1000);
      }
    }
  }

  /**
   * Descarta do state as máquinas que não estão mais no inventário (excluídas,
   * ou que perderam o host). Sem isto o state só crescia: entradas de máquinas
   * apagadas ficavam para sempre em memória E eram reenviadas ao renderer
   * inteiras a cada ciclo.
   */
  _pruneState(devices) {
    const vivos = new Set(devices.map((d) => d.id));
    for (const id of Object.keys(this.state)) {
      if (!vivos.has(id)) delete this.state[id];
    }
  }

  async _pingPhase(device) {
    let prev = this.state[device.id] || {};
    // Host trocado no cadastro: nada do que se sabia (modelo, série, MAC...) vale mais.
    if (prev.host && prev.host !== device.host) prev = { id: device.id };
    const now = new Date().toISOString();
    const entry = {
      ...prev,
      id: device.id,
      nome: device.nome,
      host: device.host,
      lastCheck: now,
      fromCache: false
    };

    await this._pingSem.acquire();
    try {
      const { alive, latency } = await pingHost(device);
      entry.online = alive;
      entry.latency = latency;
      if (alive) entry.lastSeen = now;
      else {
        entry.cpu = null;
        entry.ram = null;
        entry.disk = null;
      } // offline: nenhuma métrica é atual
    } catch {
      entry.online = false;
      entry.latency = null;
      entry.cpu = null;
      entry.ram = null;
      entry.disk = null;
    } finally {
      this._pingSem.release();
    }
    this.state[device.id] = entry;
  }

  async _wmiPhase(device) {
    const entry = this.state[device.id];
    if (!entry) return;
    const now = new Date().toISOString();
    entry.wmiAt = now;
    await this._sem.acquire();
    try {
      const w = await wmiQuery(device.host);
      entry.cpu = w.cpu ?? null;
      entry.ram = w.ram ?? null;
      entry.disk = w.disk ?? null;
      entry.diskFree = w.dfGB ?? null;
      entry.diskTotal = w.dtGB ?? null;
      entry.user = w.usr ?? null;
      entry.model = w.model ?? null;
      entry.vendor = w.vendor ?? null;
      entry.serial = w.serial ?? null;
      entry.boot = w.boot ?? null;
      entry.osname = w.osname ?? null;
      entry.osver = w.osver ?? null;
      entry.ip = w.ip ?? null;
      entry.mac = w.mac ?? null;
      entry.wmiErr = null;
      entry.lastWmiOk = now;
      // histórico p/ os minigráficos (últimas HIST_LEN leituras)
      if (entry.cpu != null) entry.cpuHist = [...(entry.cpuHist || []), entry.cpu].slice(-HIST_LEN);
      if (entry.ram != null) entry.ramHist = [...(entry.ramHist || []), entry.ram].slice(-HIST_LEN);
    } catch (e) {
      entry.wmiErr = e.message;
      // Mantém os últimos valores bons por até WMI_STALE_MS; depois apaga,
      // para não mostrar CPU/RAM de horas atrás como se fossem atuais.
      const lastOk = entry.lastWmiOk ? new Date(entry.lastWmiOk).getTime() : 0;
      if (Date.now() - lastOk > WMI_STALE_MS) {
        entry.cpu = null;
        entry.ram = null;
        entry.disk = null;
      }
    } finally {
      this._sem.release();
    }
    this._emit();
  }
}

module.exports = { Monitor, tcpProbe, pingHost };
