'use strict';

const fs = require('fs');
const appState = require('../appState');

/**
 * IPC de dados: banco (devices/toners/history/counters), configurações,
 * export/import de backup, e informações da app.
 *
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   app: import('electron').App,
 *   dialog: import('electron').Dialog,
 *   dbForRenderer: () => object,
 *   vncPasswords: ReturnType<typeof import('../vncPasswords').createVncPasswords>,
 *   normalizeImport: (raw: unknown) => object
 * }} ctx
 */
function register({ ipcMain, app, dialog, dbForRenderer, vncPasswords, normalizeImport }) {
  ipcMain.handle('db:getAll', () => dbForRenderer());

  ipcMain.handle('db:setCollection', (_e, name, items) => {
    const allowed = ['devices', 'toners', 'history', 'counters'];
    if (!allowed.includes(name)) throw new Error('coleção inválida: ' + name);
    if (!Array.isArray(items)) throw new Error('items deve ser um array');

    if (name === 'devices') {
      return appState.store.setCollection(name, vncPasswords.encDevices(items));
    }
    if (name === 'history') {
      // Carimba QUEM fez, aqui no processo principal: o renderer não tem como
      // saber o operador autenticado (e não deveria — é ele que seria adulterado
      // se alguém quisesse atribuir uma ação a outra pessoa). Entradas antigas
      // que já vêm com autor ficam como estão.
      const autor = appState.auth ? appState.auth.autorAtual() : null;
      const carimbadas = autor ? items.map((h) => (h && !h.autor ? { ...h, autor } : h)) : items;
      return appState.store.setCollection(name, carimbadas);
    }
    return appState.store.setCollection(name, items);
  });

  ipcMain.handle('settings:get', () => appState.store.getSettings());
  ipcMain.handle('settings:set', (_e, patch) => appState.store.setSettings(patch));

  ipcMain.handle('db:export', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
      title: 'Exportar dados do CentralTI',
      defaultPath: `centralti-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false };
    fs.writeFileSync(filePath, JSON.stringify(appState.store.getAll(), null, 2), 'utf8');
    return { ok: true, path: filePath };
  });

  ipcMain.handle('db:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(appState.mainWindow, {
      title: 'Importar dados do CentralTI',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePaths || !filePaths[0]) return { ok: false };
    let norm;
    try {
      norm = normalizeImport(JSON.parse(fs.readFileSync(filePaths[0], 'utf8')));
    } catch (e) {
      return { ok: false, err: 'arquivo inválido: ' + e.message };
    }
    norm.devices = vncPasswords.encDevices(norm.devices); // cifra senhas VNC ao importar
    // a importação SUBSTITUI o banco — guarda o atual antes (recuperável em backups/)
    appState.store.backup('pre-import', 5);
    await appState.store.importDb(norm);
    return { ok: true, db: dbForRenderer(), count: norm.devices.length };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    name: 'CentralTI',
    userData: app.getPath('userData'),
    platform: process.platform
  }));
}

module.exports = { register };
