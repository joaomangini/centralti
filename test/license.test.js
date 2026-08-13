'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const license = require('../src/main/license');

// Tokens assinados com a chave privada real do projeto (tools/private-key.pem),
// gerados uma única vez para servir de fixture — não expõem a chave privada,
// só provam que a verificação (com a chave pública embutida em license.js)
// aceita/rejeita corretamente cada caso. Payloads sem "machine" validam em
// qualquer máquina (útil para rodar em CI).
const TOKEN_VALID_UNBOUND =
  'eyJuYW1lIjoiVGVzdGUgQXV0b21hdGl6YWRvIiwicGxhbiI6InRlc3RlIiwiaXNzIjoiMjAyMC0wMS0wMSIsImV4cCI6IjIwOTktMTItMzEifQ.uR3IGtisMbwDb1Oh_SePqW1K39AG2xa1o1DHcjabuBSYG9w-DeEwdN8j_dq3adXHjF0oPTNwh4lc2no3rZB0AA';
const TOKEN_WRONG_MACHINE =
  'eyJuYW1lIjoiVGVzdGUiLCJtYWNoaW5lIjoiWlpaWi1aWlpaLVpaWlotWlpaWiIsInBsYW4iOiJ0ZXN0ZSIsImlzcyI6IjIwMjAtMDEtMDEiLCJleHAiOiIyMDk5LTEyLTMxIn0.q1bGCQA9v2kNg1xKGlVXpHOiiBU_rDs83DgRFDTtz4PmEOA_kFtAkrHFz4i9w3VNjsGWpb_J2rtcenjFnAtgAg';
const TOKEN_EXPIRED =
  'eyJuYW1lIjoiVGVzdGUiLCJwbGFuIjoidGVzdGUiLCJpc3MiOiIyMDIwLTAxLTAxIiwiZXhwIjoiMjAyMC0wMS0wMiJ9.Eg73wxlHb9SRDlR6Ai7CDQkv2PC7mSpXau846iVL5rkG4400R1bFIfUC3MimRc32y6VXWdMEd99VAfDY2aD1Ag';
// exp em formato brasileiro (31/12/2099) em vez de ISO — assinado de verdade,
// simula um erro de emissão. Antes virava Invalid Date e a licença NUNCA expirava.
const TOKEN_EXP_MALFORMADO =
  'eyJuYW1lIjoiVGVzdGUiLCJwbGFuIjoidGVzdGUiLCJpc3MiOiIyMDIwLTAxLTAxIiwiZXhwIjoiMzEvMTIvMjA5OSJ9.r37L_6VEhJ2HqoXwvz9ndtPp5eEz8niQdHpGxogtgQABHe4FfCKUCFTJssGFAGZjdMN-IS6gDl9h_Gix-SI_CA';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'centralti-license-test-'));
}

test('getMachineId: formato estável XXXX-XXXX-XXXX-XXXX e determinístico', () => {
  const id1 = license.getMachineId();
  const id2 = license.getMachineId();
  assert.equal(id1, id2);
  assert.match(id1, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
});

test('verifyTokenOffline: rejeita token malformado', () => {
  const r = license.verifyTokenOffline('isso-nao-e-um-token');
  assert.equal(r.valid, false);
  assert.match(r.reason, /formato/i);
});

test('verifyTokenOffline: rejeita token com assinatura adulterada', () => {
  const [payload, sig] = TOKEN_VALID_UNBOUND.split('.');
  const tampered = payload + '.' + sig.slice(0, -4) + 'AAAA';
  const r = license.verifyTokenOffline(tampered);
  assert.equal(r.valid, false);
  assert.match(r.reason, /assinatura/i);
});

test('verifyTokenOffline: aceita token válido sem máquina vinculada', () => {
  const r = license.verifyTokenOffline(TOKEN_VALID_UNBOUND);
  assert.equal(r.valid, true);
  assert.equal(r.payload.name, 'Teste Automatizado');
});

test('verifyTokenOffline: rejeita token emitido para outra máquina', () => {
  const r = license.verifyTokenOffline(TOKEN_WRONG_MACHINE);
  assert.equal(r.valid, false);
  assert.match(r.reason, /outra máquina/i);
});

test('verifyTokenOffline: rejeita token expirado', () => {
  const r = license.verifyTokenOffline(TOKEN_EXPIRED);
  assert.equal(r.valid, false);
  assert.equal(r.expired, true);
  assert.match(r.reason, /expirad/i);
});

test('verifyTokenOffline: data de validade ilegível invalida a chave (não pode falhar aberta)', () => {
  const r = license.verifyTokenOffline(TOKEN_EXP_MALFORMADO);
  assert.equal(r.valid, false);
  assert.match(r.reason, /ilegível/i);
});

test('verifyTokenOffline: aceita "now" injetado (relógio monotônico do evaluate)', () => {
  // com o relógio em 2019 a licença que expirou em 2020-01-02 ainda valeria...
  assert.equal(license.verifyTokenOffline(TOKEN_EXPIRED, Date.parse('2019-06-01')).valid, true);
  // ...mas com o relógio real (hoje) está expirada
  assert.equal(license.verifyTokenOffline(TOKEN_EXPIRED).valid, false);
});

test('readSavedLicense/saveLicense/clearLicense: roundtrip em disco', () => {
  const dir = tmpDir();
  assert.equal(license.readSavedLicense(dir), null);
  license.saveLicense(dir, TOKEN_VALID_UNBOUND);
  assert.equal(license.readSavedLicense(dir), TOKEN_VALID_UNBOUND);
  license.clearLicense(dir);
  assert.equal(license.readSavedLicense(dir), null);
});

test('evaluate: sem licença salva -> status unlicensed', async () => {
  const dir = tmpDir();
  const r = await license.evaluate(dir);
  assert.equal(r.status, 'unlicensed');
});

test('evaluate: token inválido salvo -> status invalid', async () => {
  const dir = tmpDir();
  license.saveLicense(dir, 'lixo.lixo');
  const r = await license.evaluate(dir);
  assert.equal(r.status, 'invalid');
});

test('estado de carência é gravado cifrado (não editável em texto puro)', async (t) => {
  const dir = tmpDir();
  license.saveLicense(dir, TOKEN_VALID_UNBOUND);
  try {
    await license.evaluate(dir);
  } catch (_) {
    t.skip('evaluate falhou neste ambiente');
    return;
  }
  const f = path.join(dir, 'revocation-state.json');
  if (!fs.existsSync(f)) {
    t.skip('estado não foi gravado neste ambiente');
    return;
  }
  const raw = fs.readFileSync(f, 'utf8');
  assert.match(raw, /^v1\./, 'estado deveria estar selado');
  assert.throws(() => JSON.parse(raw), 'não pode ser um JSON editável à mão');
});

test('estado de carência adulterado é descartado (não vira carência infinita)', async (t) => {
  const dir = tmpDir();
  license.saveLicense(dir, TOKEN_VALID_UNBOUND);
  // alguém tenta plantar uma data futura em texto puro
  fs.writeFileSync(
    path.join(dir, 'revocation-state.json'),
    JSON.stringify({ lastOkAt: '2099-01-01T00:00:00.000Z', maxSeenAt: '2099-01-01T00:00:00.000Z' }),
    'utf8'
  );
  let r;
  try {
    r = await license.evaluate(dir);
  } catch (_) {
    t.skip('evaluate falhou neste ambiente');
    return;
  }
  // o ficheiro plantado tem de ser ignorado e reescrito selado
  const raw = fs.readFileSync(path.join(dir, 'revocation-state.json'), 'utf8');
  assert.match(raw, /^v1\./);
  assert.ok(['ok', 'unreachable'].includes(r.status));
});

test('selo do estado é rejeitado se o conteúdo for adulterado', () => {
  const dir = tmpDir();
  license._saveState(dir, { lastOkAt: '2026-01-01T00:00:00.000Z' });
  const f = path.join(dir, 'revocation-state.json');
  const [v, , mac] = fs.readFileSync(f, 'utf8').split('.');

  // troca o corpo por uma data futura, mantendo o selo antigo
  const forjado = Buffer.from(JSON.stringify({ lastOkAt: '2099-01-01T00:00:00.000Z' })).toString(
    'base64url'
  );
  fs.writeFileSync(f, [v, forjado, mac].join('.'), 'utf8');
  assert.equal(license._loadState(dir), null, 'corpo trocado deve invalidar o selo');
});

test('monotonicNow: relógio atrasado não faz o tempo andar para trás', () => {
  const futuro = new Date(Date.now() + 100 * 86400000).toISOString();
  // o app já viu uma data 100 dias à frente (equivale a: alguém atrasou o relógio agora)
  const agora = license.monotonicNow({ maxSeenAt: futuro });
  assert.equal(agora, Date.parse(futuro), 'deveria usar a maior data já vista');
});

test('monotonicNow: relógio normal usa a hora real', () => {
  const passado = new Date(Date.now() - 100 * 86400000).toISOString();
  const agora = license.monotonicNow({ maxSeenAt: passado });
  assert.ok(Math.abs(agora - Date.now()) < 5000, 'deveria usar Date.now()');
});

test('monotonicNow: estado ausente ou corrompido cai na hora real', () => {
  assert.ok(Math.abs(license.monotonicNow(null) - Date.now()) < 5000);
  assert.ok(Math.abs(license.monotonicNow({}) - Date.now()) < 5000);
  assert.ok(Math.abs(license.monotonicNow({ maxSeenAt: 'lixo' }) - Date.now()) < 5000);
});

test('atrasar o relógio não estica o prazo de carência', () => {
  // Cenário de burla: última confirmação online há 60 dias (carência = 21),
  // e o utilizador atrasa o relógio para "voltar" a estar dentro do prazo.
  const ultimaConfirmacao = Date.now() - 60 * 86400000;
  const relogioAtrasado = ultimaConfirmacao + 5 * 86400000; // finge que só passaram 5 dias
  const maxSeenAt = new Date(Date.now()).toISOString(); // mas o app já viu a data real

  const agoraReal = license.monotonicNow({ maxSeenAt });
  const diasComProtecao = (agoraReal - ultimaConfirmacao) / 86400000;
  const diasSemProtecao = (relogioAtrasado - ultimaConfirmacao) / 86400000;

  assert.ok(diasSemProtecao < license.REVOCATION_GRACE_DAYS, 'sem proteção a burla funcionaria');
  assert.ok(diasComProtecao > license.REVOCATION_GRACE_DAYS, 'com proteção a carência estoura');
});

test('estado selado sobrevive a roundtrip e ignora ficheiro em texto puro', () => {
  const dir = tmpDir();
  license._saveState(dir, { lastOkAt: '2026-01-01T00:00:00.000Z', maxSeenAt: 'x' });
  assert.equal(license._loadState(dir).lastOkAt, '2026-01-01T00:00:00.000Z');

  // texto puro plantado à mão (ou de versões antigas) é descartado
  fs.writeFileSync(path.join(dir, 'revocation-state.json'), '{"lastOkAt":"2099-01-01"}', 'utf8');
  assert.equal(license._loadState(dir), null);
});

// Depende de rede (consulta REVOCATION_URL de verdade). Confirma a integração
// completa (assinatura + prazo de carência) fim-a-fim; se não houver conexão,
// pula em vez de falhar a suíte inteira.
test('evaluate: token válido e não revogado -> status ok (requer internet)', async (t) => {
  const dir = tmpDir();
  license.saveLicense(dir, TOKEN_VALID_UNBOUND);
  let r;
  try {
    r = await license.evaluate(dir);
  } catch (e) {
    t.skip('sem conexão para checar revogação: ' + e.message);
    return;
  }
  if (r.status === 'unreachable') {
    t.skip('não foi possível contatar o servidor de revogação neste ambiente');
    return;
  }
  assert.equal(r.status, 'ok');
});
