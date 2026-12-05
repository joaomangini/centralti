'use strict';

/**
 * IPC da gestão do acesso pelo navegador. Só existe no app desktop: a web não
 * consegue reconfigurar nem trancar o próprio acesso (ver webGuards.js).
 *
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   getWebService: () => ReturnType<typeof import('../webService').createWebService>
 * }} ctx
 */
function register({ ipcMain, getWebService }) {
  ipcMain.handle('web:getConfig', () => getWebService().configView());
  ipcMain.handle('web:setConfig', (_e, cfg) => getWebService().setConfig(cfg));
  ipcMain.handle('web:saveUser', (_e, user, password, role) =>
    getWebService().saveUser(user, password, role)
  );
  ipcMain.handle('web:deleteUser', (_e, user) => getWebService().deleteUser(user));
}

module.exports = { register };
