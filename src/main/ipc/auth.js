'use strict';

const appState = require('../appState');
const operators = require('../operators');

/**
 * IPC de operadores e login por PIN.
 *
 * Os hashes NUNCA saem do processo principal: a listagem devolve só id e nome.
 * Assim, nem um bug no renderer nem uma captura de tela expõem material que
 * permita atacar os PINs offline.
 *
 * @param {{ ipcMain: import('electron').IpcMain }} ctx
 */
function register({ ipcMain }) {
  const listaCrua = () => appState.store.getSettings().operadores || [];

  ipcMain.handle('auth:status', () => appState.auth.status());
  ipcMain.handle('auth:login', (_e, pin) => appState.auth.login(pin));
  ipcMain.handle('auth:logout', () => appState.auth.logout());

  // Só id e nome — sem salt, sem hash.
  ipcMain.handle('auth:operators', () => listaCrua().map((o) => ({ id: o.id, nome: o.nome })));

  ipcMain.handle('auth:addOperator', async (_e, nome, pin) => {
    try {
      const novo = operators.criarOperador(nome, pin);
      const lista = listaCrua();
      if (lista.some((o) => o.nome.toLowerCase() === novo.nome.toLowerCase())) {
        return { ok: false, error: 'Já existe um operador com esse nome.' };
      }
      await appState.store.setSettings({ operadores: [...lista, novo] });
      return { ok: true, operador: { id: novo.id, nome: novo.nome } };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('auth:removeOperator', async (_e, id) => {
    const lista = listaCrua();
    const restantes = lista.filter((o) => o.id !== id);
    if (restantes.length === lista.length) return { ok: false, error: 'Operador não encontrado.' };
    await appState.store.setSettings({ operadores: restantes });

    // Encerra a sessão se quem foi removido é justamente quem está logado —
    // senão as ações seguintes continuariam a ser gravadas no nome de alguém
    // que já não existe. E, se era o último, volta ao modo sem login em vez de
    // deixar a app trancada.
    const st = appState.auth.status();
    if (!restantes.length || (st.operador && st.operador.id === id)) appState.auth.logout();

    return { ok: true, restantes: restantes.length, deslogou: !appState.auth.autorAtual() };
  });
}

module.exports = { register };
