'use strict';

/**
 * Bot de WhatsApp (Baileys) — conecta uma vez via QR (login de aparelho) e
 * fica logado, enviando mensagens programaticamente (pedidos de toner/reparo).
 *
 * Baileys é um ES Module → carregado via import() dinâmico (o Node do Electron
 * não aceita require() de ESM). Estado salvo em disco (authDir) → reconecta
 * sozinho. O app NUNCA exibe conversas — só envia.
 *
 * Robustez: cada socket tem identidade (eventos de socket obsoleto são
 * ignorados); a conexão anterior é derrubada antes de abrir outra; e o
 * religamento automático é cancelável (importante ao trocar de usuário).
 */

const fs = require('fs');
const path = require('path');
const pino = require('pino');
const logger = require('./logger');

let _bail = null;
async function getBaileys() {
  if (!_bail) _bail = await import('@whiskeysockets/baileys');
  return _bail;
}

function jidFromNumber(num) {
  let d = String(num || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length <= 11) d = '55' + d; // DDI Brasil
  return d + '@s.whatsapp.net';
}

class WhatsAppBot {
  constructor(authDir, onEvent) {
    this.authDir = authDir;
    this.onEvent = onEvent || (() => {});
    this.sock = null;
    this.status = 'disconnected'; // disconnected | connecting | qr | pairing | connected
    this.qr = null;
    this.pairingCode = null; // código de 8 dígitos (alternativa ao QR, p/ iPhone)
    this._pairPhone = null; // número a emparelhar por código (digits c/ DDI)
    this.lastError = null;
    this._starting = false; // trava só durante o setup assíncrono
    this._manualLogout = false;
    this._reconnectTimer = null;
    this._reconnectAttempts = 0; // p/ recuo progressivo (evita religar a cada 3s p/ sempre)
  }

  getStatus() {
    return {
      status: this.status,
      qr: this.qr,
      pairingCode: this.pairingCode,
      error: this.lastError
    };
  }
  _emit() {
    try {
      this.onEvent(this.getStatus());
    } catch (_) {}
  }
  isPaired() {
    return fs.existsSync(path.join(this.authDir, 'creds.json'));
  }

  _clearReconnect() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  _teardown() {
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners();
      } catch (_) {}
      try {
        this.sock.end();
      } catch (_) {}
    }
    this.sock = null;
  }

  async start() {
    if (this.status === 'connected') {
      this._emit();
      return;
    }
    if (this._starting) {
      // Setup anterior travado (ex.: timeout de rede) — libera para nova tentativa
      this._starting = false;
      this._teardown();
    }
    this._starting = true;
    this._manualLogout = false;
    this._clearReconnect();
    this._teardown(); // derruba socket anterior, se houver

    this.status = 'connecting';
    this.qr = null;
    this._emit();

    try {
      const B = await getBaileys();
      const makeWASocket = B.default || B.makeWASocket;
      const { useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason } = B;

      fs.mkdirSync(this.authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      let version;
      try {
        const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000));
        version = (await Promise.race([fetchLatestBaileysVersion(), timeout])).version;
      } catch (_) {}

      const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['CentralTI', 'Chrome', '1.0']
      });
      this.sock = sock;
      const mySock = sock; // identidade deste socket

      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('connection.update', (u) => {
        if (this.sock !== mySock) return; // ignora eventos de socket obsoleto
        const { connection, lastDisconnect, qr } = u;
        // Em modo "código de número" ignoramos o QR (senão a UI saltava p/ o QR).
        if (qr && !this._pairPhone) {
          this.qr = qr;
          this.status = 'qr';
          this._emit();
        }
        if (connection === 'open') {
          this.status = 'connected';
          this.qr = null;
          this.pairingCode = null;
          this._pairPhone = null;
          this._reconnectAttempts = 0;
          this._emit();
        } else if (connection === 'close') {
          const code =
            lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
              ? lastDisconnect.error.output.statusCode
              : null;
          const loggedOut = code === DisconnectReason.loggedOut;
          const errMsg = lastDisconnect && lastDisconnect.error && lastDisconnect.error.message;
          if (errMsg) {
            this.lastError = `Conexão fechada: ${errMsg} (código ${code})`;
            logger.warn('[WhatsApp] close:', this.lastError);
          }
          this.status = 'disconnected';
          this.qr = null;
          this.sock = null;
          this._emit();
          if (loggedOut) {
            try {
              fs.rmSync(this.authDir, { recursive: true, force: true });
            } catch (_) {}
          } else if (!this._manualLogout) {
            this._clearReconnect();
            // Recuo progressivo: 3s, 6s, 12s… até ao máximo de 60s. Evita martelar
            // a rede/log quando o WhatsApp está inalcançável (ex.: ENOTFOUND).
            const backoff = Math.min(3000 * Math.pow(2, this._reconnectAttempts), 60000);
            this._reconnectAttempts++;
            this._reconnectTimer = setTimeout(() => {
              if (!this._manualLogout && this.status !== 'connected') this.start().catch(() => {});
            }, backoff);
          }
        }
      });

      // Modo "código de número" (alternativa ao QR, útil p/ iPhone): pede o código
      // de emparelhamento. Só funciona se ainda não registado; um pequeno atraso
      // deixa o socket estabilizar antes do pedido.
      if (this._pairPhone && !state.creds.registered) {
        setTimeout(async () => {
          if (this.sock !== mySock) return;
          try {
            const code = await mySock.requestPairingCode(this._pairPhone);
            this.pairingCode = code;
            this.status = 'pairing';
            this.lastError = null;
            this._emit();
          } catch (e) {
            this.lastError = 'Falha ao gerar código: ' + (e.message || String(e));
            this._emit();
          }
        }, 2500);
      }

      this._starting = false; // setup concluído (socket criado e ouvindo)
    } catch (e) {
      this._starting = false;
      this.lastError = e.message || String(e);
      logger.error('[WhatsApp] start() threw:', e.message, e.stack);
      this.status = 'disconnected';
      this.qr = null;
      this._emit();
      throw e;
    }
  }

  // Liga por QR (limpa qualquer modo de código pendente).
  async connectQr() {
    this._pairPhone = null;
    this.pairingCode = null;
    this._reconnectAttempts = 0;
    return this.start();
  }

  // Liga por código de número (alternativa ao QR — útil quando o QR falha no iPhone).
  // number: dígitos com ou sem DDI; assume Brasil (55) se faltar.
  async connectWithCode(number) {
    let d = String(number || '').replace(/\D/g, '');
    if (!d) return { ok: false, error: 'número inválido' };
    if (d.length <= 11) d = '55' + d; // DDI Brasil
    this._pairPhone = d;
    this.pairingCode = null;
    this._reconnectAttempts = 0;
    try {
      await this.start();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  }

  async sendText(number, text) {
    if (this.status !== 'connected' || !this.sock) throw new Error('WhatsApp não conectado');
    const jid = jidFromNumber(number);
    if (!jid) throw new Error('número do destinatário inválido');
    // Em rede instável, sendMessage pode pendurar (entrega a msg mas não resolve).
    // Limitamos a espera para não bloquear o renderer indefinidamente.
    let timer = null;
    try {
      await Promise.race([
        this.sock.sendMessage(jid, { text: String(text) }),
        new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Error('timeout no envio')), 12000);
        })
      ]);
    } finally {
      clearTimeout(timer); // não deixa o timer pendurado após o envio concluir
    }
    return { ok: true };
  }

  async logout() {
    this._manualLogout = true;
    this._clearReconnect();
    this._starting = false;
    const s = this.sock;
    this.sock = null; // desliga antes (ignora eventos do antigo)
    try {
      if (s) s.ev.removeAllListeners();
    } catch (_) {}
    try {
      if (s) await s.logout();
    } catch (_) {}
    try {
      if (s) s.end();
    } catch (_) {}
    try {
      fs.rmSync(this.authDir, { recursive: true, force: true });
    } catch (_) {}
    this.status = 'disconnected';
    this.qr = null;
    this.pairingCode = null;
    this._pairPhone = null;
    this._emit();
    return { ok: true };
  }

  stop() {
    this._clearReconnect();
    this._teardown();
  }
}

module.exports = { WhatsAppBot };
