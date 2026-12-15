'use strict';

/**
 * Leitura SNMP automática das impressoras — varre em lotes de 5 (como a
 * leitura manual), grava o contador do dia e dispara alerta de toner baixo.
 * Reagenda-se sozinho; mudança no intervalo (Configurações) vale no próximo ciclo.
 *
 * @param {{
 *   getStore: () => import('./store').Store,
 *   printers: typeof import('./printers'),
 *   recordCounterSample: (store: unknown, device: unknown, counter: number) => void,
 *   checkTonerAlert: (store: unknown, device: unknown, reading: unknown) => void,
 *   log: typeof import('./logger'),
 *   onSweepDone?: () => void
 * }} deps
 */
function createSnmpScheduler({
  getStore,
  printers,
  recordCounterSample,
  checkTonerAlert,
  log,
  onSweepDone
}) {
  let timer = null;

  // Varre todas as impressoras com IP (lotes de 5, como na leitura manual).
  async function sweep() {
    const store = getStore();
    const s = store.getSettings();
    const devices = store.getAll().devices || [];
    const imps = devices.filter(
      (d) => d.tipo === 'impressora' && d.ip && /^[\d.]+$|[a-z]\./i.test(d.ip)
    );
    if (!imps.length) return;
    log.info('[snmp-auto] lendo', imps.length, 'impressora(s)');
    const BATCH = 5;
    for (let i = 0; i < imps.length; i += BATCH) {
      await Promise.all(
        imps.slice(i, i + BATCH).map(async (p) => {
          try {
            const r = await printers.readPrinter(p.ip, s.snmpCommunity || 'public');
            p.snmp = r;
            if (r && r.ok) {
              if (r.counter != null) recordCounterSample(store, p, r.counter);
              checkTonerAlert(store, p, r);
            }
          } catch (e) {
            log.warn('[snmp-auto] erro em', p.nome, '(', p.ip, '):', e.message);
            p.snmp = { ok: false, error: e.message };
          }
        })
      );
    }
    await store.setCollection('devices', devices);
    if (onSweepDone) onSweepDone();
  }

  function schedule(delayMs) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      const min = Number(getStore().getSettings().snmpAutoMin) || 0;
      if (min > 0) {
        try {
          await sweep();
        } catch (e) {
          log.error('[snmp-auto] erro:', e.message);
        }
      }
      schedule(Math.max(5, min > 0 ? min : 5) * 60000);
    }, delayMs);
  }

  function stop() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return { start: schedule, stop, sweep };
}

module.exports = { createSnmpScheduler };
