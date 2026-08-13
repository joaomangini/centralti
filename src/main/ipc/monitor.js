'use strict';

const appState = require('../appState');

/** @param {{ ipcMain: import('electron').IpcMain }} ctx */
function register({ ipcMain }) {
  ipcMain.handle('monitor:getSnapshot', () => (appState.monitor ? appState.monitor.getAll() : {}));

  ipcMain.handle('monitor:refresh', async () => {
    if (appState.monitor) await appState.monitor.refresh();
    return appState.monitor ? appState.monitor.getAll() : {};
  });
}

module.exports = { register };
