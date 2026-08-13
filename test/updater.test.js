'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const updater = require('../src/main/updater');

test('fica desligado quando a URL do feed não está configurada', () => {
  // Estado de fábrica: sem URL, startUpdater não pode tentar rede nenhuma —
  // senão cada máquina do hospital falharia de 6 em 6 horas e encheria o log.
  let pediuJanela = false;
  assert.doesNotThrow(() =>
    updater.startUpdater({
      dialog: /** @type {any} */ ({}),
      getMainWindow: () => {
        pediuJanela = true;
        return null;
      },
      isDev: false
    })
  );
  assert.equal(pediuJanela, false);
  updater.stopUpdater();
});

test('não liga em modo de desenvolvimento', () => {
  assert.doesNotThrow(() =>
    updater.startUpdater({
      dialog: /** @type {any} */ ({}),
      getMainWindow: () => null,
      isDev: true
    })
  );
  updater.stopUpdater();
});

test('stopUpdater é seguro de chamar sem ter iniciado', () => {
  assert.doesNotThrow(() => updater.stopUpdater());
  assert.doesNotThrow(() => updater.stopUpdater());
});

test('intervalo de verificação é razoável (nem agressivo, nem inútil)', () => {
  assert.ok(updater.INTERVALO_MS >= 60 * 60 * 1000, 'não deve verificar mais que 1x por hora');
  assert.ok(updater.INTERVALO_MS <= 24 * 60 * 60 * 1000, 'deve verificar ao menos 1x por dia');
});

test('a URL do updater e a do build apontam para o mesmo sítio', () => {
  const pkg = require('../package.json');
  const doBuild = pkg.build.publish[0].url;
  if (!updater.UPDATE_FEED_URL) {
    // ainda não configurado — só garante que o build tem um placeholder óbvio
    assert.match(doBuild, /EXEMPLO-TROCAR/, 'placeholder do build deve ser evidente');
    return;
  }
  assert.equal(
    updater.UPDATE_FEED_URL,
    doBuild,
    'updater.js e package.json > build.publish devem ter a MESMA url'
  );
});
