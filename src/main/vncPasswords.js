'use strict';

/**
 * Cifra/decifra o campo vncSenha nos devices, e sinaliza registros em formato
 * antigo (texto puro ou DPAPI por-utilizador) que precisam ser recifrados.
 * A cifragem em si (AES-256-GCM + chave DPAPI de máquina) vive em vncCrypto.js
 * — este módulo só aplica isso à forma de "device"/"lista de devices" e trata
 * a compatibilidade com o formato antigo (enc:v1:, DPAPI por-utilizador).
 *
 * @param {{ getUserDataDir: () => string, safeStorage: import('electron').safeStorage }} deps
 */
function createVncPasswords({ getUserDataDir, safeStorage }) {
  const vncCrypto = require('./vncCrypto');

  function encField(plain) {
    return vncCrypto.encField(getUserDataDir(), plain);
  }

  function decField(val) {
    return vncCrypto.decField(getUserDataDir(), val, safeStorage);
  }

  const encDevices = (items) =>
    (items || []).map((d) => (d && d.vncSenha ? { ...d, vncSenha: encField(d.vncSenha) } : d));
  const decDevices = (items) =>
    (items || []).map((d) => (d && d.vncSenha ? { ...d, vncSenha: decField(d.vncSenha) } : d));

  /** True se algum device tem vncSenha em formato antigo/texto puro (precisa recifrar). */
  function hasLegacyVncSenha(items) {
    return (items || []).some((d) => d && d.vncSenha && !vncCrypto.isEncrypted(d.vncSenha));
  }

  return { encField, decField, encDevices, decDevices, hasLegacyVncSenha };
}

module.exports = { createVncPasswords };
