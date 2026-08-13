'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const vncCrypto = require('../src/main/vncCrypto');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-vnccrypto-test-'));
}

test('encField/decField: roundtrip preserva o valor original', () => {
  const dir = tmpDir();
  const plain = 'S3nhaSuperSecreta!';
  const enc = vncCrypto.encField(dir, plain);
  assert.notEqual(enc, plain);
  assert.equal(vncCrypto.isEncrypted(enc), true);
  assert.equal(vncCrypto.decField(dir, enc, null), plain);
});

test('encField: string vazia não é cifrada (fica vazia)', () => {
  const dir = tmpDir();
  assert.equal(vncCrypto.encField(dir, ''), '');
  assert.equal(vncCrypto.encField(dir, null), '');
});

test('decField: texto puro legado (sem prefixo) passa direto', () => {
  const dir = tmpDir();
  assert.equal(vncCrypto.decField(dir, 'teste', null), 'teste');
});

test('decField: payload cifrado corrompido não lança, devolve vazio', () => {
  const dir = tmpDir();
  const bogus = 'encv2:' + Buffer.from('lixo-nao-e-um-payload-valido').toString('base64');
  assert.equal(vncCrypto.decField(dir, bogus, null), '');
});

test('isEncrypted: só reconhece valores no formato novo', () => {
  assert.equal(vncCrypto.isEncrypted('encv2:abc'), true);
  assert.equal(vncCrypto.isEncrypted('teste'), false);
  assert.equal(vncCrypto.isEncrypted('enc:v1:abc'), false);
  assert.equal(vncCrypto.isEncrypted(''), false);
});

test('chave mestra é reaproveitada entre chamadas com o mesmo diretório (simula reinício do app)', () => {
  const dir = tmpDir();
  const encA = vncCrypto.encField(dir, 'senha-a');
  // decifra logo em seguida — mesmo se o cache em memória tiver sido limpo
  // (novo processo), a master.key em disco precisa decifrar do mesmo jeito.
  delete require.cache[require.resolve('../src/main/vncCrypto')];
  const vncCrypto2 = require('../src/main/vncCrypto');
  assert.equal(vncCrypto2.decField(dir, encA, null), 'senha-a');
});

test('duas máquinas diferentes (diretórios diferentes) não compartilham chave', () => {
  const dirA = tmpDir();
  const dirB = tmpDir();
  const enc = vncCrypto.encField(dirA, 'segredo');
  // decifrar com a master.key de outro diretório deve falhar (retorna vazio, não lança)
  assert.equal(vncCrypto.decField(dirB, enc, null), '');
});
