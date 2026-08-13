'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');

const reports = require('../src/main/reports');

test('generateInventarioXlsx: neutraliza injeção de fórmula em campos livres', () => {
  const db = {
    devices: [
      {
        tipo: 'maquina',
        nome: '=cmd|calc!A1',
        setor: '+2+3',
        host: '10.0.0.1',
        usuario: 'ana',
        patrimonio: '1',
        obs: '@SUM(A1)',
        criadoEm: new Date().toISOString()
      },
      {
        tipo: 'maquina',
        nome: 'PC-normal',
        setor: 'TI',
        host: '10.0.0.2',
        usuario: 'bob',
        patrimonio: '2',
        obs: 'nada de especial',
        criadoEm: new Date().toISOString()
      }
    ],
    toners: []
  };
  const buf = reports.generateInventarioXlsx(db);
  const wb = XLSX.read(buf, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Máquinas'], { header: 1 });

  assert.equal(rows[1][0], "'=cmd|calc!A1");
  assert.equal(rows[1][1], "'+2+3");
  assert.equal(rows[1][5], "'@SUM(A1)");
  // valor normal não deve ganhar prefixo nenhum
  assert.equal(rows[2][0], 'PC-normal');
});

test('generateInventarioXlsx: campos numéricos/nulos não quebram a sanitização', () => {
  const db = {
    devices: [
      { tipo: 'impressora', nome: 'IMP-1', setor: null, modelo: undefined, ip: '10.0.0.5' }
    ],
    toners: []
  };
  assert.doesNotThrow(() => reports.generateInventarioXlsx(db));
});

test('monthlyPages: calcula páginas do mês como diferença entre contadores', () => {
  const now = new Date();
  const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const thisMonth = ym(now);
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const prevMonth = ym(prevMonthDate);

  const db = {
    devices: [{ id: 'p1', tipo: 'impressora', nome: 'IMP-1', setor: 'TI' }],
    counters: [
      { deviceId: 'p1', day: `${prevMonth}-15`, counter: 1000 },
      { deviceId: 'p1', day: `${thisMonth}-10`, counter: 1500 }
    ]
  };
  const { printers } = reports.monthlyPages(db, 2);
  const p1 = printers.find((p) => p.id === 'p1');
  assert.equal(p1.byMonth[thisMonth], 500);
});

test('monthlyPages: contador que regrediu (reset/troca de placa) fica sem valor no mês', () => {
  const now = new Date();
  const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const thisMonth = ym(now);
  const prevMonth = ym(new Date(now.getFullYear(), now.getMonth() - 1, 15));

  const db = {
    devices: [{ id: 'p1', tipo: 'impressora', nome: 'IMP-1', setor: 'TI' }],
    counters: [
      { deviceId: 'p1', day: `${prevMonth}-15`, counter: 5000 },
      { deviceId: 'p1', day: `${thisMonth}-10`, counter: 200 } // regrediu
    ]
  };
  const { printers } = reports.monthlyPages(db, 2);
  const p1 = printers.find((p) => p.id === 'p1');
  assert.equal(p1.byMonth[thisMonth], null);
});

test('generateQr: gera um data URL PNG válido', async () => {
  const url = await reports.generateQr('https://example.com', 128);
  assert.match(url, /^data:image\/png;base64,/);
});
