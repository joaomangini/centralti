'use strict';

const appState = require('../appState');

/** @param {{ ipcMain: import('electron').IpcMain, log: typeof import('../logger') }} ctx */
function register({ ipcMain, log }) {
  ipcMain.handle('whatsapp:status', () =>
    appState.waBot ? appState.waBot.getStatus() : { status: 'disconnected', qr: null }
  );

  ipcMain.handle('whatsapp:connect', async () => {
    log.debug('[IPC] whatsapp:connect recebido, waBot=', !!appState.waBot);
    if (appState.waBot) {
      try {
        await appState.waBot.connectQr();
        log.debug('[IPC] connectQr() concluído, status=', appState.waBot.status);
      } catch (e) {
        log.error('[IPC] connectQr() ERRO:', e.message);
      }
    }
    return appState.waBot ? appState.waBot.getStatus() : { status: 'disconnected', qr: null };
  });

  ipcMain.handle('whatsapp:connectWithCode', async (_e, phone) => {
    log.debug('[IPC] whatsapp:connectWithCode recebido, waBot=', !!appState.waBot);
    if (!appState.waBot) return { ok: false, error: 'bot indisponível' };
    try {
      return await appState.waBot.connectWithCode(phone);
    } catch (e) {
      log.error('[IPC] connectWithCode() ERRO:', e.message);
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('whatsapp:logout', async () =>
    appState.waBot ? appState.waBot.logout() : { ok: true }
  );

  ipcMain.handle('whatsapp:send', async (_e, to, text) => {
    if (!appState.waBot) return { ok: false, error: 'bot indisponível' };
    try {
      return await appState.waBot.sendText(to, text);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

module.exports = { register };
