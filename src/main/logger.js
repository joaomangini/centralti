'use strict';

/**
 * Log do processo principal — um só, para toda a aplicação.
 *
 * Porquê um singleton e não injeção de dependência: módulos de baixo nível
 * (store.js, vncCrypto.js, whatsappBot.js) precisam registar erros e não
 * recebem — nem deveriam receber — o contexto da app. Antes usavam
 * console.error, que num app EMPACOTADO não vai a lado nenhum: não há consola.
 * Ou seja, erros importantes (incluindo "banco corrompido") eram perdidos
 * justamente na máquina do cliente, onde mais fazem falta.
 *
 * Porquê texto legível e não pino/JSON: quem lê este ficheiro é uma pessoa, no
 * Bloco de Notas de um PC do hospital, a investigar um problema. JSON por linha
 * serve para agregadores de log, que aqui não existem. O pino continua a ser
 * usado pelo Baileys, onde faz sentido.
 *
 * Rotação: ao passar de 1 MB vira .old (mantém 1 geração) — nunca cresce sem limite.
 */

const fs = require('fs');
const path = require('path');

const LOG_MAX = 1024 * 1024;
const NIVEIS = { debug: 10, info: 20, warn: 30, error: 40 };

let _file = null;
let _size = null;
let _min = NIVEIS.info;

/**
 * Liga o log ao disco. Antes disto (ou se falhar), só escreve no stdout —
 * útil em `npm run dev`, inofensivo no app empacotado.
 * @param {string} userDataDir
 * @param {{ level?: 'debug'|'info'|'warn'|'error' }} [opts]
 */
function init(userDataDir, opts = {}) {
  _file = path.join(userDataDir, 'centralti.log');
  _size = null;
  setLevel(opts.level || 'info');
}

function setLevel(level) {
  _min = NIVEIS[level] ?? NIVEIS.info;
}

function _escrever(nivel, args) {
  if (NIVEIS[nivel] < _min) return;
  const linha = `[${new Date().toISOString()}] ${nivel.toUpperCase().padEnd(5)} ${args
    .map((a) => (a instanceof Error ? a.stack || a.message : String(a)))
    .join(' ')}\n`;

  // stdout continua a receber tudo (visível em desenvolvimento)
  process.stdout.write(linha);

  if (!_file) return;
  try {
    if (_size === null) {
      try {
        _size = fs.statSync(_file).size;
      } catch (_) {
        _size = 0;
      }
    }
    if (_size > LOG_MAX) {
      try {
        fs.rmSync(_file + '.old', { force: true });
        fs.renameSync(_file, _file + '.old');
      } catch (_) {}
      _size = 0;
    }
    fs.appendFileSync(_file, linha);
    _size += linha.length;
  } catch (_) {
    /* log não pode derrubar a app */
  }
}

const debug = (...a) => _escrever('debug', a);
const info = (...a) => _escrever('info', a);
const warn = (...a) => _escrever('warn', a);
const error = (...a) => _escrever('error', a);

module.exports = { init, setLevel, debug, info, warn, error, logPath: () => _file };
