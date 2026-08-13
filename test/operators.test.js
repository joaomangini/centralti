'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ops = require('../src/main/operators');

test('hashPin nunca guarda o PIN em texto e usa sal diferente a cada vez', () => {
  const a = ops.hashPin('1234');
  const b = ops.hashPin('1234');
  assert.notEqual(a.salt, b.salt, 'cada operador deve ter o seu sal');
  assert.notEqual(a.hash, b.hash, 'o mesmo PIN não pode gerar o mesmo hash');
  assert.doesNotMatch(a.hash, /1234/);
});

test('verifyPin aceita o PIN certo e recusa o errado', () => {
  const { salt, hash } = ops.hashPin('4729');
  assert.equal(ops.verifyPin('4729', salt, hash), true);
  assert.equal(ops.verifyPin('4728', salt, hash), false);
  assert.equal(ops.verifyPin('', salt, hash), false);
  assert.equal(ops.verifyPin('4729', salt, null), false);
  assert.equal(ops.verifyPin('4729', 'sal-errado', hash), false);
});

test('validarPin barra PIN curto, com letras ou todo igual', () => {
  assert.match(ops.validarPin('123'), /4 a 8/);
  assert.match(ops.validarPin('12a4'), /4 a 8/);
  assert.match(ops.validarPin('1111'), /iguais/);
  assert.equal(ops.validarPin('4729'), null);
  assert.equal(ops.validarPin('12345678'), null);
});

test('criarOperador exige nome e PIN válidos', () => {
  assert.throws(() => ops.criarOperador('', '4729'), /nome/i);
  assert.throws(() => ops.criarOperador('Ana', '11'), /4 a 8/);
  const op = ops.criarOperador('  Ana Paula  ', '4729');
  assert.equal(op.nome, 'Ana Paula');
  assert.ok(op.id && op.salt && op.hash);
  assert.equal(op.pin, undefined, 'não pode sobrar o PIN no objeto guardado');
});

/* ----------------------------- sessão ----------------------------- */

test('sem operadores cadastrados a app NÃO exige login (compatível com instalações atuais)', () => {
  const auth = ops.createAuth(() => []);
  const st = auth.status();
  assert.equal(st.exigeLogin, false);
  assert.equal(st.autenticado, true, 'deve funcionar como hoje, sem trancar ninguém');
});

test('com operadores, exige login e autentica com o PIN certo', () => {
  const ana = ops.criarOperador('Ana', '4729');
  const auth = ops.createAuth(() => [ana]);

  assert.equal(auth.status().exigeLogin, true);
  assert.equal(auth.status().autenticado, false);
  assert.equal(auth.autorAtual(), null);

  assert.equal(auth.login('0000').ok, false);
  const r = auth.login('4729');
  assert.equal(r.ok, true);
  assert.equal(r.operador.nome, 'Ana');
  assert.equal(auth.status().autenticado, true);
  assert.equal(auth.autorAtual(), 'Ana');

  auth.logout();
  assert.equal(auth.autorAtual(), null);
});

test('identifica o operador certo quando há vários', () => {
  const ana = ops.criarOperador('Ana', '4729');
  const bruno = ops.criarOperador('Bruno', '8351');
  const auth = ops.createAuth(() => [ana, bruno]);
  assert.equal(auth.login('8351').operador.nome, 'Bruno');
});

test('bloqueia após tentativas erradas seguidas', () => {
  const ana = ops.criarOperador('Ana', '4729');
  const auth = ops.createAuth(() => [ana]);

  for (let i = 0; i < ops.MAX_TENTATIVAS - 1; i++) {
    assert.match(auth.login('0000').error, /não confere/i);
  }
  assert.match(auth.login('0000').error, /Aguarde/i, 'a última deve bloquear');

  // mesmo com o PIN CERTO fica bloqueado durante o castigo
  const r = auth.login('4729');
  assert.equal(r.ok, false);
  assert.match(r.error, /Aguarde/i);
  assert.ok(auth.status().bloqueadoPorMs > 0);
});
