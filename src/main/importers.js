'use strict';

/**
 * Importação tolerante a formatos — aceita tanto o backup nativo do CentralTI
 * quanto o antigo maquinas.json do WayMon (name/sector/port/password/user).
 */

const crypto = require('crypto');

function mainUid() {
  return crypto.randomUUID();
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

module.exports = { mainUid, looksLikeMachine, toDevice, normalizeImport };
