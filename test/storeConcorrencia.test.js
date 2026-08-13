'use strict';

/**
 * Testes de regressão das duas falhas de PERDA DE DADOS encontradas na
 * auditoria. São os mesmos cenários que as reproduziam antes da correção —
 * ficam aqui para que nunca voltem sem alguém reparar.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store } = require('../src/main/store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-conc-test-'));
}

/* ------------- corrupção por gravações simultâneas ------------- */

test('gravações simultâneas não corrompem o banco (antes: 7 em 12 corrompiam)', async () => {
  for (let rodada = 0; rodada < 12; rodada++) {
    const s = new Store(tmpDir());

    // payloads de tamanhos MUITO diferentes: era o que fazia o conteúdo
    // intercalar no .tmp partilhado
    s.db.devices = Array.from({ length: 4000 }, (_, i) => ({
      id: 'big' + i,
      nome: 'X'.repeat(60)
    }));
    const g1 = s.save();
    s.db.devices = [{ id: 'small', nome: 'ultimo' }];
    const g2 = s.save();
    await Promise.all([g1, g2]);

    const raw = fs.readFileSync(s.file, 'utf8');
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      assert.fail(`rodada ${rodada}: banco corrompido (${raw.length} bytes) — ${e.message}`);
    }
    // a última gravação pedida é a que fica
    assert.equal(parsed.devices.length, 1, `rodada ${rodada}: venceu a gravação errada`);
    assert.equal(parsed.devices[0].id, 'small');
  }
});

test('gravações simultâneas são aplicadas na ordem em que foram pedidas', async () => {
  const s = new Store(tmpDir());
  const pedidos = [];
  for (let i = 0; i < 8; i++) {
    s.db.settings.tonerAlertPct = i;
    pedidos.push(s.save());
  }
  await Promise.all(pedidos);
  assert.equal(JSON.parse(fs.readFileSync(s.file, 'utf8')).settings.tonerAlertPct, 7);
});

test('uma gravação que falha não trava as seguintes', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  await s.save();

  // força a falha da próxima gravação apontando para um caminho impossível
  const bom = s.file;
  s.file = path.join(dir, 'nao', 'existe', 'x.json');
  await assert.rejects(() => s.save());

  // com o caminho de volta, a fila tem de continuar a funcionar
  s.file = bom;
  s.db.settings.tonerAlertPct = 42;
  await assert.doesNotReject(() => s.save());
  assert.equal(JSON.parse(fs.readFileSync(bom, 'utf8')).settings.tonerAlertPct, 42);
});

test('não deixa ficheiros .tmp órfãos', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  await Promise.all([s.save(), s.save(), s.save()]);
  const orfaos = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
  assert.deepEqual(orfaos, []);
});

/* ------------- banco corrompido: recuperação ------------- */

test('banco corrompido é recuperado do backup em vez de abrir vazio', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  s.db.devices = [
    { id: 'm1', nome: 'PC-UTI-05' },
    { id: 'm2', nome: 'PC-FARMACIA' }
  ];
  s.db.toners = [{ id: 't1', modelo: 'CF259A' }];
  await s.save();
  s.backup('auto', 7); // cópia diária, como a app faz no arranque

  // corrompe (queda de energia a meio de uma gravação)
  const bom = fs.readFileSync(s.file, 'utf8');
  fs.writeFileSync(s.file, bom.slice(0, Math.floor(bom.length * 0.6)));

  const s2 = new Store(dir);
  assert.equal(s2.getAll().devices.length, 2, 'devia ter recuperado as máquinas');
  assert.equal(s2.getAll().toners.length, 1);
  assert.ok(s2.recuperacao, 'devia sinalizar a recuperação para a app avisar');
  assert.ok(s2.recuperacao.backupUsado, 'devia dizer qual backup usou');
  assert.ok(s2.recuperacao.copiaDoCorrompido, 'devia guardar o ficheiro danificado');
});

test('sem backup utilizável, sinaliza para a app avisar (não abre vazia em silêncio)', () => {
  const dir = tmpDir();
  const s = new Store(dir);
  s.db.devices = [{ id: 'm1', nome: 'PC-UTI-05' }];
  fs.writeFileSync(s.file, JSON.stringify(s.db));
  fs.writeFileSync(s.file, '{"devices": [{"id"'); // corrompe, sem backups/

  const s2 = new Store(dir);
  assert.equal(s2.getAll().devices.length, 0);
  assert.ok(s2.recuperacao, 'tem de sinalizar');
  assert.equal(s2.recuperacao.backupUsado, null);
});

test('banco íntegro não dispara aviso de recuperação', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  await s.save();
  const s2 = new Store(dir);
  assert.equal(s2.recuperacao, null);
});

test('backup também corrompido: cai para o backup anterior', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  s.db.devices = [{ id: 'bom', nome: 'DO-BACKUP-ANTIGO' }];
  await s.save();
  s.backup('auto', 7);

  const backupsDir = path.join(dir, 'backups');
  const antigo = fs.readdirSync(backupsDir)[0];
  // um backup mais recente, porém corrompido
  const recente = path.join(backupsDir, 'auto-2099-12-31.json');
  fs.writeFileSync(recente, '{quebrado');
  fs.utimesSync(recente, new Date(), new Date());
  assert.ok(antigo);

  fs.writeFileSync(s.file, '{corrompido');
  const s2 = new Store(dir);
  assert.equal(s2.getAll().devices[0].nome, 'DO-BACKUP-ANTIGO');
});
