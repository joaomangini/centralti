'use strict';

/**
 * Validação de hostname/IP usada em TODO ponto que entrega o host a um
 * recurso do sistema: shutdown.exe / msg.exe (actions.js), a sessão CIM do
 * PowerShell (monitor.js) e o destino TCP da ponte VNC (vncbridge.js).
 *
 * Aceita apenas letra/dígito no início, seguido de letras, dígitos, ponto,
 * hífen e sublinhado. Isso barra de uma vez:
 *   - injeção de argumento: "--server", "/f" (host que vira opção do comando)
 *   - metacaracteres de shell: ; | & ` $ ( ) — mesmo usando spawn com array
 *   - aspas que quebrariam a string PowerShell interpolada no monitor
 *   - espaços/quebras no MEIO do host (nas bordas, o trim resolve antes)
 *
 * Estava duplicado em actions.js e monitor.js; unificado aqui para não haver
 * risco de as cópias divergirem — é uma fronteira de segurança.
 */
function validHost(h) {
  return typeof h === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.\-_]{0,253}$/.test(h.trim());
}

/** Porta TCP válida (1–65535). Aceita número ou string numérica. */
function validPort(p) {
  const n = Number(p);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

module.exports = { validHost, validPort };
