'use strict';

/**
 * Ações remotas em máquinas Windows da rede, via utilitários nativos:
 *   - reiniciar / desligar / abortar  -> shutdown.exe (RPC, \\host); se falhar, WMI
 *   - mensagem na tela                -> msg.exe (/server:host)
 *   - bloquear tela                   -> tsdiscon da sessão ativa (qwinsta /server)
 *   - logoff                          -> logoff <sessão> /server; se falhar, WMI
 *
 * (Ctrl+Alt+Del NÃO entra aqui — é enviado pelo próprio noVNC no modo
 *  expandido via RFB.sendCtrlAltDel(); o SO não permite injetar a SAS remotamente.)
 *
 * Requisitos no alvo: a conta que roda o CentralTI precisa de direito
 * administrativo na máquina remota (Admin$/RPC liberados).
 *
 * Por que NÃO há fallback para "mensagem" nem para "bloquear" via WMI: um
 * processo criado por WMI roda na sessão 0, sem tela. O WMI diria "sucesso" sem
 * que o usuário visse a mensagem ou a tela fosse bloqueada: um falso positivo.
 */

const { spawn } = require('child_process');
const { validHost } = require('./validHost');

const RUN_TIMEOUT_MS = 15000;
const BATCH_CONCURRENCY = 8;

function run(cmd, args, timeoutMs = RUN_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let p;
    try {
      p = spawn(cmd, args, { windowsHide: true });
    } catch (e) {
      return resolve({ ok: false, code: -1, out: '', err: e.message });
    }
    let out = '';
    let err = '';
    let fim = false;
    const done = (r) => {
      if (fim) return;
      fim = true;
      clearTimeout(t);
      resolve(r);
    };
    const t = setTimeout(() => {
      try {
        p.kill();
      } catch (_) {}
      done({ ok: false, code: -1, out: out.trim(), err: 'tempo esgotado' });
    }, timeoutMs);
    p.stdout.on('data', (d) => {
      out += d.toString();
    });
    p.stderr.on('data', (d) => {
      err += d.toString();
    });
    p.on('close', (code) => done({ ok: code === 0, code, out: out.trim(), err: err.trim() }));
    p.on('error', (e) => done({ ok: false, code: -1, out: '', err: e.message }));
  });
}

// Atraso (segundos) do shutdown.exe: inteiro entre 0 e 600. Qualquer outra coisa
// vira o padrão, para não passar lixo vindo do renderer ao utilitário do Windows.
function safeDelay(v, padrao) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 600 ? String(n) : String(padrao);
}

// Win32Shutdown via WMI (alternativa quando o shutdown.exe é recusado). Flags:
// 4 logoff forçado, 5 desligar forçado, 6 reiniciar forçado. O host já foi
// validado (validHost não aceita aspas), então a interpolação é segura.
function wmiShutdown(host, flag) {
  const h = host.trim();
  const ps =
    `$r=(Get-WmiObject Win32_OperatingSystem -ComputerName '${h}' -EnableAllPrivileges -ErrorAction Stop).Win32Shutdown(${Number(flag)});` +
    `if($r.ReturnValue -ne 0){exit 1}`;
  return run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], 20000);
}

// Procura a sessão interativa ativa ("Active"/"Ativo") na saída do qwinsta.
function parseActiveSession(txt) {
  for (const line of String(txt || '').split(/\r?\n/)) {
    const m = /\s(\d+)\s+(Active|Ativo)\b/i.exec(line);
    if (m) return m[1];
  }
  return null;
}

async function activeSession(host) {
  const q = await run('qwinsta', [`/server:${host.trim()}`], 8000);
  return q.ok ? parseActiveSession(q.out) : null;
}

/* ------------------------------ ações ------------------------------ */

async function restart(
  host,
  { message = 'Reinicialização remota pelo CentralTI', delay = 10 } = {}
) {
  if (!validHost(host)) throw new Error('host inválido');
  const r = await run('shutdown', [
    '/r',
    '/m',
    `\\\\${host.trim()}`,
    '/t',
    safeDelay(delay, 10),
    '/c',
    String(message).slice(0, 120)
  ]);
  if (r.ok) return r;
  const w = await wmiShutdown(host, 6); // alternativa: reinício imediato
  return w.ok ? { ...w, out: 'reiniciando (via WMI, sem contagem)' } : r;
}

async function shutdown(host, { message = 'Desligamento remoto pelo CentralTI', delay = 10 } = {}) {
  if (!validHost(host)) throw new Error('host inválido');
  const r = await run('shutdown', [
    '/s',
    '/m',
    `\\\\${host.trim()}`,
    '/t',
    safeDelay(delay, 10),
    '/c',
    String(message).slice(0, 120)
  ]);
  if (r.ok) return r;
  const w = await wmiShutdown(host, 5);
  return w.ok ? { ...w, out: 'desligando (via WMI, sem contagem)' } : r;
}

function abort(host) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
  return run('shutdown', ['/a', '/m', `\\\\${host.trim()}`]);
}

/**
 * A mensagem é o último argumento do msg.exe. Se começar com "/", o próprio
 * msg.exe a interpreta como OPÇÃO (ex.: "/time:9999") em vez de texto —
 * injeção de argumento, já que o texto vem digitado pelo operador. O spawn com
 * array impede shell, mas não impede isto: quem separa opção de texto é o
 * próprio executável. Removemos as barras iniciais.
 */
function sanitizeMessage(text) {
  return String(text || '')
    .replace(/^[\s/\\]+/, '')
    .slice(0, 255);
}

function message(host, text) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
  const msg = sanitizeMessage(text);
  if (!msg) return Promise.reject(new Error('mensagem vazia'));
  return run('msg', ['*', `/server:${host.trim()}`, msg]);
}

// Bloqueia a tela: desconecta a sessão ativa (os programas continuam abertos e
// o usuário volta pela tela de login).
async function lock(host) {
  if (!validHost(host)) throw new Error('host inválido');
  const id = await activeSession(host);
  if (!id) {
    return {
      ok: false,
      code: -1,
      out: '',
      err: 'nenhuma sessão ativa encontrada (ninguém logado ou sem acesso)'
    };
  }
  const r = await run('tsdiscon', [id, `/server:${host.trim()}`], 10000);
  return r.ok ? { ...r, out: `tela bloqueada (sessão ${id} desconectada)` } : r;
}

async function logoff(host) {
  if (!validHost(host)) throw new Error('host inválido');
  const id = await activeSession(host);
  if (id) {
    const r = await run('logoff', [id, `/server:${host.trim()}`], 10000);
    if (r.ok) return { ...r, out: `logoff da sessão ${id}` };
  }
  const w = await wmiShutdown(host, 4);
  return w.ok
    ? { ...w, out: 'logoff forçado (via WMI)' }
    : { ok: false, code: w.code, out: '', err: w.err || 'não foi possível fazer logoff' };
}

/** Executa UMA ação num host. type: restart|shutdown|abort|message|lock|logoff */
async function runOne(type, host, opts = {}) {
  try {
    switch (type) {
      case 'restart':
        return await restart(host, opts);
      case 'shutdown':
        return await shutdown(host, opts);
      case 'abort':
        return await abort(host);
      case 'message':
        return await message(host, opts && opts.text);
      case 'lock':
        return await lock(host);
      case 'logoff':
        return await logoff(host);
      default:
        return { ok: false, err: 'ação desconhecida' };
    }
  } catch (e) {
    return { ok: false, err: e.message };
  }
}

/** Executa a mesma ação em várias máquinas, no máximo BATCH_CONCURRENCY de cada vez. */
async function runBatch(type, hosts, opts = {}) {
  const lista = [...new Set((hosts || []).filter((h) => typeof h === 'string'))];
  const details = new Array(lista.length);
  let next = 0;
  const worker = async () => {
    while (next < lista.length) {
      const i = next++;
      const r = await runOne(type, lista[i], opts);
      details[i] = {
        host: lista[i],
        ok: !!r.ok,
        out: r.out || '',
        err: r.ok ? '' : r.err || r.out || 'falhou'
      };
    }
  };
  await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, lista.length) }, worker));
  const okCount = details.filter((d) => d.ok).length;
  return { type, total: lista.length, okCount, failCount: lista.length - okCount, details };
}

module.exports = {
  restart,
  shutdown,
  abort,
  message,
  lock,
  logoff,
  runOne,
  runBatch,
  parseActiveSession,
  validHost,
  sanitizeMessage
};
