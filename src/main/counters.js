'use strict';

/**
 * Histórico de contadores de páginas das impressoras — 1 amostra por
 * impressora por dia (a última do dia vale). É daqui que sai o relatório de
 * páginas por mês (reports.monthlyPages). Usado tanto na leitura manual
 * (IPC printer:read) quanto na varredura automática (snmpScheduler).
 */

const { mainUid } = require('./importers');

/** @param {import('./store').Store} store */
function recordCounterSample(store, device, counter) {
  const db = store.getAll();
  if (!Array.isArray(db.counters)) db.counters = [];
  const day = new Date().toISOString().slice(0, 10);
  const ex = db.counters.find((c) => c.deviceId === device.id && c.day === day);
  if (ex) {
    ex.counter = counter;
    ex.ts = new Date().toISOString();
    ex.nome = device.nome;
    ex.setor = device.setor || '';
  } else {
    db.counters.push({
      id: mainUid(),
      deviceId: device.id,
      nome: device.nome,
      setor: device.setor || '',
      day,
      ts: new Date().toISOString(),
      counter
    });
  }
  // retenção: ~25 meses cobre relatório de 12 + margem de comparação anual
  const cut = new Date();
  cut.setMonth(cut.getMonth() - 25);
  const cutDay = cut.toISOString().slice(0, 10);
  db.counters = db.counters.filter((c) => c.day >= cutDay);
}

module.exports = { recordCounterSample };
