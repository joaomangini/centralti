'use strict';

/**
 * Verifica o carimbo de autoria ponta a ponta: o mesmo caminho que a tela usa
 * ao registar um pedido de toner, um reparo ou um cadastro
 * (db:setCollection('history')) tem mesmo de gravar QUEM fez.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store } = require('../src/main/store');
const appState = require('../src/main/appState');
const operators = require('../src/main/operators');
const dbIpc = require('../src/main/ipc/db');

/** ipcMain de mentira: guarda os handlers para os podermos chamar. */
function fakeIpcMain() {
  const handlers = {};
  return {
    handle: (canal, fn) => {
      handlers[canal] = fn;
    },
    invoke: (canal, ...args) => handlers[canal](null, ...args)
  };
}

function montarApp(operadores = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-audit-'));
  appState.store = new Store(dir);
  appState.store.db.settings.operadores = operadores;
  appState.auth = operators.createAuth(() => appState.store.getSettings().operadores || []);

  const ipcMain = fakeIpcMain();
  dbIpc.register({
    ipcMain: /** @type {any} */ (ipcMain),
    app: /** @type {any} */ ({ getVersion: () => '0.0.0', getPath: () => dir }),
    dialog: /** @type {any} */ ({}),
    dbForRenderer: () => appState.store.getAll(),
    vncPasswords: /** @type {any} */ ({ encDevices: (x) => x, decDevices: (x) => x }),
    normalizeImport: (x) => x
  });
  return ipcMain;
}

test('pedido de toner registado por Ana fica com o nome da Ana', async () => {
  const ana = operators.criarOperador('Ana Paula', '4729');
  const ipc = montarApp([ana]);
  appState.auth.login('4729');

  await ipc.invoke('db:setCollection', 'history', [
    { id: 'c1', tipo: 'Chamado', kind: 'toner', alvo: 'IMP-RECEPCAO', ts: new Date().toISOString() }
  ]);

  const h = appState.store.getAll().history[0];
  assert.equal(h.autor, 'Ana Paula');
});

test('o mesmo pedido feito por outro colaborador fica com o nome dele', async () => {
  const ana = operators.criarOperador('Ana Paula', '4729');
  const bruno = operators.criarOperador('Bruno Dias', '8351');
  const ipc = montarApp([ana, bruno]);

  appState.auth.login('4729'); // Ana faz o primeiro
  await ipc.invoke('db:setCollection', 'history', [{ id: 'c1', tipo: 'Chamado', alvo: 'IMP-1' }]);

  appState.auth.logout();
  appState.auth.login('8351'); // Bruno assume e faz o segundo
  await ipc.invoke('db:setCollection', 'history', [
    { id: 'c1', tipo: 'Chamado', alvo: 'IMP-1', autor: 'Ana Paula' },
    { id: 'c2', tipo: 'Chamado', alvo: 'IMP-2' }
  ]);

  const hist = appState.store.getAll().history;
  assert.equal(hist.find((h) => h.id === 'c1').autor, 'Ana Paula', 'não pode reescrever o autor');
  assert.equal(hist.find((h) => h.id === 'c2').autor, 'Bruno Dias');
});

test('cadastro de impressora, máquina e toner também ficam com o autor', async () => {
  const ana = operators.criarOperador('Ana Paula', '4729');
  const ipc = montarApp([ana]);
  appState.auth.login('4729');

  await ipc.invoke('db:setCollection', 'history', [
    { id: 'h1', tipo: 'Cadastro', alvo: 'Impressora IMP-FARMACIA' },
    { id: 'h2', tipo: 'Cadastro', alvo: 'Máquina PC-UTI-05' },
    { id: 'h3', tipo: 'Cadastro', alvo: 'Toner HP CF259A' },
    { id: 'h4', tipo: 'Remoção', alvo: 'Impressora IMP-ANTIGA' },
    { id: 'h5', tipo: 'Ação remota', alvo: 'Reiniciar PC-UTI-05' }
  ]);

  const hist = appState.store.getAll().history;
  assert.equal(hist.length, 5);
  hist.forEach((h) => assert.equal(h.autor, 'Ana Paula', `faltou autor em ${h.alvo}`));
});

test('SEM operador cadastrado nada é carimbado (o relatório mostra "—")', async () => {
  const ipc = montarApp([]); // estado de fábrica
  await ipc.invoke('db:setCollection', 'history', [{ id: 'c1', tipo: 'Chamado', alvo: 'IMP-1' }]);
  assert.equal(appState.store.getAll().history[0].autor, undefined);
});

test('com operadores cadastrados mas ninguém logado, também não carimba', async () => {
  const ana = operators.criarOperador('Ana Paula', '4729');
  const ipc = montarApp([ana]); // não faz login
  await ipc.invoke('db:setCollection', 'history', [{ id: 'c1', tipo: 'Chamado', alvo: 'IMP-1' }]);
  assert.equal(appState.store.getAll().history[0].autor, undefined);
});

/* -------- remoção de operador não pode deixar sessão "fantasma" -------- */

const authIpc = require('../src/main/ipc/auth');

function montarAuthIpc(operadores = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-authipc-'));
  appState.store = new Store(dir);
  appState.store.db.settings.operadores = operadores;
  appState.auth = operators.createAuth(() => appState.store.getSettings().operadores || []);
  const ipcMain = fakeIpcMain();
  authIpc.register({ ipcMain: /** @type {any} */ (ipcMain) });
  return ipcMain;
}

test('remover o operador que está logado encerra a sessão', async () => {
  const ana = operators.criarOperador('Ana Paula', '4729');
  const bruno = operators.criarOperador('Bruno Dias', '8351');
  const ipc = montarAuthIpc([ana, bruno]);

  appState.auth.login('4729');
  assert.equal(appState.auth.autorAtual(), 'Ana Paula');

  const r = await ipc.invoke('auth:removeOperator', ana.id);
  assert.equal(r.ok, true);
  assert.equal(
    appState.auth.autorAtual(),
    null,
    'não pode continuar a gravar no nome de quem foi removido'
  );
});

test('remover OUTRO operador não derruba quem está logado', async () => {
  const ana = operators.criarOperador('Ana Paula', '4729');
  const bruno = operators.criarOperador('Bruno Dias', '8351');
  const ipc = montarAuthIpc([ana, bruno]);

  appState.auth.login('4729');
  await ipc.invoke('auth:removeOperator', bruno.id);
  assert.equal(appState.auth.autorAtual(), 'Ana Paula');
});

test('remover o último operador volta ao modo sem login', async () => {
  const ana = operators.criarOperador('Ana Paula', '4729');
  const ipc = montarAuthIpc([ana]);
  appState.auth.login('4729');

  const r = await ipc.invoke('auth:removeOperator', ana.id);
  assert.equal(r.restantes, 0);
  assert.equal(appState.auth.status().exigeLogin, false, 'não pode trancar a app');
  assert.equal(appState.auth.status().autenticado, true);
});

test('cadastrar o 1º operador faz o app passar a exigir login na hora', async () => {
  const ipc = montarAuthIpc([]);
  assert.equal(appState.auth.status().exigeLogin, false);

  const r = await ipc.invoke('auth:addOperator', 'Ana Paula', '4729');
  assert.equal(r.ok, true);
  // é isto que a tela consulta logo após cadastrar, para pedir o PIN de imediato
  const st = appState.auth.status();
  assert.equal(st.exigeLogin, true);
  assert.equal(st.autenticado, false, 'ninguém logado ainda -> a tela tem de pedir o PIN');
});

test('enquanto ninguém faz login depois do 1º cadastro, nada é carimbado', async () => {
  const ipc = montarAuthIpc([]);
  await ipc.invoke('auth:addOperator', 'Ana Paula', '4729');
  assert.equal(
    appState.auth.autorAtual(),
    null,
    'era exatamente esta janela que fazia registos ficarem sem nome'
  );
});
