'use strict';

/**
 * Atualização automática do CentralTI.
 *
 * Problema que resolve: hoje cada correção obriga a ir de máquina em máquina no
 * hospital com o instalador na mão. Com isto, o app verifica sozinho se há
 * versão nova, baixa em segundo plano e instala ao fechar.
 *
 * ONDE FICAM AS ATUALIZAÇÕES (decisão pendente — ver UPDATE_FEED_URL abaixo):
 * usamos o provider "generic", ou seja, uma pasta servida por HTTPS com os
 * ficheiros que o electron-builder gera (latest.yml + o .exe + .blockmap).
 * Serve qualquer hospedagem: um site, um bucket, ou até uma pasta do próprio
 * servidor do hospital.
 *
 * Porque NÃO o provider "github": o repo `joaomangini/centralti` é PRIVADO, e
 * nesse caso o electron-updater exige um token do GitHub embutido na app —
 * qualquer pessoa com acesso a uma máquina do hospital conseguiria extraí-lo do
 * asar e ler o repo privado. Trocar segurança do código-fonte por comodidade de
 * deploy não compensa.
 *
 * Enquanto UPDATE_FEED_URL estiver vazio o módulo fica desligado, sem erro:
 * a app continua a funcionar exatamente como hoje (atualização manual).
 */

const logger = require('./logger');

// ⚠️ PARA LIGAR A ATUALIZAÇÃO AUTOMÁTICA, preencher em DOIS sítios com a MESMA
// URL: aqui e em package.json > build.publish[0].url (esse segundo é o que faz
// o `npm run build` gerar o latest.yml). Exemplo:
//    'https://downloads.seudominio.com.br/centralti/'
// A pasta servida tem de conter o que o build deixa em dist/:
//    latest.yml, "CentralTI Setup <versão>.exe" e o .exe.blockmap
//
// Vazio = desligado (comportamento atual: atualização manual). É o padrão de
// propósito: uma URL errada faria cada máquina do hospital falhar de 6 em 6
// horas e encher o log.
const UPDATE_FEED_URL = '';

// De quanto em quanto tempo procurar versão nova enquanto a app está aberta.
const INTERVALO_MS = 6 * 60 * 60 * 1000; // 6 horas

let timer = null;

/**
 * @param {{
 *   dialog: import('electron').Dialog,
 *   getMainWindow: () => import('electron').BrowserWindow | null,
 *   isDev: boolean
 * }} deps
 */
function startUpdater({ dialog, getMainWindow, isDev }) {
  if (isDev) return; // em desenvolvimento não faz sentido (e o electron-updater recusa)
  if (!UPDATE_FEED_URL) {
    logger.info('[update] desligado (UPDATE_FEED_URL não configurado) — atualização manual');
    return;
  }

  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    logger.error('[update] electron-updater indisponível:', e.message);
    return;
  }

  autoUpdater.setFeedURL({ provider: 'generic', url: UPDATE_FEED_URL });
  // Baixa sozinho, mas NÃO instala sozinho: instalar no meio do expediente
  // fecharia a app na cara de quem está a usar. Instala ao sair, ou quando a
  // pessoa aceitar reiniciar.
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: (...a) => logger.info('[update]', ...a),
    warn: (...a) => logger.warn('[update]', ...a),
    error: (...a) => logger.error('[update]', ...a),
    debug: (...a) => logger.debug('[update]', ...a)
  };

  autoUpdater.on('update-available', (info) => {
    logger.info('[update] versão nova disponível:', info && info.version);
  });

  autoUpdater.on('update-not-available', () => {
    logger.debug('[update] já está na versão mais recente');
  });

  // Falha de rede não pode incomodar o utilizador: fica só no log e tenta
  // outra vez no próximo ciclo.
  autoUpdater.on('error', (err) => {
    logger.error('[update] erro ao verificar/baixar:', (err && err.message) || String(err));
  });

  autoUpdater.on('update-downloaded', async (info) => {
    logger.info('[update] baixada a versão', info && info.version, '— pronta para instalar');
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return; // instala ao fechar (autoInstallOnAppQuit)

    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['Reiniciar agora', 'Depois'],
      defaultId: 1, // "Depois" por omissão: nunca reiniciar por engano no ENTER
      cancelId: 1,
      title: 'Atualização disponível',
      message: `A versão ${info && info.version} do CentralTI já foi baixada.`,
      detail:
        'Pode reiniciar agora ou continuar a trabalhar — nesse caso a atualização é aplicada ao fechar o programa.'
    });
    if (response === 0) {
      setImmediate(() => autoUpdater.quitAndInstall());
    }
  });

  const verificar = () => {
    autoUpdater.checkForUpdates().catch((e) => {
      logger.error('[update] checkForUpdates falhou:', e.message);
    });
  };

  // Não verifica no instante do arranque: o app já faz bastante coisa aí
  // (migrações, ACL, licença, monitor). Espera um pouco.
  setTimeout(verificar, 60 * 1000);
  timer = setInterval(verificar, INTERVALO_MS);
  logger.info('[update] ligado, a verificar em', UPDATE_FEED_URL);
}

function stopUpdater() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = { startUpdater, stopUpdater, UPDATE_FEED_URL, INTERVALO_MS };
