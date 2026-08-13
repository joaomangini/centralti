'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const logger = require('../src/main/logger');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-logger-test-'));
}
const ler = (dir) => fs.readFileSync(path.join(dir, 'centralti.log'), 'utf8');

test('grava no ficheiro com nível e timestamp', () => {
  const dir = tmpDir();
  logger.init(dir);
  logger.info('[teste] ola');
  const txt = ler(dir);
  assert.match(txt, /INFO/);
  assert.match(txt, /\[teste\] ola/);
  assert.match(txt, /^\[\d{4}-\d{2}-\d{2}T/);
});

test('respeita o nível mínimo (debug some em info)', () => {
  const dir = tmpDir();
  logger.init(dir, { level: 'info' });
  logger.debug('[teste] nao deve aparecer');
  logger.error('[teste] deve aparecer');
  const txt = ler(dir);
  assert.doesNotMatch(txt, /nao deve aparecer/);
  assert.match(txt, /deve aparecer/);
});

test('nível debug deixa passar tudo', () => {
  const dir = tmpDir();
  logger.init(dir, { level: 'debug' });
  logger.debug('[teste] detalhe');
  assert.match(ler(dir), /DEBUG.*detalhe/);
});

test('serializa Error com stack em vez de "[object Object]"', () => {
  const dir = tmpDir();
  logger.init(dir);
  logger.error('[teste] falhou:', new Error('coisa ruim'));
  const txt = ler(dir);
  assert.match(txt, /coisa ruim/);
  assert.doesNotMatch(txt, /\[object Object\]/);
});

test('roda o ficheiro ao passar de 1 MB e mantém 1 geração', () => {
  const dir = tmpDir();
  logger.init(dir);
  const grande = 'x'.repeat(200 * 1024);
  for (let i = 0; i < 7; i++) logger.info(grande); // ~1,4 MB
  assert.ok(fs.existsSync(path.join(dir, 'centralti.log.old')), 'deveria ter criado o .old');
  assert.ok(
    fs.statSync(path.join(dir, 'centralti.log')).size < 1024 * 1024,
    'o ficheiro corrente deveria ter recomeçado'
  );
});

test('nunca lança, mesmo sem init (antes do app estar pronto)', () => {
  delete require.cache[require.resolve('../src/main/logger')];
  const virgem = require('../src/main/logger');
  assert.doesNotThrow(() => virgem.info('[teste] sem init ainda'));
});
