'use strict';

const appState = require('../appState');

/**
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   printers: typeof import('../printers'),
 *   recordCounterSample: (store: unknown, device: unknown, counter: number) => void
 * }} ctx
 */
function register({ ipcMain, printers, recordCounterSample }) {
  ipcMain.handle('printer:read', async (_e, ip, deviceId) => {
    const r = await printers.readPrinter(
      ip,
      appState.store.getSettings().snmpCommunity || 'public'
    );
    // leitura manual também alimenta o histórico de contadores (relatório mensal)
    if (r && r.ok && r.counter != null && deviceId) {
      const dev = (appState.store.getAll().devices || []).find((d) => d.id === deviceId);
      if (dev) {
        recordCounterSample(appState.store, dev, r.counter);
        await appState.store.save();
      }
    }
    return r;
  });
}

module.exports = { register };
