'use strict';

/**
 * Gera o par de chaves Ed25519 do licenciamento. RODAR UMA ÚNICA VEZ.
 *
 *   node tools/genkeys.js
 *
 * - tools/private-key.pem  -> SUA chave privada. NUNCA compartilhe nem versione.
 *                             É com ela que o keygen.js assina as licenças.
 * - A chave pública impressa abaixo deve ser colada em src/main/license.js
 *   na constante PUBLIC_KEY_B64.
 *
 * Se rodar de novo, INVALIDA todas as licenças já emitidas (chave nova).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const privPath = path.join(__dirname, 'private-key.pem');
if (fs.existsSync(privPath) && !process.argv.includes('--force')) {
  console.error(
    'Já existe tools/private-key.pem. Use --force para sobrescrever (invalida licenças emitidas).'
  );
  process.exit(1);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

fs.writeFileSync(privPath, privPem, 'utf8');

console.log('Par de chaves gerado.');
console.log('Privada salva em:', privPath, '(NÃO compartilhe / NÃO versione)');
console.log('\nCole esta chave PÚBLICA em src/main/license.js (PUBLIC_KEY_B64):\n');
console.log(pubB64);
