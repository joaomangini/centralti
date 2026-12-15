'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildWebHandlers, PERMS } = require('../src/main/webGuards');
const { createRegistry } = require('../src/main/ipc/registry');
const { limpa } = require('../src/main/webService');

function setup(over = {}) {
  const db = {
    devices: [
      { id: 'm1', tipo: 'maquina', host: 'pc-01', vncSenha: 'segredo', vncPorta: 5901 },
      { id: 'm2', tipo: 'maquina', host: 'pc-02', vncSenha: '' },
      { id: 'i1', tipo: 'impressora', ip: '10.0.0.9' }
    ],
    toners: [],
    history: [
      { id: 'h1', tipo: 'acao', autor: 'ana' },
      { id: 'h2', tipo: 'acao', autor: 'bia' }
    ],
    settings: { vncPort: 5900, snmpCommunity: 'public', webEnabled: true, webPort: 8080, tema: 'x' }
  };
  const calls = [];
  const gravados = {};
  const handlers = {
    'db:getAll': { fn: async () => JSON.parse(JSON.stringify(db)) },
    'settings:get': { fn: async () => ({ ...db.settings }) },
    'settings:set': {
      fn: async (_e, p) => {
        calls.push(['settings:set', p]);
        return { ...db.settings, ...p };
      }
    },
    'db:setCollection': {
      fn: async (_e, nome, itens) => {
        gravados[nome] = itens;
        return true;
      }
    },
    'action:run': { fn: async (_e, t, h) => ({ ok: true, t, h }) },
    'printer:read': { fn: async (_e, ip) => ({ ok: true, ip }) },
    'wol:wake': { fn: async () => ({ ok: true }) },
    'vnc:probe': { fn: async (_e, h, p) => ({ ok: true, h, p }) },
    'app:info': { fn: async () => ({ version: '1', userData: 'C:\\x' }) },
    'whatsapp:send': { fn: async () => 'NAO' }
  };
  let avisos = 0;
  const bridge = { createToken: (h, p) => `tok:${h}:${p}` };
  const h = buildWebHandlers(handlers, {
    store: { getAll: () => db, getSettings: () => db.settings },
    dbForRenderer: () => JSON.parse(JSON.stringify(db)),
    getBridge: () => bridge,
    notifyChanged: () => {
      avisos++;
    },
    ...over
  });
  return { h, calls, gravados, db, avisos: () => avisos };
}

const operador = { web: true, user: 'leo', role: 'operador', ip: '10.0.0.5' };
const admin = { web: true, user: 'joao', role: 'admin', ip: '10.0.0.6' };

test('só os canais da lista de permissões existem na web', () => {
  const { h } = setup();
  assert.equal(h['whatsapp:send'], undefined);
  assert.equal(h['db:export'], undefined);
  assert.equal(h['open:edge'], undefined);
  assert.ok(h['db:getAll']);
  for (const [canal, o] of Object.entries(h)) assert.equal(o.perm, PERMS[canal]);
});

test('db:getAll nunca leva a senha VNC ao navegador', async () => {
  const { h } = setup();
  const r = await h['db:getAll'].fn(operador);
  const m1 = r.devices.find((d) => d.id === 'm1');
  assert.equal(m1.vncSenha, '');
  assert.equal(m1.vncSenhaSet, true);
  assert.equal(r.devices.find((d) => d.id === 'm2').vncSenhaSet, false);
  assert.equal(JSON.stringify(r).includes('segredo'), false);
});

test('settings: chaves web* escondidas; comunidade SNMP só para admin', async () => {
  const { h } = setup();
  const op = await h['settings:get'].fn(operador);
  assert.equal(op.webEnabled, undefined);
  assert.equal(op.webPort, undefined);
  assert.equal(op.snmpCommunity, '');
  const ad = await h['settings:get'].fn(admin);
  assert.equal(ad.snmpCommunity, 'public');
});

test('settings:set pela web não consegue mexer no acesso web', async () => {
  const { h, calls } = setup();
  await h['settings:set'].fn(admin, {
    tema: 'y',
    webEnabled: false,
    webPort: 1,
    webAllow: '0.0.0.0/0'
  });
  assert.deepEqual(calls[0][1], { tema: 'y' });
});

test('histórico: operador só acrescenta; não apaga nem reescreve', async () => {
  const { h, gravados, avisos } = setup();
  // tenta apagar tudo
  await h['db:setCollection'].fn(operador, 'history', []);
  assert.deepEqual(
    gravados.history.map((x) => x.id),
    ['h1', 'h2']
  );
  // tenta reescrever autoria de um existente e criar um novo com autor falso
  await h['db:setCollection'].fn(operador, 'history', [
    { id: 'h1', tipo: 'acao', autor: 'FORJADO' },
    { id: 'h3', tipo: 'acao', autor: 'admin (web)' }
  ]);
  const h1 = gravados.history.find((x) => x.id === 'h1');
  assert.equal(h1.autor, 'ana');
  assert.equal(gravados.history.find((x) => x.id === 'h3').autor, 'leo (web)');
  assert.equal(gravados.history.length, 3);
  assert.equal(avisos(), 2); // o app aberto no PC é avisado para recarregar
});

test('operador não altera cadastros; admin sim', async () => {
  const { h, gravados } = setup();
  await assert.rejects(() => h['db:setCollection'].fn(operador, 'devices', []), /sem permissão/);
  await assert.rejects(() => h['db:setCollection'].fn(operador, 'toners', []), /sem permissão/);
  await assert.rejects(() => h['db:setCollection'].fn(admin, 'counters', []), /sem permissão/);
  await h['db:setCollection'].fn(admin, 'devices', [{ id: 'm1', tipo: 'maquina', host: 'pc-01' }]);
  assert.ok(gravados.devices);
});

test('admin salvando máquina com senha em branco mantém a senha existente', async () => {
  const { h, gravados } = setup();
  await h['db:setCollection'].fn(admin, 'devices', [
    { id: 'm1', tipo: 'maquina', host: 'pc-01', vncSenha: '', vncSenhaSet: true },
    { id: 'm2', tipo: 'maquina', host: 'pc-02', vncSenha: '' }
  ]);
  assert.equal(gravados.devices[0].vncSenha, 'segredo');
  assert.equal(gravados.devices[0].vncSenhaSet, undefined);
  assert.equal(gravados.devices[1].vncSenha, '');
});

test('dados inválidos são recusados', async () => {
  const { h } = setup();
  await assert.rejects(() => h['db:setCollection'].fn(admin, 'devices', 'x'), /inválidos/);
  await assert.rejects(() => h['db:setCollection'].fn(admin, 'devices', [1, 2]), /inválidos/);
});

test('vnc:open: destino vem do cadastro, não do navegador', async () => {
  const { h } = setup();
  const r = await h['vnc:open'].fn(operador, '8.8.8.8', 22, 'm1');
  assert.equal(r.token, 'tok:pc-01:5901'); // host/porta do cadastro, ignora o que veio
  assert.equal(r.password, 'segredo');
  await assert.rejects(
    () => h['vnc:open'].fn(operador, '8.8.8.8', 22, 'nao-existe'),
    /não encontrada/
  );
});

test('ações só valem para equipamento cadastrado', async () => {
  const { h } = setup();
  assert.equal((await h['action:run'].fn(operador, 'restart', 'pc-01')).ok, true);
  assert.equal((await h['action:run'].fn(operador, 'restart', 'qualquer-outro')).ok, false);
  assert.equal((await h['printer:read'].fn(operador, '10.0.0.9')).ok, true);
  assert.equal((await h['printer:read'].fn(operador, '10.0.0.77')).ok, false);
  assert.equal((await h['printer:read'].fn(operador, '--evil')).ok, false);
  assert.equal((await h['vnc:probe'].fn(operador, 'fora-do-cadastro')).ok, false);
});

test('app:info na web não vaza a pasta de dados', async () => {
  const { h } = setup();
  const r = await h['app:info'].fn(operador);
  assert.equal(r.userData, undefined);
  assert.equal(r.role, 'operador');
});

test('registry guarda os handlers e ainda registra no ipcMain', async () => {
  const reg = [];
  const fakeIpc = { handle: (c, f) => reg.push([c, f]), on() {} };
  const { ipc, handlers } = createRegistry(/** @type {any} */ (fakeIpc));
  ipc.handle('a:b', async () => 42);
  assert.equal(reg.length, 1);
  assert.equal(await handlers['a:b'].fn(), 42);
});

test('limpa() tira quebras de linha e limita o tamanho (log não forjável)', () => {
  assert.equal(limpa('x\n[2026] ana (admin) shutdown'), 'x [2026] ana (admin) shutdown');
  assert.equal(limpa('a\r\nb\u0000c'), 'a b c');
  assert.equal(limpa('y'.repeat(500)).length, 200);
  assert.equal(limpa(undefined), '');
});
