'use strict';

const appState = require('../appState');
const adImport = require('../adImport');

/**
 * IPC da importação por Active Directory.
 *
 * Só CONSULTA e devolve o cruzamento com o inventário. Quem grava é o renderer,
 * pelo caminho normal (db:setCollection) — assim a importação passa exatamente
 * pelas mesmas validações e cifragem de qualquer outro cadastro, em vez de ter
 * um atalho próprio.
 *
 * @param {{ ipcMain: import('electron').IpcMain }} ctx
 */
function register({ ipcMain }) {
  ipcMain.handle('ad:list', async () => {
    const r = await adImport.listarComputadores();
    if (!r.ok) return r;
    const devices = appState.store.getAll().devices || [];
    const { novas, jaExistem } = adImport.diffComInventario(r.computers, devices);
    return { ok: true, total: r.computers.length, novas, jaExistem: jaExistem.length };
  });
}

module.exports = { register };
