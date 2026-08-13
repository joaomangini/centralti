'use strict';

/**
 * Estado do processo principal partilhado entre os módulos de main/ e ipc/.
 *
 * Antes, tudo isso era `let` no topo de main.js — funcionalmente igual, só
 * que só main.js conseguia ler/escrever. Centralizar aqui permite que
 * qualquer módulo (windows.js, ipc/*.js, snmpScheduler.js...) acesse a janela
 * atual, o store, etc. sem precisar receber tudo por parâmetro nem criar
 * dependência circular entre eles.
 *
 * São referências (não cópias) — quem muda `state.mainWindow = x` afeta todo
 * mundo que já deu `require('./appState')`.
 */
module.exports = {
  mainWindow: null,
  licenseWindow: null,
  store: null,
  monitor: null,
  bridge: null,
  waBot: null,
  licenseTimer: null,
  /** @type {ReturnType<typeof import('./operators').createAuth> | null} */
  auth: null
};
