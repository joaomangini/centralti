'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const actions = require('../src/main/actions');

// A validação de host em si é testada em validHost.test.js (módulo partilhado).
// Aqui interessa o contrato das ações: host inválido é barrado ANTES de chegar
// a spawnar shutdown.exe/msg.exe.
test('restart/shutdown/abort/message: rejeitam host inválido antes de spawnar processo', async () => {
  await assert.rejects(() => actions.restart('host inválido; calc'), /host inválido/);
  await assert.rejects(() => actions.shutdown('--server'), /host inválido/);
  await assert.rejects(() => actions.abort('host`calc`'), /host inválido/);
  await assert.rejects(() => actions.message('host|calc', 'oi'), /host inválido/);
});

test('validHost: espaço/newline só na borda é inofensivo (trim antes de validar)', () => {
  assert.equal(actions.validHost('host\n'), true);
  assert.equal(actions.validHost('  host  '), true);
});

// O msg.exe trata argumento iniciado por "/" como OPÇÃO, não como texto.
test('sanitizeMessage: remove barras iniciais que virariam opção do msg.exe', () => {
  assert.equal(actions.sanitizeMessage('/time:9999'), 'time:9999');
  assert.equal(actions.sanitizeMessage('  //v  '), 'v  ');
  assert.equal(actions.sanitizeMessage('\\\\server'), 'server');
});

test('sanitizeMessage: preserva texto normal e corta em 255 chars', () => {
  assert.equal(
    actions.sanitizeMessage('Reinicie o computador, por favor.'),
    'Reinicie o computador, por favor.'
  );
  assert.equal(actions.sanitizeMessage('a'.repeat(400)).length, 255);
});

test('message: texto que vira só barras é recusado em vez de virar opção', async () => {
  await assert.rejects(() => actions.message('10.0.0.5', '///'), /mensagem vazia/);
  await assert.rejects(() => actions.message('10.0.0.5', ''), /mensagem vazia/);
});
