'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { validHost, validPort } = require('../src/main/validHost');
const actions = require('../src/main/actions');

test('validHost: aceita hostnames e IPs comuns', () => {
  assert.equal(validHost('PC-RECEPCAO-01'), true);
  assert.equal(validHost('10.0.0.5'), true);
  assert.equal(validHost('pc01.hospital.local'), true);
  assert.equal(validHost('a'), true);
});

test('validHost: rejeita vazio e tipos inválidos', () => {
  assert.equal(validHost(''), false);
  assert.equal(validHost('   '), false);
  assert.equal(validHost(null), false);
  assert.equal(validHost(123), false);
});

test('validHost: rejeita injeção de comando e de argumento', () => {
  for (const h of [
    'host; calc',
    'host && calc',
    'host | calc',
    'host`calc`',
    'host$(calc)',
    '--server',
    '/f',
    'host"',
    "host'",
    'host\\',
    'ho\nst',
    'ho\tst'
  ]) {
    assert.equal(validHost(h), false, `deveria rejeitar: ${JSON.stringify(h)}`);
  }
});

test('actions.validHost é o mesmo do módulo compartilhado (sem cópia divergente)', () => {
  assert.equal(actions.validHost, validHost);
});

test('validPort: aceita 1–65535, em número ou string', () => {
  assert.equal(validPort(5900), true);
  assert.equal(validPort('5900'), true);
  assert.equal(validPort(1), true);
  assert.equal(validPort(65535), true);
});

test('validPort: rejeita fora de faixa, fracionário e lixo', () => {
  assert.equal(validPort(0), false);
  assert.equal(validPort(-1), false);
  assert.equal(validPort(65536), false);
  assert.equal(validPort(5900.5), false);
  assert.equal(validPort('abc'), false);
  assert.equal(validPort(null), false);
  assert.equal(validPort(undefined), false);
});
