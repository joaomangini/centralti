'use strict';

/**
 * Operadores e login por PIN — para saber QUEM fez cada ação.
 *
 * Problema que resolve: o CentralTI corre num PC partilhado do hospital, com
 * qualquer utilizador Windows logado. O histórico registava O QUE foi feito
 * ("Reiniciar PC-UTI-05") mas nunca QUEM. Numa ação que derruba uma máquina de
 * UTI, isso importa.
 *
 * OPT-IN de propósito: enquanto não houver nenhum operador cadastrado, a app
 * funciona exatamente como hoje, sem pedir PIN. O login só passa a ser exigido
 * depois de alguém cadastrar o primeiro operador — assim nenhuma instalação
 * existente fica trancada por causa de uma atualização.
 *
 * Sobre a força do PIN: 4-6 dígitos são fracos contra quem tenha o ficheiro de
 * dados e tempo. Isto não é uma barreira criptográfica contra um atacante
 * determinado — é responsabilização entre colegas de trabalho, como o crachá na
 * porta. Ainda assim o PIN é guardado com scrypt e sal por operador (nunca em
 * texto), e há limite de tentativas, para que um PIN não seja legível por quem
 * abrir o centralti-data.json.
 */

const crypto = require('crypto');

const SCRYPT_KEYLEN = 32;
// N=16384 leva ~50-100 ms por tentativa: imperceptível para quem digita o PIN
// certo, e torna a força bruta offline (10 mil PINs de 4 dígitos) bem mais cara.
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };

const MAX_TENTATIVAS = 5;
const BLOQUEIO_MS = 60 * 1000;

/** @param {string} pin @param {string} [salt] */
function hashPin(pin, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), s, SCRYPT_KEYLEN, SCRYPT_OPTS).toString('hex');
  return { salt: s, hash };
}

/** Comparação em tempo constante — não vaza o PIN pelo tempo de resposta. */
function verifyPin(pin, salt, hashEsperado) {
  if (!pin || !salt || !hashEsperado) return false;
  let calculado;
  try {
    calculado = crypto.scryptSync(String(pin), salt, SCRYPT_KEYLEN, SCRYPT_OPTS);
  } catch (_) {
    return false;
  }
  const esperado = Buffer.from(String(hashEsperado), 'hex');
  if (calculado.length !== esperado.length) return false;
  return crypto.timingSafeEqual(calculado, esperado);
}

function validarPin(pin) {
  const p = String(pin || '');
  if (!/^\d{4,8}$/.test(p)) return 'O PIN deve ter de 4 a 8 dígitos.';
  if (/^(\d)\1+$/.test(p)) return 'Evite um PIN com todos os dígitos iguais.';
  return null;
}

/** Cria o registo de um operador (o PIN nunca é guardado em texto). */
function criarOperador(nome, pin) {
  const n = String(nome || '').trim();
  if (!n) throw new Error('Informe o nome do operador.');
  const erro = validarPin(pin);
  if (erro) throw new Error(erro);
  const { salt, hash } = hashPin(pin);
  return {
    id: crypto.randomUUID(),
    nome: n,
    salt,
    hash,
    criadoEm: new Date().toISOString()
  };
}

/**
 * Sessão de autenticação. Vive só em memória: fechar a app faz logout, o que é
 * o comportamento certo num PC partilhado.
 */
function createAuth(getOperadores) {
  let atual = null;
  let falhas = 0;
  let bloqueadoAte = 0;

  /** True se ninguém foi cadastrado ainda — nesse caso não se pede login. */
  const semOperadores = () => (getOperadores() || []).length === 0;

  function status() {
    return {
      exigeLogin: !semOperadores(),
      autenticado: semOperadores() || !!atual,
      operador: atual ? { id: atual.id, nome: atual.nome } : null,
      bloqueadoPorMs: Math.max(0, bloqueadoAte - Date.now())
    };
  }

  function login(pin) {
    const restante = bloqueadoAte - Date.now();
    if (restante > 0) {
      return { ok: false, error: `Muitas tentativas. Aguarde ${Math.ceil(restante / 1000)}s.` };
    }
    const op = (getOperadores() || []).find((o) => verifyPin(pin, o.salt, o.hash));
    if (!op) {
      falhas++;
      if (falhas >= MAX_TENTATIVAS) {
        bloqueadoAte = Date.now() + BLOQUEIO_MS;
        falhas = 0;
        return { ok: false, error: 'Muitas tentativas erradas. Aguarde 1 minuto.' };
      }
      return { ok: false, error: 'PIN não confere.' };
    }
    falhas = 0;
    atual = op;
    return { ok: true, operador: { id: op.id, nome: op.nome } };
  }

  function logout() {
    atual = null;
    return { ok: true };
  }

  /** Nome para carimbar no histórico. */
  function autorAtual() {
    return atual ? atual.nome : null;
  }

  return { status, login, logout, autorAtual };
}

module.exports = {
  hashPin,
  verifyPin,
  validarPin,
  criarOperador,
  createAuth,
  MAX_TENTATIVAS,
  BLOQUEIO_MS
};
