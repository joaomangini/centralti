'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ad = require('../src/main/adImport');

test('setorDoDn extrai a primeira OU do distinguishedName', () => {
  assert.equal(ad.setorDoDn('CN=PC-UTI-05,OU=UTI,OU=Setores,DC=hospital,DC=local'), 'UTI');
  assert.equal(ad.setorDoDn('CN=PC1,OU=Farmácia,DC=h,DC=local'), 'Farmácia');
});

test('setorDoDn devolve vazio quando não há OU (máquina no container padrão)', () => {
  assert.equal(ad.setorDoDn('CN=PC1,CN=Computers,DC=hospital,DC=local'), '');
  assert.equal(ad.setorDoDn(''), '');
  assert.equal(ad.setorDoDn(null), '');
});

test('o filtro LDAP ignora contas de computador desativadas', () => {
  const s = ad.scriptAdsi(10);
  assert.match(s, /objectCategory=computer/);
  assert.match(s, /userAccountControl:1\.2\.840\.113556\.1\.4\.803:=2/);
  assert.match(s, /SizeLimit=10/);
});

/* ------------------------- cruzamento com o inventário ------------------------- */

test('separa máquinas novas das que já estão cadastradas', () => {
  const doAd = [
    { nome: 'PC-UTI-05', host: 'pc-uti-05.hospital.local' },
    { nome: 'PC-NOVO-01', host: 'pc-novo-01.hospital.local' }
  ];
  const inventario = [{ tipo: 'maquina', nome: 'PC-UTI-05', host: '10.0.0.5' }];

  const { novas, jaExistem } = ad.diffComInventario(doAd, inventario);
  assert.deepEqual(
    novas.map((c) => c.nome),
    ['PC-NOVO-01']
  );
  assert.deepEqual(
    jaExistem.map((c) => c.nome),
    ['PC-UTI-05']
  );
});

test('reconhece a máquina mesmo se o cadastro usou o host em vez do nome', () => {
  const doAd = [{ nome: 'PC-RECEPCAO-01', host: 'pc-recepcao-01.hospital.local' }];
  const inventario = [
    { tipo: 'maquina', nome: 'Recepção 1', host: 'PC-RECEPCAO-01.HOSPITAL.LOCAL' }
  ];
  const { novas, jaExistem } = ad.diffComInventario(doAd, inventario);
  assert.equal(novas.length, 0, 'não pode duplicar uma máquina já cadastrada');
  assert.equal(jaExistem.length, 1);
});

test('impressoras do inventário não bloqueiam máquinas de mesmo nome', () => {
  const doAd = [{ nome: 'IMP-FARMACIA', host: 'imp-farmacia.local' }];
  const inventario = [{ tipo: 'impressora', nome: 'IMP-FARMACIA', ip: '10.0.0.9' }];
  const { novas } = ad.diffComInventario(doAd, inventario);
  assert.equal(novas.length, 1, 'a comparação é só contra máquinas');
});

test('lida com inventário vazio ou ausente', () => {
  const doAd = [{ nome: 'PC-1', host: 'pc-1' }];
  assert.equal(ad.diffComInventario(doAd, []).novas.length, 1);
  assert.equal(ad.diffComInventario(doAd, null).novas.length, 1);
  assert.equal(ad.diffComInventario(null, []).novas.length, 0);
});

test('fora de um domínio, devolve erro explicativo em vez de lançar', async () => {
  // Esta máquina não está num domínio; o teste confirma que a falha é tratada
  // com uma mensagem útil (e não com um erro cru do .NET).
  const r = await ad.listarComputadores({ limite: 5 });
  assert.equal(typeof r.ok, 'boolean');
  if (!r.ok) {
    assert.ok(r.error && r.error.length > 0, 'deve explicar o motivo');
  } else {
    assert.ok(Array.isArray(r.computers));
  }
});
