'use strict';

/**
 * Cifra as senhas VNC salvas em disco.
 *
 * Contexto: o banco (centralti-data.json) vive em C:\ProgramData\CentralTI,
 * pasta partilhada entre todos os utilizadores Windows da máquina (várias
 * pessoas podem usar o mesmo PC do hospital). Para que qualquer uma delas
 * consiga salvar dados, o grupo "Usuários" tem permissão de Modificar na
 * pasta (ver ensureSharedAcl em main.js) — ou seja, qualquer utilizador local
 * consegue LER o arquivo. Sem cifrar, isso expõe as senhas VNC de todas as
 * máquinas do inventário em texto puro a qualquer pessoa com login no PC.
 *
 * DPAPI "normal" (safeStorage do Electron) não serve aqui: é por-utilizador
 * — quem cifrou é o único que decifra, e o requisito é multiutilizador na
 * MESMA máquina. A solução é DPAPI em escopo de MÁQUINA
 * (DataProtectionScope.LocalMachine): qualquer utilizador local decifra,
 * mas o blob protegido só decifra NESTA máquina — copiar o arquivo para
 * fora (pendrive, backup na nuvem, exfiltração) o torna inútil.
 *
 * Implementação: uma chave mestra AES-256 de 32 bytes é gerada uma vez,
 * protegida via DPAPI LocalMachine (chamando .NET por PowerShell — Node não
 * tem binding nativo para isso) e guardada em master.key. Cada senha VNC é
 * cifrada com essa chave (AES-256-GCM, IV aleatório por valor). A chave fica
 * em cache em memória depois da 1ª descriptografia da sessão.
 *
 * Se o DPAPI falhar por algum motivo (ex.: ambiente não-Windows em dev), cai
 * para uma chave local sem amarração à máquina — pior que o ideal, mas ainda
 * assim cifrado (nunca pior que o texto puro que existia antes).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const logger = require('./logger');

const PREFIX = 'encv2:'; // formato novo (AES-256-GCM + chave mestra DPAPI-LocalMachine)
const OLD_DPAPI_PREFIX = 'enc:v1:'; // formato antigo (DPAPI por-usuário, via safeStorage) — só leitura, para migração

let _masterKey = null;
let _keyFile = null;

function _dpapiLocalMachine(bytes, mode) {
  // mode: 'Protect' | 'Unprotect'
  const b64 = bytes.toString('base64');
  const script =
    `Add-Type -AssemblyName System.Security;` +
    `$b=[Convert]::FromBase64String('${b64}');` +
    `$r=[System.Security.Cryptography.ProtectedData]::${mode}($b,$null,[System.Security.Cryptography.DataProtectionScope]::LocalMachine);` +
    `[Convert]::ToBase64String($r)`;
  const out = execFileSync(
    'powershell',
    ['-NonInteractive', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, encoding: 'utf8' }
  );
  return Buffer.from(out.trim(), 'base64');
}

/** Carrega (ou cria) a chave mestra para este userData dir. Cacheada em memória. */
function getMasterKey(userDataDir) {
  if (_masterKey && _keyFile === userDataDir) return _masterKey;
  _keyFile = userDataDir;
  const file = path.join(userDataDir, 'master.key');

  if (fs.existsSync(file)) {
    const stored = fs.readFileSync(file, 'utf8').trim();
    const isPlain = stored.startsWith('plain:');
    const blob = Buffer.from(isPlain ? stored.slice(6) : stored, 'base64');
    try {
      _masterKey = isPlain ? blob : _dpapiLocalMachine(blob, 'Unprotect');
      return _masterKey;
    } catch (e) {
      // Chave existente mas ilegível (ex.: arquivo movido de outra máquina) —
      // gera uma nova; senhas cifradas com a anterior ficam ilegíveis e serão
      // tratadas como perdidas (decField devolve '' e o usuário reconfigura).
      logger.error('[vncCrypto] falha ao decifrar master.key, gerando nova:', e.message);
    }
  }

  const key = crypto.randomBytes(32);
  try {
    const protectedBlob = _dpapiLocalMachine(key, 'Protect');
    fs.writeFileSync(file, protectedBlob.toString('base64'), 'utf8');
  } catch (e) {
    // Sem DPAPI disponível (fora do Windows, por exemplo) — guarda a chave
    // "nua" localmente. Ainda cifra as senhas (melhor que texto puro), só
    // não amarra à máquina.
    logger.warn('[vncCrypto] DPAPI indisponível, master.key sem proteção adicional:', e.message);
    fs.writeFileSync(file, 'plain:' + key.toString('base64'), 'utf8');
  }
  _masterKey = key;
  return _masterKey;
}

function encField(userDataDir, plain) {
  if (!plain) return '';
  const key = getMasterKey(userDataDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, enc]).toString('base64');
}

function decField(userDataDir, val, safeStorage) {
  if (typeof val !== 'string' || !val) return val || '';

  if (val.startsWith(PREFIX)) {
    try {
      const buf = Buffer.from(val.slice(PREFIX.length), 'base64');
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const data = buf.subarray(28);
      const key = getMasterKey(userDataDir);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch (_) {
      return '';
    }
  }

  // Compatibilidade: registros antigos cifrados com DPAPI por-usuário (safeStorage).
  if (val.startsWith(OLD_DPAPI_PREFIX)) {
    try {
      return safeStorage.decryptString(Buffer.from(val.slice(OLD_DPAPI_PREFIX.length), 'base64'));
    } catch (_) {
      return '';
    }
  }

  // Texto puro (registros criados antes desta correção) — devolve como está;
  // será recifrado no próximo save (ver reencryptLegacy em main.js).
  return val;
}

/** True se o valor já está no formato novo (não precisa recifrar). */
function isEncrypted(val) {
  return typeof val === 'string' && val.startsWith(PREFIX);
}

module.exports = { encField, decField, isEncrypted, PREFIX };
