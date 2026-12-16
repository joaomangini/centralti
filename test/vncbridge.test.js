'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const WebSocket = require('ws');

const { VncBridge } = require('../src/main/vncbridge');

// Limite só para não travar a suíte; folgado para runner lento (CI Windows).
const LIMITE_MS = 15000;

test('createSession: rejeita host que não é hostname/IP válido', async () => {
  const b = new VncBridge();
  try {
    await assert.rejects(() => b.createSession('host; calc', 5900), /host inválido/);
    await assert.rejects(() => b.createSession('--server', 5900), /host inválido/);
    await assert.rejects(() => b.createSession('', 5900), /host inválido/);
    await assert.rejects(() => b.createSession(null, 5900), /host inválido/);
    // não deve nem ter subido o servidor para entrada inválida
    assert.equal(b.port, null);
  } finally {
    b.stop();
  }
});

test('createSession: rejeita porta fora de faixa', async () => {
  const b = new VncBridge();
  try {
    await assert.rejects(() => b.createSession('10.0.0.5', 0), /porta inválida/);
    await assert.rejects(() => b.createSession('10.0.0.5', 70000), /porta inválida/);
    await assert.rejects(() => b.createSession('10.0.0.5', 'abc'), /porta inválida/);
  } finally {
    b.stop();
  }
});

test('createSession: host válido devolve URL local com token', async () => {
  const b = new VncBridge();
  try {
    const url = await b.createSession('10.0.0.5', 5900);
    assert.match(url, /^ws:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]{32}$/);
  } finally {
    b.stop();
  }
});

test('createSession: porta omitida cai no padrão 5900', async () => {
  const b = new VncBridge();
  try {
    const url = await b.createSession('10.0.0.5');
    const token = new URL(url).searchParams.get('token');
    assert.equal(b.sessions.get(token).port, 5900);
  } finally {
    b.stop();
  }
});

test('conexão sem token válido é recusada', async () => {
  const b = new VncBridge();
  try {
    const port = await b.start();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=inventado`);
    const fechou = await new Promise((r) => {
      const limite = setTimeout(() => r(false), LIMITE_MS);
      const fim = () => {
        clearTimeout(limite);
        r(true);
      };
      ws.on('close', fim);
      ws.on('error', fim);
    });
    assert.equal(fechou, true);
  } finally {
    b.stop();
  }
});

test('stop(): derruba o túnel TCP em curso (não deixa socket aberto na máquina remota)', async () => {
  // servidor TCP fingindo ser o servidor VNC da máquina remota
  const fakeVnc = net.createServer();
  await new Promise((r) => fakeVnc.listen(0, '127.0.0.1', () => r(undefined)));
  const addr = fakeVnc.address();
  const vncPort = typeof addr === 'object' && addr ? addr.port : 0;

  /** @type {Promise<import('node:net').Socket>} */
  const conexaoNoAlvo = new Promise((r) => fakeVnc.once('connection', r));

  const b = new VncBridge();
  const url = await b.createSession('127.0.0.1', vncPort);
  const ws = new WebSocket(url);
  await new Promise((r) => ws.on('open', r));

  const socketRemoto = await conexaoNoAlvo;
  assert.equal(socketRemoto.destroyed, false, 'túnel deveria estar aberto antes do stop()');

  /** @type {NodeJS.Timeout | undefined} */
  let limite;
  const morreu = new Promise((r) =>
    socketRemoto.on('close', () => {
      clearTimeout(limite);
      r(true);
    })
  );
  const expirou = new Promise((r) => {
    limite = setTimeout(() => r(false), LIMITE_MS);
  });
  b.stop();

  const fechouNoAlvo = await Promise.race([morreu, expirou]);
  clearTimeout(limite);
  assert.equal(fechouNoAlvo, true, 'stop() deveria fechar a conexão TCP contra a máquina remota');

  await new Promise((r) => fakeVnc.close(r));
});
