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
const logger = require('./logger');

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
      fornecedorNome: 'FG Copiadora',
      // Sai da sessão do operador após X minutos sem uso (0 = nunca).
      // Num PC partilhado, sem isto tudo o que os colegas fizerem sai no nome
      // de quem abriu a app de manhã — a auditoria viraria ficção.
      autoLogoutMin: 10
    }
  };
}

class Store {
  /** @param {string} userDataDir diretório userData do Electron */
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'centralti-data.json');
    /** Fila de gravação — ver save(). */
    this._fila = Promise.resolve();
    /**
     * Preenchido quando o banco estava corrompido no arranque:
     *   { backupUsado: <caminho|null>, copiaDoCorrompido: <caminho|null> }
     * O main.js usa isto para AVISAR quem está a usar. Sem aviso, a app abria
     * vazia e a pessoa concluía que perdera tudo — e a primeira gravação
     * destruía mesmo o ficheiro original.
     */
    this.recuperacao = null;
    this.db = this._load();
    this._limparTmpOrfaos();
  }

  /** Mescla com os defaults para tolerar bancos antigos sem campos novos. */
  _comDefaults(parsed) {
    const base = defaultDb();
    return {
      ...base,
      ...parsed,
      settings: { ...base.settings, ...(parsed.settings || {}) },
      meta: { ...base.meta, ...(parsed.meta || {}) }
    };
  }

  _load() {
    if (!fs.existsSync(this.file)) return defaultDb();

    try {
      return this._comDefaults(JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (err) {
      logger.error('[store] banco corrompido:', err.message);

      // 1) guarda o corrompido — pode ser recuperável à mão mais tarde
      let copia = null;
      try {
        copia = this.file + '.corrupted-' + Date.now();
        fs.copyFileSync(this.file, copia);
      } catch (_) {
        copia = null;
      }

      // 2) tenta o backup automático mais recente ANTES de desistir. Abrir a
      //    app vazia é o pior desfecho possível: a pessoa recadastra tudo e a
      //    primeira gravação apaga de vez o inventário do hospital.
      const doBackup = this._carregarBackupMaisRecente();
      if (doBackup) {
        this.recuperacao = { backupUsado: doBackup.caminho, copiaDoCorrompido: copia };
        logger.warn('[store] banco recuperado a partir do backup', doBackup.caminho);
        return doBackup.db;
      }

      this.recuperacao = { backupUsado: null, copiaDoCorrompido: copia };
      logger.error('[store] nenhum backup utilizável — a abrir com banco vazio');
      return defaultDb();
    }
  }

  /** Percorre backups/ do mais recente para o mais antigo até um abrir bem. */
  _carregarBackupMaisRecente() {
    try {
      const dir = path.join(path.dirname(this.file), 'backups');
      if (!fs.existsSync(dir)) return null;
      const candidatos = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => path.join(dir, f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

      for (const caminho of candidatos) {
        try {
          const db = this._comDefaults(JSON.parse(fs.readFileSync(caminho, 'utf8')));
          return { caminho, db };
        } catch (_) {
          /* backup também corrompido — tenta o anterior */
        }
      }
    } catch (_) {
      /* sem backups acessíveis */
    }
    return null;
  }

  /** Restos de gravações interrompidas (queda de energia a meio de um save). */
  _limparTmpOrfaos() {
    try {
      const dir = path.dirname(this.file);
      const base = path.basename(this.file);
      fs.readdirSync(dir)
        .filter((f) => f.startsWith(base + '.') && f.endsWith('.tmp'))
        .forEach((f) => {
          try {
            fs.unlinkSync(path.join(dir, f));
          } catch (_) {}
        });
    } catch (_) {}
  }

  /**
   * Grava o banco. As chamadas são SERIALIZADAS: uma gravação só começa depois
   * de a anterior terminar.
   *
   * Porquê: com save() assíncrono, duas gravações simultâneas (o utilizador a
   * guardar enquanto a varredura SNMP automática também guarda) escreviam no
   * MESMO ficheiro .tmp ao mesmo tempo. O conteúdo misturava-se e o .tmp
   * corrompido era promovido a banco oficial — num teste de 12 rodadas, 7
   * corromperam o ficheiro. Enquanto o save era síncrono isso não podia
   * acontecer; foi ao torná-lo assíncrono que a janela se abriu.
   *
   * A fila resolve na raiz, e ainda dá um .tmp único por gravação como segunda
   * barreira (caso duas instâncias da app partilhem a pasta apesar do lock de
   * instância única).
   */
  save() {
    this._fila = Promise.resolve(this._fila)
      .catch(() => {}) // uma gravação falhada não pode travar as seguintes
      .then(() => this._saveAgora());
    return this._fila;
  }

  async _saveAgora() {
    this.db.meta.version = DB_VERSION;
    this.db.meta.savedAt = new Date().toISOString();
    const data = JSON.stringify(this.db, null, 2);
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;

    // Escrita robusta no Windows. O padrão tmp+rename é atômico, MAS o
    // fs.rename (substituir ficheiro existente) FALHA quando o destino está
    // momentaneamente bloqueado por antivírus/indexador — comum em redes
    // corporativas/hospitalares. Antes disto, uma falha de rename perdia TODAS
    // as alterações silenciosamente ("zerava tudo" ao reiniciar).
    // Estratégia: tenta o rename atômico (com retries assíncronos p/ locks
    // transitórios — sem bloquear a event loop do processo principal, que
    // também atende IPC, o ping/WMI do monitor, a ponte VNC e o WhatsApp);
    // se persistir, faz fallback p/ escrita direta no ficheiro final.
    let wroteTmp = false;
    try {
      await fs.promises.writeFile(tmp, data, 'utf8');
      wroteTmp = true;
    } catch (_) {
      /* tenta direto abaixo */
    }

    let lastErr = null;
    if (wroteTmp) {
      for (let i = 0; i < 6; i++) {
        try {
          await fs.promises.rename(tmp, this.file);
          return this.db.meta.savedAt;
        } catch (e) {
          lastErr = e;
          await this._sleep(120);
        }
      }
    }

    // Fallback: rename falhou (ou tmp não gravou) — escreve direto no ficheiro.
    // Perde a atomicidade, mas garante que os dados ficam gravados; o _load()
    // já trata ficheiros corrompidos fazendo backup.
    for (let i = 0; i < 6; i++) {
      try {
        await fs.promises.writeFile(this.file, data, 'utf8');
        try {
          if (wroteTmp) await fs.promises.unlink(tmp);
        } catch (_) {}
        return this.db.meta.savedAt;
      } catch (e) {
        lastErr = e;
        await this._sleep(120);
      }
    }
    throw lastErr || new Error('falha ao gravar dados');
  }

  /** Pausa assíncrona curta (ms) para esperar que um lock transitório liberte. */
  _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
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
    if (name === 'history') this._pruneHistory();
    return this.save();
  }

  /**
   * Mantém no máximo 12 meses de histórico.
   * Entradas sem timestamp válido ficam ao final (não são descartadas).
   */
  _pruneHistory() {
    const cut = new Date();
    cut.setMonth(cut.getMonth() - 12);
    const cutIso = cut.toISOString();
    this.db.history = this.db.history.filter((h) => !h.ts || h.ts >= cutIso);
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

  async setSettings(patch) {
    this.db.settings = { ...this.db.settings, ...(patch || {}) };
    await this.save();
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
