'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { INVOKE, EVENT } = require('../src/main/ipc/channels');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

const fontesMain = fs
  .readdirSync(path.join(raiz, 'src/main/ipc'))
  .filter((f) => f.endsWith('.js') && f !== 'channels.js' && f !== 'index.js')
  .map((f) => ler('src/main/ipc/' + f))
  .join('\n');

const preload = ler('preload.js');
const mainJs = ler('main.js');

/** Extrai as strings de canal ('algo:coisa') que aparecem no texto. */
function canaisLiterais(src) {
  return new Set((src.match(/'[a-z]+:[A-Za-z]+'/g) || []).map((s) => s.slice(1, -1)));
}

test('todo canal INVOKE declarado é registado no processo principal', () => {
  const faltando = Object.entries(INVOKE).filter(
    ([, canal]) =>
      !fontesMain.includes(`INVOKE.${chave(canal)}`) && !fontesMain.includes(`'${canal}'`)
  );
  assert.deepEqual(
    faltando.map(([k]) => k),
    [],
    'canais declarados mas sem handler no main'
  );
});

function chave(valor) {
  return Object.keys(INVOKE).find((k) => INVOKE[k] === valor);
}

test('preload não usa nenhum canal que o main não registe', () => {
  const usados = canaisLiterais(preload);
  const conhecidos = new Set([...Object.values(INVOKE), ...Object.values(EVENT)]);
  const orfaos = [...usados].filter((c) => !conhecidos.has(c));
  assert.deepEqual(orfaos, [], 'canais usados no preload que não existem em channels.js');
});

test('main não envia evento que o preload não escute', () => {
  const enviados = [...(mainJs.match(/webContents\.send\(\s*'([^']+)'/g) || [])].map((m) =>
    m.replace(/.*'([^']+)'.*/, '$1')
  );
  const escutados = canaisLiterais(preload);
  const surdos = enviados.filter((c) => !escutados.has(c));
  assert.deepEqual(surdos, [], 'eventos enviados pelo main que ninguém escuta no preload');
});

test('não há canal duplicado entre INVOKE e EVENT', () => {
  const todos = [...Object.values(INVOKE), ...Object.values(EVENT)];
  assert.equal(new Set(todos).size, todos.length, 'há nome de canal repetido');
});
