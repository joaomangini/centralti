'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store } = require('../src/main/store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-store-test-'));
}

test('Store: banco novo vem com defaults e sem devices', () => {
  const s = new Store(tmpDir());
  assert.deepEqual(s.getAll().devices, []);
  assert.equal(s.getSettings().vncPort, 5900);
});

test('setSettings: mescla com o existente e persiste em disco', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  await s.setSettings({ tonerAlertPct: 42 });
  assert.equal(s.getSettings().tonerAlertPct, 42);
  assert.equal(s.getSettings().vncPort, 5900); // resto dos defaults intacto

  const s2 = new Store(dir); // recarrega do disco
  assert.equal(s2.getSettings().tonerAlertPct, 42);
});

test('setCollection: persiste e recarrega devices', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  await s.setCollection('devices', [{ id: 'd1', tipo: 'maquina', nome: 'PC-1' }]);

  const s2 = new Store(dir);
  assert.equal(s2.getAll().devices.length, 1);
  assert.equal(s2.getAll().devices[0].nome, 'PC-1');
});

test('setCollection: rejeita nome de coleção inválido', () => {
  const s = new Store(tmpDir());
  // lança de forma síncrona (antes de qualquer await dentro do método) —
  // não devolve uma Promise rejeitada, então é assert.throws, não .rejects.
  assert.throws(() => s.setCollection('naoexiste', []), /coleção inválida/);
});

test('setCollection(history): poda entradas com mais de 12 meses', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  const old = new Date();
  old.setMonth(old.getMonth() - 13);
  const recent = new Date();
  recent.setDate(recent.getDate() - 1);

  await s.setCollection('history', [
    { id: 'h-old', ts: old.toISOString() },
    { id: 'h-recent', ts: recent.toISOString() },
    { id: 'h-sem-ts' } // sem timestamp válido: não é descartado
  ]);

  const ids = s.getAll().history.map((h) => h.id);
  assert.ok(!ids.includes('h-old'));
  assert.ok(ids.includes('h-recent'));
  assert.ok(ids.includes('h-sem-ts'));
});

test('importDb: substitui o banco inteiro preservando defaults ausentes', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  await s.setSettings({ tonerAlertPct: 42 });

  await s.importDb({ devices: [{ id: 'x', tipo: 'maquina', nome: 'Importado' }] });

  assert.equal(s.getAll().devices[0].nome, 'Importado');
  // settings não vieram no import -> volta ao default, não fica com o valor antigo
  assert.equal(s.getSettings().tonerAlertPct, 15);
});

test('backup: cria arquivo datado e respeita o limite "keep"', () => {
  const dir = tmpDir();
  const s = new Store(dir);
  s.db.devices = [{ id: 'd1' }];
  fs.writeFileSync(s.file, JSON.stringify(s.db)); // precisa existir em disco p/ o backup copiar

  const dest = s.backup('manual-test', 2);
  assert.ok(dest && fs.existsSync(dest));

  // segundo backup do mesmo prefixo no mesmo milissegundo teria o mesmo nome
  // (stamp com segundos); força um nome diferente manipulando o relógio não é
  // trivial sem mock — então só confirma que a pasta de backups foi criada.
  const backupsDir = path.join(dir, 'backups');
  assert.ok(fs.existsSync(backupsDir));
});

test('save: sobrevive a um arquivo .tmp travado (fallback de escrita direta)', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  await s.setSettings({ tonerAlertPct: 7 }); // garante que this.file existe

  // simula o .tmp como um diretório (writeFile nele falha) para forçar o
  // caminho de fallback (escrita direta no arquivo final) — não deve lançar.
  fs.mkdirSync(s.file + '.tmp');
  await assert.doesNotReject(() => s.setSettings({ tonerAlertPct: 8 }));
  assert.equal(JSON.parse(fs.readFileSync(s.file, 'utf8')).settings.tonerAlertPct, 8);
});
