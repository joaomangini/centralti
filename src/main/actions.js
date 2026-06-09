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

function validHost(h) {
  return typeof h === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.\-_]{0,253}$/.test(h.trim());
}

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

function restart(host, { message = 'Reinicialização remota pelo CentralTI', delay = 10 } = {}) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
  return run('shutdown', [
    '/r',
    '/m',
    `\\\\${host.trim()}`,
    '/t',
    String(delay),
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
    String(delay),
    '/c',
    String(message).slice(0, 120)
  ]);
}

function abort(host) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
  return run('shutdown', ['/a', '/m', `\\\\${host.trim()}`]);
}

function message(host, text) {
  if (!validHost(host)) return Promise.reject(new Error('host inválido'));
  return run('msg', ['*', `/server:${host.trim()}`, String(text || '').slice(0, 255)]);
}

module.exports = { restart, shutdown, abort, message, validHost };
