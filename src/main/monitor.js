'use strict';

const { spawn } = require('child_process');
const { validHost } = require('./validHost');

const PING_TIMEOUT_MS = 2000;
// Teto absoluto por ping, caso o processo trave (resolução de nome pendurada,
// pipe bloqueado). O -w já cobre o caso normal; isto é só rede de segurança.
const PING_HARD_TIMEOUT_MS = 5000;
const WMI_TIMEOUT_MS = 10000;
const WMI_CONCURRENCY = 4;
// Métricas WMI mais antigas que isto (último SUCESSO) são apagadas da UI.
const WMI_STALE_MS = 5 * 60 * 1000;
// Cada ping é um processo do Windows. Sem teto, um parque de 200 máquinas
// abria 200 processos de uma vez a cada ciclo (30 s por padrão) — o que
// derrubava o desempenho da máquina do operador. Com 32 em paralelo e o
// timeout de 2 s, 200 máquinas levam ~13 s no pior caso, ainda dentro do ciclo.
const PING_CONCURRENCY = 32;

function pingHost(host) {
  // Valida ANTES do spawn: um host como "-t" seria lido pelo ping como opção.
  if (!validHost(host)) return Promise.resolve({ alive: false, latency: null });
  return new Promise((resolve) => {
    // stderr vai para 'ignore' de propósito: um pipe de stderr que ninguém lê
    // enche o buffer do SO e o processo filho BLOQUEIA a escrever nele. Como
    // aqui não havia timeout, essa Promise nunca resolvia, o _tick() nunca
    // terminava e o monitor congelava de vez (ficava preso em _ticking).
    const proc = spawn('ping', ['-n', '1', '-w', String(PING_TIMEOUT_MS), host.trim()], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    let out = '';
    let settled = false;
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve(r);
    };
    // Rede de segurança: o ping já tem -w, mas resolução de nome travada podia
    // esticar isto. Garante que a Promise SEMPRE resolve.
    const guard = setTimeout(() => {
      try {
        proc.kill();
      } catch (_) {}
      done({ alive: false, latency: null });
    }, PING_HARD_TIMEOUT_MS);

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
      done({ alive, latency: alive ? parseInt(reply[1], 10) : null });
    });
    proc.on('error', () => done({ alive: false, latency: null }));
  });
}

function wmiQuery(host) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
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
    // stderr ignorado: o script já captura os próprios erros (catch + exit 1).
    // Um pipe de stderr sem leitor encheria e travaria o PowerShell — aqui o
    // timeout resgataria, mas ao custo de 10 s por máquina a cada ciclo.
    const proc = spawn(
      'powershell',
      ['-NonInteractive', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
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
    this._pingSem = new Semaphore(PING_CONCURRENCY);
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
      this._pruneState(devices);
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

  async _checkDevice(device, force = false) {
    const prev = this.state[device.id] || {};
    const now = new Date().toISOString();
    const entry = { ...prev, id: device.id, nome: device.nome, host: device.host, lastCheck: now };

    try {
      await this._pingSem.acquire();
      let alive, latency;
      try {
        ({ alive, latency } = await pingHost(device.host));
      } finally {
        this._pingSem.release();
      }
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
          entry.lastWmiOk = now;
        } catch (e) {
          entry.wmiErr = e.message;
          // Mantém os últimos valores bons por até WMI_STALE_MS; depois apaga,
          // para não mostrar CPU/RAM de horas atrás como se fossem atuais.
          // Usa o último SUCESSO do WMI — não a última tentativa (lastCheck é
          // renovado a cada ciclo, então a idade nunca passava de 5 min).
          const lastOk = prev.lastWmiOk ? new Date(prev.lastWmiOk).getTime() : 0;
          if (Date.now() - lastOk > WMI_STALE_MS) {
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
