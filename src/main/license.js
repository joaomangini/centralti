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
const PUBLIC_KEY_B64 = 'MCowBQYDK2VwAyEAPLwtTvG8xzgd2KMbPEOVmPA2u1VvGec3lj//65BoXUw=';

// Lista de revogação: um JSON acessível por HTTPS que VOCÊ controla.
// Formato: { "revoked": ["ID-DA-MAQUINA", ...], "messages": { "ID": "motivo" } }
// Pode ser um arquivo raw no GitHub, um Gist, etc. Edite e o bloqueio é "na hora".
const REVOCATION_URL =
  'https://raw.githubusercontent.com/joaomangini/centralti-licencas/master/licencas.json';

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

/**
 * Verifica assinatura + máquina + expiração. Não acessa a internet.
 * `now` permite usar o relógio monotônico do evaluate() (ver monotonicNow).
 */
function verifyTokenOffline(token, now = Date.now()) {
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
    // Formato exigido: YYYY-MM-DD. Antes, um exp malformado virava Invalid
    // Date e a comparação `now > NaN` dava false — ou seja, a licença passava
    // a NUNCA expirar (falha aberta). Agora data ilegível invalida a chave.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.exp))) {
      return { valid: false, reason: 'Chave inválida (data de validade ilegível).', payload: p };
    }
    // Fim do dia no fuso LOCAL, de propósito: "expira em 31/12" deve valer o
    // dia 31 inteiro para o cliente, não terminar às 21h por causa do UTC.
    const exp = new Date(p.exp + 'T23:59:59');
    if (!Number.isFinite(exp.getTime())) {
      return { valid: false, reason: 'Chave inválida (data de validade ilegível).', payload: p };
    }
    if (now > exp.getTime()) {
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

/** Consulta a lista de revogação. Best-effort: sem internet, não bloqueia — ver
 * REVOCATION_GRACE_DAYS abaixo para o limite de quanto tempo isso vale. */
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

// A checagem de revogação é "best-effort": sem internet, evaluate() não
// bloqueia (ver checkRevocation). Isso é necessário p/ uso legítimo offline,
// mas sozinho também significa que bastaria bloquear o acesso de rede a
// REVOCATION_URL (hosts file, firewall) para NUNCA mais ser revogado. Para
// fechar essa brecha sem quebrar o uso offline legítimo: guardamos a data da
// última consulta bem-sucedida e, se passar longo tempo sem conseguir
// confirmar online, a licença para de ser aceita até reconectar.
const REVOCATION_GRACE_DAYS = 21;
const revocationStatePath = (dir) => path.join(dir, 'revocation-state.json');

// O estado fica em ProgramData, pasta onde QUALQUER utilizador da máquina
// escreve (ver ensureSharedAcl). Em texto puro, bastava editar a data para
// esticar a carência para sempre. Selamos com HMAC-SHA256: o conteúdo continua
// legível, mas alterá-lo invalida o selo e o estado é descartado.
//
// Porquê HMAC e não DPAPI (como nas senhas VNC): o DPAPI só é acessível via
// PowerShell, e medimos ~3 s por chamada — inaceitável num caminho que corre
// no arranque do app e de 6 em 6 horas. O HMAC custa microssegundos.
//
// Limite honesto: a chave deriva de um segredo embutido no binário, portanto
// quem desempacotar o asar consegue forjar um selo. Isso eleva a barreira de
// "editar um JSON no Bloco de Notas" (o ataque realista aqui) para engenharia
// reversa. Amarrar ao machineId impede ainda copiar um estado válido de outra
// máquina. Apagar o ficheiro continua a reiniciar a carência uma vez — limite
// intrínseco de licenciamento que corre na máquina do cliente.
const STATE_SECRET = 'CentralTI-revocation-state-v1';

function stateKey() {
  return crypto.createHmac('sha256', STATE_SECRET).update(getMachineId()).digest();
}

function sealState(state) {
  const body = Buffer.from(JSON.stringify(state), 'utf8');
  const mac = crypto.createHmac('sha256', stateKey()).update(body).digest('base64url');
  return 'v1.' + body.toString('base64url') + '.' + mac;
}

function openState(raw) {
  const parts = String(raw).trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null; // inclui o formato antigo em texto puro
  const body = Buffer.from(parts[1], 'base64url');
  const esperado = Buffer.from(
    crypto.createHmac('sha256', stateKey()).update(body).digest('base64url'),
    'utf8'
  );
  const veio = Buffer.from(parts[2], 'utf8');
  // timingSafeEqual exige o mesmo comprimento, senão lança
  if (veio.length !== esperado.length || !crypto.timingSafeEqual(veio, esperado)) return null;
  return JSON.parse(body.toString('utf8'));
}

function loadState(dir) {
  try {
    return openState(fs.readFileSync(revocationStatePath(dir), 'utf8'));
  } catch (_) {
    return null;
  }
}

function saveState(dir, state) {
  try {
    fs.writeFileSync(revocationStatePath(dir), sealState(state), 'utf8');
  } catch (_) {
    /* não crítico — pior caso, a próxima chamada tenta de novo */
  }
}

/**
 * "Agora" que nunca anda para trás.
 *
 * O relógio do Windows é ajustável por qualquer utilizador. Sem isto, atrasar
 * a data revivia uma licença já expirada e congelava o prazo de carência
 * indefinidamente. Guardamos a maior data já observada e usamo-la quando o
 * relógio aparece atrasado — adiantar o relógio continua possível, mas isso só
 * prejudica quem o faz (expira antes).
 */
function monotonicNow(state) {
  const real = Date.now();
  const seen = state && state.maxSeenAt ? Date.parse(state.maxSeenAt) : NaN;
  return Number.isFinite(seen) && seen > real ? seen : real;
}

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
 *   { status:'ok'|'unlicensed'|'invalid'|'revoked'|'unreachable', machineId, payload?, reason? }
 */
async function evaluate(dir) {
  const machineId = getMachineId();
  const token = readSavedLicense(dir);
  if (!token) return { status: 'unlicensed', machineId };

  const state = loadState(dir) || {};
  const now = monotonicNow(state);
  // Marca de água do relógio: gravada em toda avaliação, para que atrasar a
  // data do Windows depois não faça o "agora" recuar.
  const persist = (extra) =>
    saveState(dir, { ...state, ...extra, maxSeenAt: new Date(now).toISOString() });

  const off = verifyTokenOffline(token, now);
  if (!off.valid) {
    persist({});
    return { status: 'invalid', reason: off.reason, payload: off.payload, machineId };
  }

  const rev = await checkRevocation(machineId);
  if (rev.revoked) {
    persist({});
    return {
      status: 'revoked',
      reason: rev.message || 'Licença bloqueada pelo fornecedor.',
      payload: off.payload,
      machineId
    };
  }

  if (rev.ok) {
    // confirmação online bem-sucedida — reinicia a contagem do prazo de carência
    persist({ lastOkAt: new Date(now).toISOString() });
  } else {
    const lastOk = state.lastOkAt ? Date.parse(state.lastOkAt) : NaN;
    if (!Number.isFinite(lastOk)) {
      // 1ª verificação sem histórico (ex.: recém-ativada offline) — dá o
      // benefício do prazo de carência completo a partir de agora.
      persist({ lastOkAt: new Date(now).toISOString() });
    } else if ((now - lastOk) / 86400000 > REVOCATION_GRACE_DAYS) {
      persist({});
      return {
        status: 'unreachable',
        reason: `Não foi possível confirmar a licença on-line há mais de ${REVOCATION_GRACE_DAYS} dias. Conecte-se à internet para revalidar.`,
        payload: off.payload,
        machineId
      };
    } else {
      persist({});
    }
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
  REVOCATION_URL,
  REVOCATION_GRACE_DAYS,
  // exportados para teste: é lógica de segurança e merece verificação direta
  monotonicNow,
  _loadState: loadState,
  _saveState: saveState
};
