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
    this.status = 'disconnected'; // disconnected | connecting | qr | connected
    this.qr = null;
    this.lastError = null;
    this._starting = false;       // trava só durante o setup assíncrono
    this._manualLogout = false;
    this._reconnectTimer = null;
  }

  getStatus() { return { status: this.status, qr: this.qr, error: this.lastError }; }
  _emit() { try { this.onEvent(this.getStatus()); } catch (_) {} }
  isPaired() { return fs.existsSync(path.join(this.authDir, 'creds.json')); }

  _clearReconnect() {
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
  }

  _teardown() {
    if (this.sock) {
      try { this.sock.ev.removeAllListeners(); } catch (_) {}
      try { this.sock.end(); } catch (_) {}
    }
    this.sock = null;
  }

  async start() {
    if (this.status === 'connected') { this._emit(); return; }
    if (this._starting) {
      // Setup anterior travado (ex.: timeout de rede) — libera para nova tentativa
      this._starting = false;
      this._teardown();
    }
    this._starting = true;
    this._manualLogout = false;
    this._clearReconnect();
    this._teardown();                       // derruba socket anterior, se houver

    this.status = 'connecting'; this.qr = null; this._emit();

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
        if (this.sock !== mySock) return;   // ignora eventos de socket obsoleto
        const { connection, lastDisconnect, qr } = u;
        if (qr) { this.qr = qr; this.status = 'qr'; this._emit(); }
        if (connection === 'open') {
          this.status = 'connected'; this.qr = null; this._emit();
        } else if (connection === 'close') {
          const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
            ? lastDisconnect.error.output.statusCode : null;
          const loggedOut = code === DisconnectReason.loggedOut;
          const errMsg = lastDisconnect && lastDisconnect.error && lastDisconnect.error.message;
          if (errMsg) { this.lastError = `Conexão fechada: ${errMsg} (código ${code})`; console.error('[WhatsApp] close:', this.lastError); }
          this.status = 'disconnected'; this.qr = null;
          this.sock = null;
          this._emit();
          if (loggedOut) {
            try { fs.rmSync(this.authDir, { recursive: true, force: true }); } catch (_) {}
          } else if (!this._manualLogout) {
            this._clearReconnect();
            this._reconnectTimer = setTimeout(() => {
              if (!this._manualLogout && this.status !== 'connected') this.start().catch(() => {});
            }, 3000);
          }
        }
      });

      this._starting = false; // setup concluído (socket criado e ouvindo)
    } catch (e) {
      this._starting = false;
      this.lastError = e.message || String(e);
      console.error('[WhatsApp] start() threw:', e.message, e.stack);
      this.status = 'disconnected'; this.qr = null; this._emit();
      throw e;
    }
  }

  async sendText(number, text) {
    if (this.status !== 'connected' || !this.sock) throw new Error('WhatsApp não conectado');
    const jid = jidFromNumber(number);
    if (!jid) throw new Error('número do destinatário inválido');
    // Em rede instável, sendMessage pode pendurar (entrega a msg mas não resolve).
    // Limitamos a espera para não bloquear o renderer indefinidamente.
    await Promise.race([
      this.sock.sendMessage(jid, { text: String(text) }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout no envio')), 12000))
    ]);
    return { ok: true };
  }

  async logout() {
    this._manualLogout = true;
    this._clearReconnect();
    this._starting = false;
    const s = this.sock;
    this.sock = null;                          // desliga antes (ignora eventos do antigo)
    try { if (s) s.ev.removeAllListeners(); } catch (_) {}
    try { if (s) await s.logout(); } catch (_) {}
    try { if (s) s.end(); } catch (_) {}
    try { fs.rmSync(this.authDir, { recursive: true, force: true }); } catch (_) {}
    this.status = 'disconnected'; this.qr = null; this._emit();
    return { ok: true };
  }

  stop() { this._clearReconnect(); this._teardown(); }
}

module.exports = { WhatsAppBot };
