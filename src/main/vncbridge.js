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

const TOKEN_TTL_MS = 30000;

class VncBridge {
  constructor() {
    this.server = null;
    this.wss = null;
    this.port = null;
    this.sessions = new Map(); // token -> { host, port }
  }

  start() {
    if (this.server) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      this.server = http.createServer();
      this.wss = new WebSocketServer({ server: this.server });
      this.wss.on('connection', (ws, req) => this._onConnection(ws, req));
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve(this.port);
      });
    });
  }

  /** Registra uma sessão e devolve a URL WebSocket para o noVNC. */
  async createSession(host, port) {
    await this.start();
    const token = crypto.randomBytes(16).toString('hex');
    this.sessions.set(token, { host: String(host).trim(), port: Number(port) || 5900 });
    setTimeout(() => this.sessions.delete(token), TOKEN_TTL_MS);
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
    this.sessions.delete(token); // uso único

    const tcp = net.connect(sess.port, sess.host);
    let open = true;
    const closeAll = () => {
      if (!open) return;
      open = false;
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

  stop() {
    this.sessions.clear();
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
