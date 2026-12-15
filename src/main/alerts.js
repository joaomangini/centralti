'use strict';

/**
 * Alertas do monitor: máquina offline, disco quase cheio, toner baixo — viram
 * notificação nativa do Windows. Clicar foca a janela e navega para a view.
 *
 * @param {{ Notification: typeof import('electron').Notification, iconPath: string, log: typeof import('./logger'), getMainWindow: () => import('electron').BrowserWindow|null }} deps
 */
function createAlertManager({ Notification, iconPath, log, getMainWindow }) {
  // Estado dos alertas (só desta sessão): evita repetir a mesma notificação.
  const AlertState = {
    offline: new Map(), // deviceId -> { since, notified } (só após ter sido visto online)
    seenOnline: new Set(), // ids vistos online nesta sessão (não alarma máquina já desligada no boot)
    disk: new Map(), // deviceId -> timestamp do último aviso
    toner: new Map() // deviceId -> timestamp do último aviso
  };

  function notify(title, body, view) {
    try {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body, icon: iconPath });
      n.on('click', () => {
        const mainWindow = getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
          if (view) mainWindow.webContents.send('ui:navigate', view);
        }
      });
      n.show();
    } catch (e) {
      log.error('[notify] erro:', e.message);
    }
  }

  function checkMonitorAlerts(store, state) {
    const s = store.getSettings();
    const offMin = Number(s.alertOfflineMin) || 0;
    const diskPct = Number(s.diskAlertPct) || 0;
    const now = Date.now();

    Object.values(state).forEach((e) => {
      if (!e || !e.id) return;

      if (e.online === true) {
        AlertState.seenOnline.add(e.id);
        AlertState.offline.delete(e.id);
      } else if (e.online === false && offMin > 0 && AlertState.seenOnline.has(e.id)) {
        // só alarma quem CAIU durante a sessão — máquina que já abriu offline
        // (desligada de propósito) não gera ruído no boot
        let a = AlertState.offline.get(e.id);
        if (!a) {
          a = { since: now, notified: false };
          AlertState.offline.set(e.id, a);
        }
        if (!a.notified && now - a.since >= offMin * 60000) {
          a.notified = true;
          notify(
            'Máquina offline',
            `${e.nome} (${e.host}) está sem responder há ${offMin} min.`,
            'monitoramento'
          );
        }
      }

      if (diskPct > 0 && typeof e.disk === 'number') {
        if (e.disk >= diskPct) {
          const last = AlertState.disk.get(e.id) || 0;
          if (now - last > 24 * 3600 * 1000) {
            // no máximo 1 aviso por dia por máquina
            AlertState.disk.set(e.id, now);
            const livre = e.diskFree != null ? ` (livre ${e.diskFree} GB)` : '';
            notify(
              'Disco quase cheio',
              `${e.nome}: disco C: em ${e.disk}%${livre}.`,
              'monitoramento'
            );
          }
        } else if (e.disk < diskPct - 5) {
          AlertState.disk.delete(e.id); // liberou espaço — rearma o alerta
        }
      }
    });
  }

  // Alerta de toner baixo após leitura automática (1 aviso/dia por impressora;
  // rearma quando o nível sobe — toner trocado).
  function checkTonerAlert(store, device, reading) {
    const pct = Number(store.getSettings().tonerAlertPct) || 0;
    if (!(pct > 0) || !reading || !reading.ok) return;
    const known = (reading.toners || [])
      .filter(
        (t) =>
          !/drum|cilindro|tambor|waste|usado|used|fuser|fus[ãa]o|belt|correia|transfer|kit|reveladora|developer/i.test(
            t.desc || ''
          )
      )
      .filter((t) => typeof t.pct === 'number' && t.pct >= 0);
    if (!known.length) return;
    const min = Math.min(...known.map((t) => t.pct));
    if (min > pct) {
      AlertState.toner.delete(device.id);
      return;
    }
    const last = AlertState.toner.get(device.id) || 0;
    if (Date.now() - last < 24 * 3600 * 1000) return;
    AlertState.toner.set(device.id, Date.now());
    notify(
      'Toner baixo',
      `${device.nome}${device.setor ? ' (' + device.setor + ')' : ''}: toner em ${min}%. Clique para pedir a troca.`,
      'dashboard'
    );
  }

  return { checkMonitorAlerts, checkTonerAlert };
}

module.exports = { createAlertManager };
