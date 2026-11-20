'use strict';

/**
 * Ponte VNC: TCP (servidor VNC, porta 5900) <-> WebSocket (noVNC no renderer).
 *
 * O navegador não faz TCP puro, só WebSocket; o servidor VNC fala RFB sobre TCP.
 * Esta ponte roda no processo principal (Node) e liga os dois:
 *   1. renderer pede `createSession(host, port)` -> recebe uma URL ws://127.0.0.1:<porta>/?token=…
 *   2. o noVNC conecta nessa URL; a ponte abre o TCP para host:port e repassa bytes nos dois sentidos.
 *
 * Segurança: escuta só em 127.0.0.1, token aleatório de uso único com validade curta.
 */

const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { validHost, validPort } = require('./validHost');

const TOKEN_TTL_MS = 30000;

class VncBridge {
  constructor() {
    this.server = null;
    this.wss = null;
    this.port = null;
    this.sessions = new Map(); // token -> { host, port }
    this._ttlTimers = new Map(); // token -> timer de expiração
    this.live = new Set(); // conexões em curso -> { ws, tcp }, p/ derrubar no stop()
  }

  start() {
    if (this.server) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      this.server = http.createServer();
      this.wss = new WebSocketServer({ server: this.server });
      this.wss.on('connection', (ws, req) => this._onConnection(ws, req));
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address(); // string só em socket unix; aqui é sempre TCP
        this.port = typeof addr === 'object' && addr ? addr.port : null;
        resolve(this.port);
      });
    });
  }

  /**
   * Registra uma sessão e devolve a URL WebSocket para o noVNC.
   *
   * Valida host e porta ANTES de subir o servidor: sem isto a ponte abria um
   * túnel TCP para QUALQUER destino que lhe pedissem — incluindo endereços
   * fora da rede do hospital — bastando um device com host adulterado (o
   * inventário é importável de arquivo, ver db:import).
   */
  async createSession(host, port) {
    const h = String(host ?? '').trim();
    if (!validHost(h)) throw new Error('host inválido');
    const p = port === undefined || port === null || port === '' ? 5900 : port;
    if (!validPort(p)) throw new Error('porta inválida');

    await this.start();
    const token = crypto.randomBytes(16).toString('hex');
    this.sessions.set(token, { host: h, port: Number(p) });
    this._ttlTimers.set(
      token,
      setTimeout(() => this._dropToken(token), TOKEN_TTL_MS)
    );
    return `ws://127.0.0.1:${this.port}/?token=${token}`;
  }

  _onConnection(ws, req) {
    let token = null;
    try {
      token = new URL(req.url, 'http://127.0.0.1').searchParams.get('token');
    } catch (_) {
      /* */
    }
    const sess = token && this.sessions.get(token);
    if (!sess) {
      try {
        ws.close();
      } catch (_) {}
      return;
    }
    this._dropToken(token); // uso único

    const tcp = net.connect(sess.port, sess.host);
    const conn = { ws, tcp };
    this.live.add(conn);
    let open = true;
    const closeAll = () => {
      if (!open) return;
      open = false;
      this.live.delete(conn);
      try {
        tcp.destroy();
      } catch (_) {}
      try {
        ws.close();
      } catch (_) {}
    };

    tcp.on('data', (d) => {
      if (ws.readyState === ws.OPEN) ws.send(d);
    });
    tcp.on('close', closeAll);
    tcp.on('error', closeAll);

    ws.on('message', (data) => {
      if (!tcp.destroyed) tcp.write(data);
    });
    ws.on('close', closeAll);
    ws.on('error', closeAll);
  }

  // Remove o token e cancela o timer de expiração (não deixa timers pendurados).
  _dropToken(token) {
    clearTimeout(this._ttlTimers.get(token));
    this._ttlTimers.delete(token);
    this.sessions.delete(token);
  }

  stop() {
    this._ttlTimers.forEach((t) => clearTimeout(t));
    this._ttlTimers.clear();
    this.sessions.clear();
    // Derruba os túneis em curso. wss.close()/server.close() só param de
    // ACEITAR conexões novas — as já estabelecidas seguiriam vivas, mantendo
    // socket TCP aberto contra a máquina remota depois de fechar a janela.
    for (const { ws, tcp } of this.live) {
      try {
        tcp.destroy();
      } catch (_) {}
      try {
        ws.close();
      } catch (_) {}
    }
    this.live.clear();
    if (this.wss) {
      try {
        this.wss.close();
      } catch (_) {}
      this.wss = null;
    }
    if (this.server) {
      try {
        this.server.close();
      } catch (_) {}
      this.server = null;
    }
    this.port = null;
  }
}

module.exports = { VncBridge };
