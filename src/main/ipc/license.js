'use strict';

/**
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   app: import('electron').App,
 *   license: typeof import('../license')
 * }} ctx
 */
function register({ ipcMain, app, license }) {
  ipcMain.handle('license:get', () => license.evaluate(app.getPath('userData')));
  ipcMain.handle('license:machineId', () => license.getMachineId());

  ipcMain.handle('license:activate', async (_e, key) => {
    const res = license.verifyTokenOffline(key);
    if (!res.valid) return { ok: false, error: res.reason };
    const rev = await license.checkRevocation(license.getMachineId());
    if (rev.revoked)
      return { ok: false, error: rev.message || 'Licença bloqueada pelo fornecedor.' };
    try {
      license.saveLicense(app.getPath('userData'), key);
    } catch (e) {
      return { ok: false, error: 'Não foi possível salvar a licença: ' + e.message };
    }
    return { ok: true, payload: res.payload };
  });

  ipcMain.handle('license:restart', () => {
    app.relaunch();
    app.exit(0);
  });
}

module.exports = { register };
