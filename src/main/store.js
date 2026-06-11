'use strict';

/**
 * Store de dados do CentralTI.
 *
 * Persiste tudo em um único arquivo JSON dentro do userData do app
 * (mais robusto que localStorage: sobrevive a reinstalações da UI,
 * fácil de fazer backup e editar manualmente se preciso).
 *
 * Estrutura do banco:
 *   {
 *     devices:  [...]  // ativos: máquinas, impressoras
 *     toners:   [...]  // estoque/uso de toner
 *     history:  [...]  // auditoria de eventos
 *     counters: [...]  // leituras de contador das impressoras (1 por dia por impressora)
 *     settings: {...}  // configurações do app
 *     meta:     { version, savedAt }
 *   }
 */

const fs = require('fs');
const path = require('path');

const DB_VERSION = 1;

function defaultDb() {
  return {
    meta: { version: DB_VERSION, savedAt: null },
    devices: [],
    toners: [],
    history: [],
    counters: [],
    settings: {
      theme: 'claro',
      vncPort: 5900,
      pingIntervalSec: 30,
      telemetryIntervalSec: 300, // WMI (CPU/RAM/disco) é mais pesado que o ping
      cpuAlert: 90,
      ramAlert: 90,
      lowStockThreshold: 2,
      offlineAlert: true,
      snmpCommunity: 'public',
      snmpAutoMin: 60, // leitura automática das impressoras (minutos, 0 = desligado)
      tonerAlertPct: 15, // alerta quando o menor toner ficar abaixo disto (0 = desligado)
      alertOfflineMin: 5, // alerta quando máquina cair por X minutos (0 = desligado)
      diskAlertPct: 90, // alerta de disco quase cheio (0 = desligado)
      fornecedorWhats: '', // WhatsApp da FG Copiadora (fornecedor de toner/manutenção)
      fornecedorNome: 'FG Copiadora'
    }
  };
}

class Store {
  /** @param {string} userDataDir diretório userData do Electron */
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'centralti-data.json');
    this.db = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = fs.readFileSync(this.file, 'utf8');
        const parsed = JSON.parse(raw);
        // mescla com defaults para tolerar bancos antigos sem campos novos
        const base = defaultDb();
        return {
          ...base,
          ...parsed,
          settings: { ...base.settings, ...(parsed.settings || {}) },
          meta: { ...base.meta, ...(parsed.meta || {}) }
        };
      }
    } catch (err) {
      // backup do arquivo corrompido para não perder dados do usuário
      try {
        const bak = this.file + '.corrupted-' + Date.now();
        fs.copyFileSync(this.file, bak);
        console.error('[store] banco corrompido, backup em', bak, err);
      } catch (_) {
        /* ignore */
      }
    }
    return defaultDb();
  }

  save() {
    this.db.meta.version = DB_VERSION;
    this.db.meta.savedAt = new Date().toISOString();
    const data = JSON.stringify(this.db, null, 2);
    const tmp = this.file + '.tmp';

    // Escrita robusta no Windows. O padrão tmp+rename é atômico, MAS o
    // fs.renameSync (substituir ficheiro existente) FALHA quando o destino está
    // momentaneamente bloqueado por antivírus/indexador — comum em redes
    // corporativas/hospitalares. Antes disto, uma falha de rename perdia TODAS
    // as alterações silenciosamente ("zerava tudo" ao reiniciar).
    // Estratégia: tenta o rename atômico (com retries p/ locks transitórios);
    // se persistir, faz fallback p/ escrita direta no ficheiro final.
    let wroteTmp = false;
    try {
      fs.writeFileSync(tmp, data, 'utf8');
      wroteTmp = true;
    } catch (_) {
      /* tenta direto abaixo */
    }

    let lastErr = null;
    if (wroteTmp) {
      for (let i = 0; i < 6; i++) {
        try {
          fs.renameSync(tmp, this.file);
          return this.db.meta.savedAt;
        } catch (e) {
          lastErr = e;
          this._sleep(120);
        }
      }
    }

    // Fallback: rename falhou (ou tmp não gravou) — escreve direto no ficheiro.
    // Perde a atomicidade, mas garante que os dados ficam gravados; o _load()
    // já trata ficheiros corrompidos fazendo backup.
    for (let i = 0; i < 6; i++) {
      try {
        fs.writeFileSync(this.file, data, 'utf8');
        try {
          if (wroteTmp) fs.unlinkSync(tmp);
        } catch (_) {}
        return this.db.meta.savedAt;
      } catch (e) {
        lastErr = e;
        this._sleep(120);
      }
    }
    throw lastErr || new Error('falha ao gravar dados');
  }

  /** Pausa síncrona curta (ms) para esperar que um lock transitório liberte. */
  _sleep(ms) {
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch (_) {}
  }

  getAll() {
    return this.db;
  }

  /** Substitui uma coleção inteira (devices/toners/history/counters) e salva. */
  setCollection(name, items) {
    if (!['devices', 'toners', 'history', 'counters'].includes(name)) {
      throw new Error('coleção inválida: ' + name);
    }
    this.db[name] = Array.isArray(items) ? items : [];
    return this.save();
  }

  /**
   * Cópia de segurança do banco em userData/backups.
   *   backup('auto', 7)        → backups/auto-YYYY-MM-DD.json (1 por dia, mantém 7)
   *   backup('pre-import', 5)  → backups/pre-import-<timestamp>.json (mantém 5)
   * Nunca lança: backup falhado não pode impedir o app de funcionar.
   */
  backup(prefix = 'auto', keep = 7) {
    try {
      if (!fs.existsSync(this.file)) return null;
      const dir = path.join(path.dirname(this.file), 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const stamp =
        prefix === 'auto'
          ? new Date().toISOString().slice(0, 10)
          : new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const dest = path.join(dir, `${prefix}-${stamp}.json`);
      if (prefix === 'auto' && fs.existsSync(dest)) return dest; // já fez hoje
      fs.copyFileSync(this.file, dest);
      // poda: mantém só os N mais recentes deste prefixo
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith(prefix + '-') && f.endsWith('.json'))
        .sort();
      while (files.length > keep) {
        try {
          fs.unlinkSync(path.join(dir, files.shift()));
        } catch (_) {
          files.length = 0; // não consegue apagar (ACL?) — desiste da poda
        }
      }
      return dest;
    } catch (_) {
      return null;
    }
  }

  getSettings() {
    return this.db.settings;
  }

  setSettings(patch) {
    this.db.settings = { ...this.db.settings, ...(patch || {}) };
    this.save();
    return this.db.settings;
  }

  /** Importa um banco inteiro (restaurar backup). */
  importDb(obj) {
    const base = defaultDb();
    this.db = {
      ...base,
      ...obj,
      settings: { ...base.settings, ...(obj.settings || {}) },
      meta: { ...base.meta, ...(obj.meta || {}) }
    };
    return this.save();
  }
}

module.exports = { Store, defaultDb, DB_VERSION };
