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
    const token = this.createToken(host, port);
    await this.start();
    return `ws://127.0.0.1:${this.port}/?token=${token}`;
  }

  /**
   * Registra uma sessão de uso único e devolve só o token (não precisa do
   * servidor local: o acesso pelo navegador usa o WebSocket do servidor web e
   * liga com `attach`). Valida host e porta, como createSession.
   */
  createToken(host, port) {
    const h = String(host ?? '').trim();
    if (!validHost(h)) throw new Error('host inválido');
    const p = port === undefined || port === null || port === '' ? 5900 : port;
    if (!validPort(p)) throw new Error('porta inválida');

    const token = crypto.randomBytes(16).toString('hex');
    this.sessions.set(token, { host: h, port: Number(p) });
    this._ttlTimers.set(
      token,
      setTimeout(() => this._dropToken(token), TOKEN_TTL_MS)
    );
    return token;
  }

  _onConnection(ws, req) {
    let token = null;
    try {
      token = new URL(req.url, 'http://127.0.0.1').searchParams.get('token');
    } catch (_) {
      /* */
    }
    this.attach(ws, token);
  }

  /** Liga um WebSocket já aceito ao servidor VNC da sessão (token de uso único). */
  attach(ws, token) {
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

/**
 * Sonda passiva de um servidor VNC: conecta, lê o banner RFB e os tipos de
 * segurança e fecha. NÃO tenta senha (portanto não conta como login errado no
 * servidor). Serve para explicar POR QUE uma conexão falhou. Resultado:
 *   { ok:false, stage:'tcp',      error:'timeout'|'ECONNREFUSED'|... }  não chegou ao servidor
 *   { ok:false, stage:'banner',   error:'not-rfb'|'timeout'|'closed' }   a porta não fala VNC
 *   { ok:false, stage:'security', reason:'...' }                         o servidor RECUSOU a conexão
 *   { ok:true,  stage:'security', tipos:[2,16], precisaSenha:true }      o servidor aceita conexões
 */
function probeVnc(host, port, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let done = false;
    let conectou = false;
    let etapa = 'banner';
    let menor = 8;
    let buf = Buffer.alloc(0);
    const sock = net.connect({ host, port, timeout: timeoutMs });
    const fim = (r) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch (_) {}
      resolve(r);
    };
    const estagio = () => (!conectou ? 'tcp' : etapa === 'banner' ? 'banner' : 'security');

    // Lê "tamanho(4) + texto" com o motivo da recusa; false = ainda faltam bytes.
    const lerMotivo = (b) => {
      if (b.length < 4) return false;
      const len = b.readUInt32BE(0);
      if (b.length < 4 + len) return false;
      fim({ ok: false, stage: 'security', reason: b.slice(4, 4 + len).toString('utf8') });
      return true;
    };

    sock.on('connect', () => {
      conectou = true;
    });
    sock.on('timeout', () => fim({ ok: false, stage: estagio(), error: 'timeout' }));
    sock.on('error', (e) =>
      fim({
        ok: false,
        stage: estagio(),
        error: /** @type {NodeJS.ErrnoException} */ (e).code || e.message
      })
    );
    sock.on('close', () => fim({ ok: false, stage: estagio(), error: 'closed' }));
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (etapa === 'banner') {
        if (buf.length < 12) return;
        const m = /^RFB (\d{3})\.(\d{3})\n/.exec(buf.slice(0, 12).toString('latin1'));
        if (!m) return fim({ ok: false, stage: 'banner', error: 'not-rfb' });
        menor = Number(m[2]);
        buf = buf.slice(12);
        sock.write(menor < 7 ? 'RFB 003.003\n' : 'RFB 003.008\n');
        etapa = 'seguranca';
      }
      if (etapa !== 'seguranca') return;
      if (menor < 7) {
        // protocolo 3.3: um único tipo de 4 bytes
        if (buf.length < 4) return;
        const tipo = buf.readUInt32BE(0);
        if (tipo === 0) {
          lerMotivo(buf.slice(4));
          return;
        }
        return fim({ ok: true, stage: 'security', tipos: [tipo], precisaSenha: tipo === 2 });
      }
      if (buf.length < 1) return; // 3.7/3.8: quantidade + lista de tipos
      const n = buf[0];
      if (n === 0) {
        lerMotivo(buf.slice(1));
        return;
      }
      if (buf.length < 1 + n) return;
      const tipos = [...buf.slice(1, 1 + n)];
      fim({ ok: true, stage: 'security', tipos, precisaSenha: tipos.includes(2) });
    });
  });
}

module.exports = { VncBridge, probeVnc };
