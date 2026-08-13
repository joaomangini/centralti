'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Monitor } = require('../src/main/monitor');

/** Store mínimo em memória — o Monitor só usa getAll() e getSettings(). */
function fakeStore(devices, settings = {}) {
  return {
    getAll: () => ({ devices }),
    getSettings: () => ({ pingIntervalSec: 30, telemetryIntervalSec: 300, ...settings })
  };
}

test('_pruneState: descarta máquinas que saíram do inventário', () => {
  const m = new Monitor(fakeStore([]), null);
  m.state = {
    m1: { id: 'm1', online: true },
    m2: { id: 'm2', online: false },
    m3: { id: 'm3', online: true }
  };

  // m2 foi excluída do inventário
  m._pruneState([{ id: 'm1' }, { id: 'm3' }]);

  assert.deepEqual(Object.keys(m.state).sort(), ['m1', 'm3']);
});

test('_pruneState: preserva os dados das máquinas que continuam', () => {
  const m = new Monitor(fakeStore([]), null);
  m.state = { m1: { id: 'm1', online: true, cpu: 42 } };
  m._pruneState([{ id: 'm1' }]);
  assert.equal(m.state.m1.cpu, 42);
});

test('_pruneState: inventário vazio limpa o state inteiro', () => {
  const m = new Monitor(fakeStore([]), null);
  m.state = { m1: { id: 'm1' }, m2: { id: 'm2' } };
  m._pruneState([]);
  assert.deepEqual(m.state, {});
});

test('monitor limita quantos pings correm ao mesmo tempo', async () => {
  // 120 máquinas com host inválido: pingHost resolve rápido (spawn falha),
  // mas ainda passa pelo semáforo — o que interessa medir aqui é o pico.
  const devices = Array.from({ length: 120 }, (_, i) => ({
    id: 'm' + i,
    tipo: 'maquina',
    host: '10.0.0.' + (i % 255)
  }));
  const m = new Monitor(fakeStore(devices), null);

  let emVoo = 0;
  let pico = 0;
  const semOriginal = m._pingSem;
  // espião com a mesma interface do Semaphore, só para medir o pico
  m._pingSem = /** @type {any} */ ({
    acquire: async () => {
      await semOriginal.acquire();
      emVoo++;
      pico = Math.max(pico, emVoo);
    },
    release: () => {
      emVoo--;
      semOriginal.release();
    }
  });

  m._running = true;
  await m._tick();
  m.stop();

  assert.ok(pico > 1, 'deveria haver paralelismo (pico=' + pico + ')');
  assert.ok(pico <= 32, 'pico de pings simultâneos deveria respeitar o teto de 32, foi ' + pico);
});
