'use strict';

/**
 * Licenciamento do CentralTI.
 *
 * Modelo: ASSINATURA (com validade) + amarrada à MÁQUINA + revogação ONLINE.
 *
 *  - A licença é um token assinado com Ed25519 pela chave PRIVADA do vendedor
 *    (que NUNCA é distribuída). O app traz apenas a chave PÚBLICA e só verifica.
 *  - O token carrega: cliente, id da máquina, plano, emissão e expiração.
 *    Como é assinado, ninguém consegue forjar nem esticar a validade.
 *  - Verificação offline (assinatura + máquina + expiração) garante o básico
 *    mesmo sem internet. Como os clientes têm internet, há também uma LISTA DE
 *    REVOGAÇÃO online (um JSON numa URL sua) para bloquear na hora um inadimplente.
 *
 * Para emitir chaves use as ferramentas em tools/ (genkeys.js uma vez, keygen.js
 * por cliente). A privada fica em tools/private-key.pem (fora do Git).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

// Chave PÚBLICA de verificação (SPKI, base64). Gerada por tools/genkeys.js.
// A chave PRIVADA correspondente fica só com o vendedor.
const PUBLIC_KEY_B64 = 'MCowBQYDK2VwAyEA8C+mQo5UiWrQlVx3lCdzbgOMWhrHPc3xGSaxqofgS+g=';

// Lista de revogação: um JSON acessível por HTTPS que VOCÊ controla.
// Formato: { "revoked": ["ID-DA-MAQUINA", ...], "messages": { "ID": "motivo" } }
// Pode ser um arquivo raw no GitHub, um Gist, etc. Edite e o bloqueio é "na hora".
const REVOCATION_URL = ''; // ex.: 'https://raw.githubusercontent.com/voce/repo/main/licencas.json'

/* ----------------------------- utilidades ----------------------------- */

function publicKeyObject() {
  return crypto.createPublicKey({
    key: Buffer.from(PUBLIC_KEY_B64, 'base64'),
    type: 'spki',
    format: 'der'
  });
}

const b64urlToBuf = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/* --------------------------- ID da máquina ---------------------------- */

function rawHardwareId() {
  // Windows: MachineGuid do registro é estável por instalação do SO.
  try {
    const out = execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid', {
      encoding: 'utf8',
      windowsHide: true
    });
    const m = out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i);
    if (m) return m[1].trim();
  } catch (_) {
    /* cai no fallback */
  }

  // Fallback: hostname + 1ª MAC física.
  const nics = os.networkInterfaces();
  let mac = '';
  for (const k of Object.keys(nics)) {
    for (const n of nics[k] || []) {
      if (!n.internal && n.mac && n.mac !== '00:00:00:00:00:00') {
        mac = n.mac;
        break;
      }
    }
    if (mac) break;
  }
  return os.hostname() + '|' + mac;
}

let _machineId = null;
/** ID curto e estável desta máquina, no formato XXXX-XXXX-XXXX-XXXX. */
function getMachineId() {
  if (_machineId) return _machineId;
  const h = crypto
    .createHash('sha256')
    .update('CentralTI-v1|' + rawHardwareId())
    .digest('hex')
    .toUpperCase();
  _machineId = h.slice(0, 16).replace(/(.{4})(?=.)/g, '$1-');
  return _machineId;
}

/* ----------------------- verificação do token ------------------------ */

function decodeToken(token) {
  const parts = String(token || '')
    .trim()
    .split('.');
  if (parts.length !== 2) throw new Error('formato');
  const payloadBuf = b64urlToBuf(parts[0]);
  const sigBuf = b64urlToBuf(parts[1]);
  const payload = JSON.parse(payloadBuf.toString('utf8'));
  return { payload, payloadBuf, sigBuf };
}

/** Verifica assinatura + máquina + expiração. Não acessa a internet. */
function verifyTokenOffline(token) {
  let dec;
  try {
    dec = decodeToken(token);
  } catch (_) {
    return { valid: false, reason: 'Chave de licença inválida (formato).' };
  }

  let ok = false;
  try {
    ok = crypto.verify(null, dec.payloadBuf, publicKeyObject(), dec.sigBuf);
  } catch (_) {
    ok = false;
  }
  if (!ok) return { valid: false, reason: 'Chave inválida (assinatura não confere).' };

  const p = dec.payload;
  if (p.machine && p.machine !== getMachineId()) {
    return { valid: false, reason: 'Esta chave foi emitida para outra máquina.', payload: p };
  }
  if (p.exp) {
    const exp = new Date(p.exp + 'T23:59:59');
    if (Date.now() > exp.getTime()) {
      return {
        valid: false,
        reason: 'Licença expirada em ' + p.exp + '.',
        payload: p,
        expired: true
      };
    }
  }
  return { valid: true, payload: p };
}

/* --------------------------- revogação online ------------------------- */

function fetchJson(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let mod;
    try {
      mod = url.startsWith('https') ? require('https') : require('http');
    } catch (e) {
      return reject(e);
    }
    const req = mod.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      let data = '';
      res.on('data', (c) => {
        data += c;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

/** Consulta a lista de revogação. Best-effort: sem internet, não bloqueia. */
async function checkRevocation(machineId) {
  if (!REVOCATION_URL) return { ok: false, revoked: false, reason: 'sem URL' };
  try {
    const data = await fetchJson(REVOCATION_URL);
    const revoked = Array.isArray(data.revoked) && data.revoked.includes(machineId);
    const message = data.messages && data.messages[machineId];
    return { ok: true, revoked, message };
  } catch (e) {
    return { ok: false, revoked: false, error: e.message };
  }
}

/* --------------------- armazenamento da licença ----------------------- */

const licensePath = (dir) => path.join(dir, 'license.key');

function readSavedLicense(dir) {
  try {
    return fs.readFileSync(licensePath(dir), 'utf8').trim();
  } catch (_) {
    return null;
  }
}
function saveLicense(dir, token) {
  fs.writeFileSync(licensePath(dir), String(token).trim(), 'utf8');
}
function clearLicense(dir) {
  try {
    fs.unlinkSync(licensePath(dir));
  } catch (_) {
    /* ok */
  }
}

/* ------------------------- avaliação completa ------------------------- */

/**
 * Estado da licença para o boot:
 *   { status:'ok'|'unlicensed'|'invalid'|'revoked', machineId, payload?, reason? }
 */
async function evaluate(dir) {
  const machineId = getMachineId();
  const token = readSavedLicense(dir);
  if (!token) return { status: 'unlicensed', machineId };

  const off = verifyTokenOffline(token);
  if (!off.valid) return { status: 'invalid', reason: off.reason, payload: off.payload, machineId };

  const rev = await checkRevocation(machineId);
  if (rev.revoked) {
    return {
      status: 'revoked',
      reason: rev.message || 'Licença bloqueada pelo fornecedor.',
      payload: off.payload,
      machineId
    };
  }
  return { status: 'ok', payload: off.payload, machineId, online: rev.ok };
}

module.exports = {
  getMachineId,
  verifyTokenOffline,
  checkRevocation,
  evaluate,
  readSavedLicense,
  saveLicense,
  clearLicense,
  licensePath,
  REVOCATION_URL
};
