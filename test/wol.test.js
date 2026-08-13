'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');

const wol = require('../src/main/wol');

test('normalizeMac aceita os formatos que aparecem na prática', () => {
  const esperado = 'AA:BB:CC:DD:EE:FF';
  assert.equal(wol.normalizeMac('AA:BB:CC:DD:EE:FF'), esperado);
  assert.equal(wol.normalizeMac('aa:bb:cc:dd:ee:ff'), esperado);
  assert.equal(wol.normalizeMac('AA-BB-CC-DD-EE-FF'), esperado); // formato do Windows
  assert.equal(wol.normalizeMac('aabb.ccdd.eeff'), esperado); // formato Cisco
  assert.equal(wol.normalizeMac('AABBCCDDEEFF'), esperado);
});

test('normalizeMac rejeita o que não é MAC', () => {
  for (const m of [
    '',
    null,
    undefined,
    'AA:BB:CC:DD:EE',
    'AA:BB:CC:DD:EE:FF:00',
    'ZZ:BB:CC:DD:EE:FF',
    '10.0.0.5'
  ]) {
    assert.equal(wol.normalizeMac(m), null, `deveria rejeitar ${JSON.stringify(m)}`);
  }
});

test('magic packet tem 102 bytes: 6x FF + 16x o MAC', () => {
  const p = wol.magicPacket('AA:BB:CC:DD:EE:FF');
  assert.equal(p.length, 102);
  assert.deepEqual([...p.subarray(0, 6)], [0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);

  const mac = [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff];
  for (let i = 0; i < 16; i++) {
    assert.deepEqual([...p.subarray(6 + i * 6, 12 + i * 6)], mac, `repetição ${i + 1} do MAC`);
  }
});

test('magic packet lança para MAC inválido', () => {
  assert.throws(() => wol.magicPacket('nao-e-mac'), /MAC inválido/);
});

test('wake devolve erro (sem lançar) para MAC inválido', async () => {
  const r = await wol.wake('nao-e-mac');
  assert.equal(r.ok, false);
  assert.match(r.error, /MAC inválido/);
});

test('wake entrega mesmo o pacote na rede (recebido por um socket UDP local)', async () => {
  // Escuta numa das portas de WoL, em loopback, e confirma os bytes recebidos.
  const receptor = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  /** @type {Promise<Buffer>} */
  const recebido = new Promise((resolve) => receptor.once('message', resolve));
  await new Promise((r) => receptor.bind(9, '127.0.0.1', () => r(undefined)));

  const res = await wol.wake('AA:BB:CC:DD:EE:FF', { broadcast: '127.0.0.1' });
  assert.equal(res.ok, true);
  assert.equal(res.mac, 'AA:BB:CC:DD:EE:FF');

  const buf = await Promise.race([recebido, new Promise((r) => setTimeout(() => r(null), 3000))]);
  assert.ok(buf, 'o pacote deveria ter chegado');
  assert.equal(buf.length, 102);
  assert.deepEqual([...buf.subarray(0, 6)], [0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);

  await new Promise((r) => receptor.close(() => r(undefined)));
});
