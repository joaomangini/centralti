'use strict';

const appState = require('../appState');
const { VncBridge } = require('../vncbridge');

/** @param {{ ipcMain: import('electron').IpcMain }} ctx */
function register({ ipcMain }) {
  // Cria uma sessão de ponte e devolve a URL ws://127.0.0.1 para o noVNC.
  ipcMain.handle('vnc:open', async (_e, host, port) => {
    if (!appState.bridge) appState.bridge = new VncBridge();
    const url = await appState.bridge.createSession(
      host,
      port || appState.store.getSettings().vncPort || 5900
    );
    return { ok: true, url };
  });
}

module.exports = { register };
