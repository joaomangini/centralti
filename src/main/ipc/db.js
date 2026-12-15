'use strict';

const fs = require('fs');
const appState = require('../appState');
const { parseImportFile, mergeDb } = require('../importers');

/**
 * IPC de dados: banco (devices/toners/history/counters), configurações,
 * export/import de backup, e informações da app.
 *
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   app: import('electron').App,
 *   dialog: import('electron').Dialog,
 *   dbForRenderer: () => object,
 *   vncPasswords: ReturnType<typeof import('../vncPasswords').createVncPasswords>
 * }} ctx
 */
function register({ ipcMain, app, dialog, dbForRenderer, vncPasswords }) {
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

  // Os operadores (salt/hash dos PINs) nunca saem do processo principal — ver
  // ipc/auth.js. O renderer também não pode gravá-los por aqui.
  const semOperadores = (s) => {
    const resto = { ...(s || {}) };
    delete resto.operadores;
    return resto;
  };
  ipcMain.handle('settings:get', () => semOperadores(appState.store.getSettings()));
  ipcMain.handle('settings:set', async (_e, patch) => {
    const seguro = { ...(patch || {}) };
    delete seguro.operadores;
    return semOperadores(await appState.store.setSettings(seguro));
  });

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

  // mode: 'replace' (restaura um backup: SUBSTITUI tudo) ou 'merge' (acrescenta só o
  // que falta, sem apagar nada). CSV só faz sentido em 'merge' (não tem toners/histórico).
  ipcMain.handle('db:import', async (_e, mode) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(appState.mainWindow, {
      title: mode === 'merge' ? 'Mesclar máquinas no CentralTI' : 'Restaurar backup do CentralTI',
      properties: ['openFile'],
      filters: [{ name: 'JSON ou CSV', extensions: ['json', 'csv'] }]
    });
    if (canceled || !filePaths || !filePaths[0]) return { ok: false };
    let norm;
    try {
      norm = parseImportFile(fs.readFileSync(filePaths[0], 'utf8'), filePaths[0]);
    } catch (e) {
      return { ok: false, err: 'arquivo inválido: ' + e.message };
    }
    const merge = mode === 'merge' || /\.csv$/i.test(filePaths[0]);
    // guarda o estado atual antes (recuperável em backups/): um arquivo errado não apaga dados sem volta
    appState.store.backup(merge ? 'pre-mescla' : 'pre-import', 5);

    if (merge) {
      const cur = appState.store.getAll();
      const incoming = { ...norm, devices: vncPasswords.encDevices(norm.devices) }; // cifra senhas VNC
      const m = mergeDb(cur, incoming);
      await appState.store.importDb({
        ...cur,
        devices: m.devices,
        toners: m.toners,
        history: m.history
      });
      return { ok: true, merge: true, db: dbForRenderer(), added: m.added, skipped: m.skipped };
    }
    norm.devices = vncPasswords.encDevices(norm.devices); // cifra senhas VNC ao importar
    await appState.store.importDb(norm);
    return { ok: true, merge: false, db: dbForRenderer(), count: norm.devices.length };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    name: 'CentralTI',
    userData: app.getPath('userData'),
    platform: process.platform
  }));
}

module.exports = { register };
