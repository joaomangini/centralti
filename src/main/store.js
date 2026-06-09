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
    settings: {
      theme: 'claro',
      vncPort: 5900,
      pingIntervalSec: 30,
      cpuAlert: 90,
      ramAlert: 90,
      lowStockThreshold: 2,
      offlineAlert: true,
      snmpCommunity: 'public',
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

  /** Substitui uma coleção inteira (devices/toners/history) e salva. */
  setCollection(name, items) {
    if (!['devices', 'toners', 'history'].includes(name)) {
      throw new Error('coleção inválida: ' + name);
    }
    this.db[name] = Array.isArray(items) ? items : [];
    return this.save();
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
