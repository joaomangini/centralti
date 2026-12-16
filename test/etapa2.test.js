'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const importers = require('../src/main/importers');
const actions = require('../src/main/actions');
const reports = require('../src/main/reports');
const { Monitor } = require('../src/main/monitor');

/* ------------------------------ importação ------------------------------ */

test('importação: CSV de máquinas vira devices', () => {
  const csv = 'nome;host;setor\nPC-1;10.0.0.1;UTI\nPC-2;10.0.0.2;Recepção\n';
  const norm = importers.parseImportFile(csv, 'maquinas.csv');
  const maq = norm.devices.filter((d) => d.tipo === 'maquina');
  assert.equal(maq.length, 2);
  assert.deepEqual(maq.map((d) => d.host).sort(), ['10.0.0.1', '10.0.0.2']);
});

test('mesclar: acrescenta só o que falta, sem apagar nem duplicar', () => {
  const cur = {
    devices: [{ id: 'a', tipo: 'maquina', nome: 'PC-1', host: '10.0.0.1' }],
    toners: [],
    history: [{ id: 'h1', ts: '2026-01-01', tipo: 'x' }]
  };
  const inc = {
    devices: [
      { id: 'zz', tipo: 'maquina', nome: 'PC-1 (de novo)', host: '10.0.0.1' }, // mesmo host+porta
      { id: 'b', tipo: 'maquina', nome: 'PC-2', host: '10.0.0.2' }
    ],
    toners: [],
    history: [{ id: 'h1', ts: '2026-01-01', tipo: 'x' }]
  };
  const m = importers.mergeDb(cur, inc);
  assert.equal(m.devices.length, 2);
  assert.ok(
    m.devices.find((d) => d.id === 'a'),
    'o existente continua'
  );
  assert.ok(
    m.devices.find((d) => d.host === '10.0.0.2'),
    'o novo entra'
  );
  assert.equal(m.history.length, 1, 'histórico não duplica');
  assert.equal(m.added.devices !== undefined || m.added !== undefined, true);
});

test('importação: formato do WayMon ({machines:[...]}) é convertido', () => {
  const norm = importers.normalizeImport({
    machines: [{ name: 'PC-WM', host: '10.1.1.1', sector: 'UTI', port: 5901 }]
  });
  assert.equal(norm.devices.length, 1);
  assert.equal(norm.devices[0].tipo, 'maquina');
  assert.equal(norm.devices[0].host, '10.1.1.1');
});

/* -------------------------------- ações -------------------------------- */

test('ações: ação desconhecida e host inválido não executam nada', async () => {
  assert.deepEqual(await actions.runOne('format-c', 'pc-01'), {
    ok: false,
    err: 'ação desconhecida'
  });
  const r = await actions.runOne('lock', 'host; calc');
  assert.equal(r.ok, false);
  assert.match(r.err, /host inválido/);
});

test('lote: hosts inválidos e repetidos não viram execução; devolve contagens', async () => {
  const r = await actions.runBatch('lock', ['--evil', '--evil', 'a b', 5, null]);
  assert.equal(r.total, 2); // '--evil' (uma vez) e 'a b'; o resto nem é string
  assert.equal(r.okCount, 0);
  assert.equal(r.failCount, 2);
  r.details.forEach((d) => assert.match(d.err, /host inválido/));
});

test('qwinsta: acha a sessão ativa em pt-BR e en', () => {
  const pt = ' SESSIONNAME  USERNAME  ID  ESTADO\n console   ana   1   Ativo\n';
  const en = ' SESSIONNAME  USERNAME  ID  STATE\n console   ana   2   Active\n';
  assert.equal(actions.parseActiveSession(pt), '1');
  assert.equal(actions.parseActiveSession(en), '2');
  assert.equal(actions.parseActiveSession('nada aqui'), null);
});

/* ------------------------------- relatório ------------------------------- */

test('relatório de monitoramento: filtra por setor e neutraliza fórmula no CSV', () => {
  const db = {
    devices: [
      { id: 'a', tipo: 'maquina', nome: 'PC-1', setor: 'UTI', host: 'pc1' },
      { id: 'b', tipo: 'maquina', nome: '=CMD()', setor: 'UTI', host: 'pc2' },
      { id: 'c', tipo: 'maquina', nome: 'PC-3', setor: 'Recepção', host: 'pc3' }
    ]
  };
  const state = { a: { online: true, lastCheck: '2026-12-05T10:00:00.000Z', cpu: 10 } };
  const rows = reports.monitorRows(db, state, 'UTI');
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r[0] === 'PC-1')[4], 'ONLINE');
  const csv = reports.generateMonitorCsv(db, state, 'UTI');
  assert.ok(csv.startsWith('﻿'), 'BOM para o Excel pt-BR');
  assert.ok(csv.includes("'=CMD()"), 'fórmula neutralizada');
  assert.ok(!csv.includes('PC-3'), 'outro setor fica de fora');
  assert.ok(Buffer.isBuffer(reports.generateMonitorXlsx(db, state)));
});

/* -------------------------------- monitor -------------------------------- */

test('monitor: markOnline marca a máquina online na hora e avisa a tela', async () => {
  const avisos = [];
  /** @type {() => void} */
  let avisou = () => {};
  const primeiroAviso = new Promise((r) => {
    avisou = () => r(undefined);
  });
  const m = new Monitor({ getAll: () => ({ devices: [] }), getSettings: () => ({}) }, (s) => {
    avisos.push(s);
    avisou();
  });
  /** @type {NodeJS.Timeout | undefined} */
  let limite;
  try {
    m.state.m1 = { id: 'm1', online: false, lastCheck: null };
    m.markOnline('m1');
    assert.equal(m.state.m1.online, true);
    assert.ok(m.state.m1.lastSeen);
    m.markOnline('inexistente'); // não pode estourar
    // O aviso é limitado a ~4x/s: espera o próprio onUpdate, sem dormir tempo fixo.
    const expirou = new Promise((_, reject) => {
      limite = setTimeout(() => reject(new Error('onUpdate não foi chamado')), 15000);
    });
    await Promise.race([primeiroAviso, expirou]);
    assert.ok(avisos.length >= 1);
  } finally {
    clearTimeout(limite);
    m.stop();
  }
});

test('monitor: o cache em disco guarda só a identidade, nunca CPU/RAM', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-mon-'));
  const store = {
    file: path.join(dir, 'centralti-data.json'),
    getAll: () => ({ devices: [] }),
    getSettings: () => ({})
  };
  const m1 = new Monitor(store, null);
  m1.state.m1 = {
    id: 'm1',
    host: 'pc1',
    user: 'ana',
    model: 'Dell',
    cpu: 99,
    ram: 88,
    online: true
  };
  m1._saveCache();
  const m2 = new Monitor(store, null);
  assert.equal(m2.state.m1.user, 'ana');
  assert.equal(m2.state.m1.model, 'Dell');
  assert.equal(m2.state.m1.cpu, undefined, 'métrica velha não pode voltar como se fosse atual');
  assert.equal(m2.state.m1.online, null, 'status só depois da 1ª verificação real');
  assert.equal(m2.state.m1.fromCache, true);
});
