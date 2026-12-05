'use strict';

/**
 * Registro de handlers de IPC.
 *
 * Os módulos de `ipc/*` registram seus canais com `ipcMain.handle(canal, fn)`.
 * Aqui entregamos a eles um `ipcMain` "embrulhado": ele continua registrando no
 * Electron, mas também guarda a função de cada canal. O servidor web (acesso
 * pelo navegador) usa esse mesmo registro para executar o mesmo código — assim
 * app e web nunca divergem — passando por `webGuards.js`, que decide QUAIS
 * canais a web pode chamar e com qual perfil.
 *
 * @param {import('electron').IpcMain} ipcMain
 */
function createRegistry(ipcMain) {
  /** @type {Record<string, { fn: (e: any, ...args: any[]) => any }>} */
  const handlers = {};

  const ipc = new Proxy(ipcMain, {
    get(target, prop) {
      if (prop === 'handle') {
        return (channel, fn) => {
          handlers[channel] = { fn };
          target.handle(channel, fn);
        };
      }
      const v = target[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    }
  });

  return { ipc, handlers };
}

module.exports = { createRegistry };
