'use strict';

/**
 * Ações remotas em máquinas Windows da rede, via utilitários nativos:
 *   - reiniciar / desligar / abortar  -> shutdown.exe (RPC, \\host)
 *   - mensagem na tela                -> msg.exe (/server:host)
 *
 * (Ctrl+Alt+Del NÃO entra aqui — é enviado pelo próprio noVNC no modo
 *  expandido via RFB.sendCtrlAltDel(); o SO não permite injetar a SAS remotamente.)
 *
 * Requisitos no alvo: a conta que roda o CentralTI precisa de direito
 * administrativo na máquina remota (Admin$/RPC liberados).
 */

const { spawn } = require('child_process');
const { validHost } = require('./validHost');

function run(cmd, args) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '',
      err = '';
    p.stdout.on('data', (d) => {
      out += d.toString();
    });
    p.stderr.on('data', (d) => {
      err += d.toString();
    });
    p.on('close', (code) => resolve({ ok: code === 0, code, out: out.trim(), err: err.trim() }));
    p.on('error', (e) => resolve({ ok: false, code: -1, out: '', err: e.message }));
  });
}

// Atraso (segundos) do shutdown.exe: inteiro entre 0 e 600. Qualquer outra coisa
// vira o padrão, para não passar lixo vindo do renderer ao utilitário do Windows.
function safeDelay(v, padrao) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 600 ? String(n) : String(padrao);
}

function restart(host, { message = 'Reinicialização remota pelo CentralTI', delay = 10 } = {}) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
  return run('shutdown', [
    '/r',
    '/m',
    `\\\\${host.trim()}`,
    '/t',
    safeDelay(delay, 10),
    '/c',
    String(message).slice(0, 120)
  ]);
}

function shutdown(host, { message = 'Desligamento remoto pelo CentralTI', delay = 10 } = {}) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
  return run('shutdown', [
    '/s',
    '/m',
    `\\\\${host.trim()}`,
    '/t',
    safeDelay(delay, 10),
    '/c',
    String(message).slice(0, 120)
  ]);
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

module.exports = { restart, shutdown, abort, message, validHost, sanitizeMessage };
