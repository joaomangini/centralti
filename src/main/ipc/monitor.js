'use strict';

const appState = require('../appState');

/** @param {{ ipcMain: import('electron').IpcMain }} ctx */
function register({ ipcMain }) {
  ipcMain.handle('monitor:getSnapshot', () => (appState.monitor ? appState.monitor.getAll() : {}));

  // A conexão VNC funcionou: a máquina está ligada, sem esperar o próximo ciclo.
  ipcMain.handle('monitor:touch', (_e, id) => {
    if (appState.monitor && typeof id === 'string') appState.monitor.markOnline(id);
    return true;
  });

  ipcMain.handle('monitor:refresh', async () => {
    if (appState.monitor) await appState.monitor.refresh();
    return appState.monitor ? appState.monitor.getAll() : {};
  });
}

module.exports = { register };
