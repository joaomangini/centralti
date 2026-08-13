'use strict';

const wol = require('../wol');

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
  ipcMain.handle('open:edge', async (_e, url) => {
    if (!/^https?:\/\//i.test(url || '')) return { ok: false, error: 'URL inválida' };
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

  ipcMain.handle('action:run', async (_e, type, host, opts) => {
    try {
      switch (type) {
        case 'restart':
          return await actions.restart(host, opts);
        case 'shutdown':
          return await actions.shutdown(host, opts);
        case 'abort':
          return await actions.abort(host);
        case 'message':
          return await actions.message(host, opts && opts.text);
        default:
          return { ok: false, err: 'ação desconhecida' };
      }
    } catch (e) {
      return { ok: false, err: e.message };
    }
  });
}

module.exports = { register };
