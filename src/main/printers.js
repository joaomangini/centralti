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
// Brother (MIB própria): blob de registros [tag, 1, tam, valor]. A tag 0x81 é o
// nível do toner em % — a MIB padrão da Brother só devolve -3 ("sem nível").
const OID_BROTHER_STATUS = '1.3.6.1.4.1.2435.2.3.9.4.2.1.5.5.8.0';

/** Lê o nível (%) do toner no blob da Brother; null se não houver. */
function brotherTonerPct(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  let i = 0;
  while (i + 3 <= buf.length && buf[i] !== 0xff) {
    const n = buf[i + 2];
    if (i + 3 + n > buf.length || n < 1 || n > 4) return null;
    if (buf[i] === 0x81) {
      const v = buf.readUIntBE(i + 3, n);
      return v >= 0 && v <= 100 ? v : null;
    }
    i += 3 + n;
  }
  return null;
}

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
        timeout: 2500,
        retries: 1,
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
    }, 15000);

    session.on('error', (e) => {
      result.error = e.message;
      clearTimeout(guard);
      finish();
    });

    // SNMP v1: se UM oid não existe, a resposta inteira vira erro (noSuchName).
    // Por isso cada valor é pedido separadamente.
    const getOne = (oid, cb) => {
      try {
        session.get([oid], (err, vbs) => {
          if (err || !vbs || !vbs[0] || snmp.isVarbindError(vbs[0])) return cb(null);
          cb(vbs[0].value);
        });
      } catch (_) {
        cb(null);
      }
    };

    // Varre só uma coluna da tabela de suprimentos (bem menos pedidos).
    const walkCol = (col, out, cb) => {
      try {
        session.subtree(
          OID_SUPPLIES + '.' + col,
          10,
          (rows) => {
            rows.forEach((vb) => {
              if (snmp.isVarbindError(vb)) return;
              const m = String(vb.oid).match(/\.(\d+)$/);
              if (m) out[m[1]] = vb.value;
            });
          },
          () => cb()
        );
      } catch (_) {
        cb();
      }
    };

    getOne(OID_COUNTER, (c) => {
      const n = c != null ? Number(c) : NaN;
      if (!Number.isNaN(n)) result.counter = n;
      getOne(OID_SERIAL, (sv) => {
        const sr = sv != null ? String(sv).trim() : '';
        if (sr) result.serial = sr;

        const desc = {},
          max = {},
          level = {};
        walkCol(6, desc, () =>
          walkCol(8, max, () =>
            walkCol(9, level, () => {
              Object.keys(level).forEach((idx) => {
                const lv = Number(level[idx]),
                  mx = Number(max[idx]);
                let pct = null; // desconhecido
                if (lv >= 0 && mx > 0) pct = Math.round((lv / mx) * 100);
                else if (lv === -3) pct = -3; // "há suprimento, sem nível exato"
                result.toners.push({
                  desc: desc[idx] != null ? String(desc[idx]) : 'Suprimento ' + idx,
                  pct
                });
              });
              const semNivel = result.toners.find(
                (t) => /toner/i.test(t.desc) && !/usado|used|waste/i.test(t.desc) && !(t.pct >= 0)
              );
              const fim = () => {
                result.ok = result.counter !== null || result.toners.length > 0;
                if (!result.ok && !result.error) result.error = 'sem resposta SNMP';
                clearTimeout(guard);
                finish();
              };
              if (!semNivel) return fim();
              // toner sem nível na MIB padrão: tenta a MIB da Brother
              getOne(OID_BROTHER_STATUS, (b) => {
                const pct = brotherTonerPct(b);
                if (pct !== null) semNivel.pct = pct;
                fim();
              });
            })
          )
        );
      });
    });
  });
}

module.exports = { readPrinter };
