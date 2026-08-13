'use strict';

/**
 * Registra todos os handlers de IPC. Cada módulo cuida de uma área; ver o
 * `ctx` de cada um para saber exatamente do que precisa.
 */
function registerAll(ctx) {
  require('./db').register(ctx);
  require('./monitor').register(ctx);
  require('./vnc').register(ctx);
  require('./reports').register(ctx);
  require('./printers').register(ctx);
  require('./whatsapp').register(ctx);
  require('./system').register(ctx);
  require('./license').register(ctx);
  require('./auth').register(ctx);
  require('./ad').register(ctx);
}

module.exports = { registerAll };
