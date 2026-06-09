'use strict';

/**
 * Emite uma licença para um cliente, DEPOIS que ele paga. Roda no SEU PC.
 *
 *   node tools/keygen.js --machine XXXX-XXXX-XXXX-XXXX --name "Hospital X" --days 365
 *
 * Opções:
 *   --machine  (obrigatório)  ID que o cliente vê na tela "Ativar licença"
 *   --name     nome do cliente (aparece no app)            [padrão: "Cliente"]
 *   --days     dias de validade a partir de hoje           [padrão: 365]
 *   --plan     rótulo do plano (anual/mensal/...)          [padrão: "anual"]
 *
 * Imprime o TOKEN de licença — é isso que você envia ao cliente para colar no app.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const machine = arg('machine');
const name = arg('name', 'Cliente');
const days = parseInt(arg('days', '365'), 10);
const plan = arg('plan', 'anual');

if (!machine) {
  console.error(
    'uso: node tools/keygen.js --machine XXXX-XXXX-XXXX-XXXX --name "Cliente" --days 365'
  );
  process.exit(1);
}

const privPath = path.join(__dirname, 'private-key.pem');
if (!fs.existsSync(privPath)) {
  console.error('Falta tools/private-key.pem. Rode antes: node tools/genkeys.js');
  process.exit(1);
}

const exp = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const payload = {
  name,
  machine: machine.trim().toUpperCase(),
  plan,
  iss: new Date().toISOString().slice(0, 10),
  exp
};

const payloadBuf = Buffer.from(JSON.stringify(payload), 'utf8');
const privateKey = crypto.createPrivateKey(fs.readFileSync(privPath));
const sig = crypto.sign(null, payloadBuf, privateKey);
const b64url = (b) =>
  b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = b64url(payloadBuf) + '.' + b64url(sig);

console.log('Licença emitida:');
console.log('  cliente :', name);
console.log('  máquina :', payload.machine);
console.log('  plano   :', plan);
console.log('  expira  :', exp);
console.log('\nTOKEN (envie ao cliente para colar no app):\n');
console.log(token);
