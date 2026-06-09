'use strict';

/**
 * Leitura de impressoras de rede via SNMP (Printer-MIB, RFC 3805).
 *   - contador de páginas: prtMarkerLifeCount
 *   - suprimentos (toner): prtMarkerSupplies* (descrição, nível, capacidade)
 *
 * Usa SNMP v1 (mais compatível) e comunidade somente-leitura (padrão "public").
 * Tolerante a falha: impressora sem SNMP / fora do ar resolve com { ok:false }.
 */

const snmp = require('net-snmp');

const OID_COUNTER = '1.3.6.1.2.1.43.10.2.1.4.1.1'; // total de páginas impressas
const OID_SERIAL = '1.3.6.1.2.1.43.5.1.1.17.1'; // número de série da impressora
const OID_SUPPLIES = '1.3.6.1.2.1.43.11.1.1'; // tabela de suprimentos

function readPrinter(ip, community = 'public') {
  return new Promise((resolve) => {
    const result = {
      ok: false,
      counter: null,
      serial: null,
      toners: [],
      error: null,
      at: new Date().toISOString()
    };
    let session;
    try {
      session = snmp.createSession(ip, community || 'public', {
        timeout: 1500,
        retries: 0,
        version: snmp.Version1
      });
    } catch (e) {
      result.error = e.message;
      return resolve(result);
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        session.close();
      } catch (_) {}
      resolve(result);
    };
    const guard = setTimeout(() => {
      result.error = result.error || 'timeout';
      finish();
    }, 4000);

    session.on('error', (e) => {
      result.error = e.message;
      clearTimeout(guard);
      finish();
    });

    // 1) contador de páginas + número de série
    session.get([OID_COUNTER, OID_SERIAL], (err, vbs) => {
      if (!err && vbs) {
        if (vbs[0] && !snmp.isVarbindError(vbs[0])) {
          const n = Number(vbs[0].value);
          if (!Number.isNaN(n)) result.counter = n;
        }
        if (vbs[1] && !snmp.isVarbindError(vbs[1])) {
          const s = vbs[1].value != null ? String(vbs[1].value).trim() : '';
          if (s) result.serial = s;
        }
      }

      // 2) suprimentos (toner) — varre a subárvore
      const desc = {},
        level = {},
        max = {};
      session.subtree(
        OID_SUPPLIES,
        20,
        (rows) => {
          rows.forEach((vb) => {
            if (snmp.isVarbindError(vb)) return;
            const m = String(vb.oid).match(/43\.11\.1\.1\.(\d+)\.1\.(\d+)$/);
            if (!m) return;
            const col = m[1],
              idx = m[2];
            if (col === '6') desc[idx] = String(vb.value);
            else if (col === '8') max[idx] = Number(vb.value);
            else if (col === '9') level[idx] = Number(vb.value);
          });
        },
        (err2) => {
          Object.keys(level).forEach((idx) => {
            const lv = level[idx],
              mx = max[idx];
            let pct = null; // desconhecido
            if (lv >= 0 && mx > 0) pct = Math.round((lv / mx) * 100);
            else if (lv === -3) pct = -3; // "há suprimento, sem nível exato"
            result.toners.push({ desc: desc[idx] || 'Suprimento ' + idx, pct });
          });
          result.ok = result.counter !== null || result.toners.length > 0;
          if (!result.ok && !result.error)
            result.error = (err2 && err2.message) || 'sem resposta SNMP';
          clearTimeout(guard);
          finish();
        }
      );
    });
  });
}

module.exports = { readPrinter };
