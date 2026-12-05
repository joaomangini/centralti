'use strict';

const appState = require('../appState');
const { VncBridge, probeVnc } = require('../vncbridge');
const { validHost, validPort } = require('../validHost');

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

  // Sonda passiva (NÃO tenta senha): conecta, lê o que o servidor VNC diz e
  // fecha. Serve para explicar por que uma conexão falhou (porta fechada,
  // servidor recusou, não é VNC...).
  ipcMain.handle('vnc:probe', async (_e, host, port) => {
    if (!validHost(host)) return { ok: false, stage: 'tcp', error: 'host inválido' };
    const p = Number(port) || Number(appState.store.getSettings().vncPort) || 5900;
    if (!validPort(p)) return { ok: false, stage: 'tcp', error: 'porta inválida' };
    return probeVnc(String(host).trim(), p);
  });
}

module.exports = { register };
