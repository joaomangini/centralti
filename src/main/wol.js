'use strict';

/**
 * Wake-on-LAN — liga uma máquina desligada pela rede.
 *
 * Completa o conjunto de ações remotas: já havia reiniciar, desligar, abortar e
 * mensagem, todas exigindo a máquina LIGADA. Faltava justamente o contrário.
 *
 * Como funciona: envia o "magic packet" — 6 bytes 0xFF seguidos do endereço MAC
 * repetido 16 vezes (102 bytes) — por UDP em broadcast. A placa de rede da
 * máquina alvo fica a ouvir mesmo com o PC desligado e liga-o ao reconhecer o
 * seu próprio MAC.
 *
 * Requisitos no alvo (nada disto é software; é BIOS/Windows):
 *   - "Wake on LAN" ligado na BIOS/UEFI
 *   - na placa de rede: "Permitir que este dispositivo desperte o computador"
 *   - desligamento normal (WoL não funciona depois de falta de energia)
 *   - cabo: por Wi-Fi raramente funciona
 *
 * Limite de rede: broadcast não atravessa routers. Numa rede segmentada por
 * setor (comum em hospital), o pacote só chega a quem está na mesma sub-rede do
 * PC que roda o CentralTI, a não ser que o switch tenha "directed broadcast".
 */

const dgram = require('dgram');

// Portas habituais de WoL. Mandamos nas duas porque o que "escuta" é a placa de
// rede, e diferentes fabricantes/BIOS reagem a uma ou a outra.
const PORTAS = [9, 7];

/** Aceita AA:BB:CC:DD:EE:FF, AA-BB-..., aabb.ccdd.eeff ou 12 hexadecimais seguidos. */
function normalizeMac(mac) {
  const hex = String(mac || '')
    .replace(/[^0-9a-fA-F]/g, '')
    .toUpperCase();
  if (hex.length !== 12) return null;
  return hex.match(/.{2}/g).join(':');
}

function isValidMac(mac) {
  return normalizeMac(mac) !== null;
}

/** Monta os 102 bytes do magic packet. */
function magicPacket(mac) {
  const norm = normalizeMac(mac);
  if (!norm) throw new Error('MAC inválido');
  const bytes = Buffer.from(norm.replace(/:/g, ''), 'hex');
  const pacote = Buffer.alloc(6 + 16 * 6, 0xff); // os 6 primeiros já ficam 0xFF
  for (let i = 0; i < 16; i++) bytes.copy(pacote, 6 + i * 6);
  return pacote;
}

/**
 * Envia o magic packet.
 * @param {string} mac
 * @param {{ broadcast?: string, ports?: number[] }} [opts] endereço de broadcast
 *   (padrão 255.255.255.255) e portas de destino (padrão PORTAS: 9 e 7)
 * @returns {Promise<{ok: boolean, mac?: string, error?: string}>}
 */
function wake(mac, opts = {}) {
  return new Promise((resolve) => {
    let pacote;
    try {
      pacote = magicPacket(mac);
    } catch (e) {
      return resolve({ ok: false, error: e.message });
    }
    const destino = opts.broadcast || '255.255.255.255';
    const portas = Array.isArray(opts.ports) && opts.ports.length ? opts.ports : PORTAS;
    const socket = dgram.createSocket('udp4');
    let terminou = false;

    const fim = (r) => {
      if (terminou) return;
      terminou = true;
      try {
        socket.close();
      } catch (_) {}
      resolve(r);
    };

    // Rede de segurança: se o socket pendurar, não deixa a Promise presa
    // (o renderer ficaria com o botão travado para sempre).
    const guarda = setTimeout(() => fim({ ok: false, error: 'timeout ao enviar' }), 4000);

    socket.on('error', (e) => {
      clearTimeout(guarda);
      fim({ ok: false, error: e.message });
    });

    socket.bind(() => {
      try {
        socket.setBroadcast(true);
      } catch (e) {
        clearTimeout(guarda);
        return fim({ ok: false, error: e.message });
      }
      let pendentes = portas.length;
      let ultimoErro = null;
      portas.forEach((porta) => {
        socket.send(pacote, 0, pacote.length, porta, destino, (err) => {
          if (err) ultimoErro = err;
          if (--pendentes === 0) {
            clearTimeout(guarda);
            fim(
              ultimoErro
                ? { ok: false, error: ultimoErro.message }
                : { ok: true, mac: normalizeMac(mac) }
            );
          }
        });
      });
    });
  });
}

module.exports = { wake, magicPacket, normalizeMac, isValidMac, PORTAS };
