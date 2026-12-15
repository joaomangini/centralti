'use strict';

const crypto = require('crypto');

/**
 * Importação de dados: backup JSON do CentralTI, JSON/CSV do WayMon e planilhas CSV
 * de máquinas. Também faz a MESCLA (acrescenta o que falta sem apagar o que existe).
 */

function mainUid() {
  return crypto.randomUUID();
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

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
    // WayMon Vision exporta { machines: [...] }
    const extra = Array.isArray(raw.machines)
      ? raw.machines.filter(looksLikeMachine).map(toDevice)
      : [];
    // só objetos entram; cada device precisa de id e tipo válidos
    const devices = (Array.isArray(raw.devices) ? raw.devices : [])
      .filter(isObj)
      .map((d) => (d.tipo || !looksLikeMachine(d) ? d : toDevice(d))) // registro estilo WayMon dentro de "devices"
      .filter((d) => d.tipo === 'maquina' || d.tipo === 'impressora')
      .map((d) => (d.id ? d : { ...d, id: mainUid() }));
    const out = {
      devices: devices.concat(extra),
      toners: (Array.isArray(raw.toners) ? raw.toners : [])
        .filter(isObj)
        .map((t) => (t.id ? t : { ...t, id: mainUid() })),
      history: (Array.isArray(raw.history) ? raw.history : []).filter(isObj),
      settings: isObj(raw.settings) ? raw.settings : undefined,
      meta: isObj(raw.meta) ? raw.meta : undefined
    };
    Object.keys(raw).forEach((k) => {
      if (['devices', 'toners', 'history', 'settings', 'meta', 'machines'].includes(k)) return;
      if (looksLikeMachine(raw[k])) out.devices.push(toDevice(raw[k]));
    });
    return out;
  }
  throw new Error('formato de arquivo não reconhecido');
}

/* ------------------------------- CSV ------------------------------- */

// Divide o texto em linhas de células. Aceita aspas ("a;b"), aspas duplas escapadas
// ("") e quebra de linha dentro de célula. delim: ';' ou ','.
function parseCsvRows(text, delim) {
  const rows = [];
  let row = [],
    cell = '',
    q = false;
  const bruto = String(text);
  const s = bruto.charCodeAt(0) === 0xfeff ? bruto.slice(1) : bruto; // tira o BOM do Excel
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const CSV_ALIAS = {
  nome: 'name',
  name: 'name',
  maquina: 'name',
  host: 'host',
  ip: 'host',
  endereco: 'host',
  porta: 'port',
  port: 'port',
  vncporta: 'port',
  setor: 'sector',
  sector: 'sector',
  usuario: 'user',
  user: 'user',
  senha: 'password',
  password: 'password',
  vncsenha: 'password',
  patrimonio: 'patrimonio',
  obs: 'obs',
  observacoes: 'obs'
};

/** CSV de máquinas → devices. Exige coluna host/ip; ignora linhas sem host. */
function parseCsvMachines(text) {
  const first = String(text).split(/\r?\n/, 1)[0] || '';
  const delim = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = parseCsvRows(text, delim);
  if (rows.length < 2) throw new Error('CSV vazio ou sem linhas de dados');
  const cols = rows[0].map((h) => CSV_ALIAS[semAcento(h)] || null);
  if (!cols.includes('host')) throw new Error('o CSV precisa de uma coluna "host" (ou "ip")');
  const devices = [];
  rows.slice(1).forEach((r) => {
    const o = {};
    cols.forEach((k, i) => {
      if (k && r[i] != null) o[k] = String(r[i]).trim();
    });
    if (!o.host) return;
    if (!o.name) o.name = o.host;
    devices.push(toDevice(o));
  });
  if (!devices.length) throw new Error('nenhuma máquina com host no CSV');
  return { devices, toners: [], history: [] };
}

/** Lê o conteúdo de um arquivo de importação (JSON ou CSV, pelo nome). */
function parseImportFile(text, filename) {
  if (/\.csv$/i.test(filename || '')) return parseCsvMachines(text);
  return normalizeImport(JSON.parse(text));
}

/* ------------------------------ mesclar ------------------------------ */

function deviceKey(d) {
  const t = d.tipo;
  if (t === 'maquina' && d.host)
    return `maquina|${String(d.host).trim().toLowerCase()}|${String(d.vncPorta || '5900').trim()}`;
  if (t === 'impressora' && d.ip) return `impressora|${String(d.ip).trim().toLowerCase()}`;
  return `${t}|nome|${String(d.nome || '')
    .trim()
    .toLowerCase()}`;
}

/**
 * Acrescenta a `inc` o que ainda não existe em `cur`. Não altera nem apaga nada do
 * que já está cadastrado; configurações NÃO são mexidas.
 * Devolve { devices, toners, history, added: {devices, toners, history}, skipped }.
 */
function mergeDb(cur, inc) {
  const devices = (cur.devices || []).slice();
  const toners = (cur.toners || []).slice();
  const history = (cur.history || []).slice();
  const keys = new Set(devices.map(deviceKey));
  const tIds = new Set(toners.map((t) => t.id));
  const hIds = new Set(history.map((h) => h.id));
  const added = { devices: 0, toners: 0, history: 0 };
  let skipped = 0;

  const dIds = new Set(devices.map((d) => d.id));
  (inc.devices || []).forEach((d) => {
    const k = deviceKey(d);
    if (keys.has(k)) {
      skipped++;
      return;
    }
    keys.add(k);
    // mesmo id de outra máquina já cadastrada: gera um novo (id repetido confundiria a edição)
    if (!d.id || dIds.has(d.id)) d = { ...d, id: mainUid() };
    dIds.add(d.id);
    devices.push(d);
    added.devices++;
  });
  (inc.toners || []).forEach((t) => {
    if (tIds.has(t.id)) {
      skipped++;
      return;
    }
    tIds.add(t.id);
    toners.push(t);
    added.toners++;
  });
  (inc.history || []).forEach((h) => {
    if (h.id && hIds.has(h.id)) {
      skipped++;
      return;
    }
    if (h.id) hIds.add(h.id);
    history.push(h);
    added.history++;
  });
  history.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
  return { devices, toners, history, added, skipped };
}

module.exports = {
  mainUid,
  looksLikeMachine,
  toDevice,
  normalizeImport,
  parseCsvRows,
  parseCsvMachines,
  parseImportFile,
  mergeDb,
  deviceKey
};
