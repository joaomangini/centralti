'use strict';

const { spawn } = require('child_process');

const PING_TIMEOUT_MS = 2000;
const WMI_TIMEOUT_MS = 10000;
const WMI_CONCURRENCY = 4;

function pingHost(host) {
  return new Promise((resolve) => {
    const proc = spawn('ping', ['-n', '1', '-w', String(PING_TIMEOUT_MS), host], {
      windowsHide: true
    });
    let out = '';
    proc.stdout.on('data', (d) => {
      out += d.toString();
    });
    proc.on('close', (code) => {
      // Robusto p/ IPv4 e IPv6 (respostas IPv6 não trazem "TTL=") e para saída
      // localizada pt-BR/en: considera vivo só com tempo de resposta e sem
      // mensagem de "inacessível/timeout".
      const reply = /(?:tempo|time)\s*[=<]\s*(\d+)\s*ms/i.exec(out);
      const bad = /(inacess|unreachable|esgotad|timed out|expir)/i.test(out);
      const alive = code === 0 && !!reply && !bad;
      resolve({ alive, latency: alive ? parseInt(reply[1], 10) : null });
    });
    proc.on('error', () => resolve({ alive: false, latency: null }));
  });
}

function isValidHost(host) {
  return typeof host === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.\-_]{0,253}$/.test(host.trim());
}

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

class Monitor {
  constructor(store, onUpdate) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.state = {};
    this._timer = null;
    this._running = false;
    this._ticking = false;
    this._sem = new Semaphore(WMI_CONCURRENCY);
  }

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

  _schedule(ms) {
    this._timer = setTimeout(() => this._tick(), ms);
  }

  async _tick(force = false) {
    if (!this._running) return;
    this._ticking = true;
    try {
      const devices = (this.store.getAll().devices || []).filter(
        (d) => d.tipo === 'maquina' && d.host
      );
      await Promise.all(devices.map((d) => this._checkDevice(d, force)));
      if (this.onUpdate) this.onUpdate(this.state);
    } finally {
      this._ticking = false;
      if (this._running) {
        const secs = Math.max(10, this.store.getSettings().pingIntervalSec || 30);
        this._schedule(secs * 1000);
      }
    }
  }

  async _checkDevice(device, force = false) {
    const prev = this.state[device.id] || {};
    const now = new Date().toISOString();
    const entry = { ...prev, id: device.id, nome: device.nome, host: device.host, lastCheck: now };

    try {
      const { alive, latency } = await pingHost(device.host);
      entry.online = alive;
      entry.latency = latency;
      this.state[device.id] = entry; // status já visível no ping (não espera o WMI)

      if (alive) {
        entry.lastSeen = now;
        // O WMI é bem mais pesado que o ping (spawn de PowerShell + DCOM por
        // máquina) — roda na sua própria cadência, não a cada ping. Marca a
        // TENTATIVA (não o sucesso) p/ não martelar máquinas com WMI bloqueado.
        const teleSec = Math.max(30, Number(this.store.getSettings().telemetryIntervalSec) || 300);
        const due =
          force || !entry.wmiAt || Date.now() - new Date(entry.wmiAt).getTime() >= teleSec * 1000;
        if (!due) {
          this.state[device.id] = entry;
          return;
        }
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
        } catch (e) {
          entry.wmiErr = e.message;
          const age = prev.lastCheck ? Date.now() - new Date(prev.lastCheck).getTime() : Infinity;
          if (age > 300000) {
            entry.cpu = null;
            entry.ram = null;
            entry.disk = null;
          }
        } finally {
          this._sem.release();
        }
      } else {
        entry.cpu = null;
        entry.ram = null;
        entry.disk = null;
      }
    } catch {
      entry.online = false;
      entry.latency = null;
      entry.cpu = null;
      entry.ram = null;
      entry.disk = null;
    }

    this.state[device.id] = entry;
  }
}

module.exports = { Monitor };
