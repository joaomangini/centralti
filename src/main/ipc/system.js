'use strict';

const wol = require('../wol');
const appState = require('../appState');
const { validHost } = require('../validHost');

/**
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   shell: import('electron').Shell,
 *   actions: typeof import('../actions')
 * }} ctx
 */
function register({ ipcMain, shell, actions }) {
  // Wake-on-LAN: o oposto das outras ações remotas — funciona com a máquina
  // DESLIGADA. Só precisa do MAC, que fica guardado no cadastro (o monitor
  // aprende-o por WMI enquanto a máquina está ligada).
  ipcMain.handle('wol:wake', async (_e, mac) => wol.wake(mac));
  // Abre a página da impressora (ou qualquer URL http) no Microsoft Edge.
  ipcMain.handle('open:edge', async (_e, rawUrl) => {
    // O IP/host vem de um campo livre do cadastro: parseia e valida o host em vez
    // de repassar a string crua ao protocolo microsoft-edge:/ShellExecute.
    let u;
    try {
      u = new URL(String(rawUrl || '').trim());
    } catch (_err) {
      return { ok: false, error: 'URL inválida' };
    }
    if (!/^https?:$/.test(u.protocol) || !validHost(u.hostname)) {
      return { ok: false, error: 'URL inválida' };
    }
    const url = u.href; // forma normalizada: sem espaços nem aspas soltas
    try {
      await shell.openExternal('microsoft-edge:' + url);
      return { ok: true };
    } catch (_e) {
      try {
        await shell.openExternal(url);
        return { ok: true, fallback: true };
      } catch (e2) {
        // navegador padrão
        return { ok: false, error: e2.message };
      }
    }
  });

  // Uma ação (restart|shutdown|abort|message|lock|logoff) numa máquina.
  ipcMain.handle('action:run', (_e, type, host, opts) =>
    actions.runOne(type, host, opts && typeof opts === 'object' ? opts : {})
  );

  // A mesma ação em várias máquinas. Elas vêm pelo ID do cadastro: o host é
  // lido do banco, não confiado a quem chama (vale também para o acesso web).
  ipcMain.handle('action:batch', async (_e, type, ids, opts) => {
    const set = new Set(Array.isArray(ids) ? ids : []);
    const alvo = (appState.store.getAll().devices || []).filter(
      (d) => d.tipo === 'maquina' && d.host && set.has(d.id)
    );
    const r = await actions.runBatch(
      type,
      alvo.map((d) => d.host),
      opts && typeof opts === 'object' ? opts : {}
    );
    const nomeDe = {};
    alvo.forEach((d) => {
      nomeDe[d.host] = d.nome;
    });
    r.details.forEach((x) => {
      x.nome = nomeDe[x.host] || x.host;
    });
    return r;
  });
}

module.exports = { register };
