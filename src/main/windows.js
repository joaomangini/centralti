'use strict';

const path = require('path');

/**
 * Criação das janelas do app (principal e de ativação de licença).
 *
 * @param {{
 *   BrowserWindow: typeof import('electron').BrowserWindow,
 *   appRoot: string,
 *   isDev: boolean,
 *   isShoot: boolean,
 *   appState: typeof import('./appState'),
 *   onMainWindowClosed: () => void
 * }} deps
 */
/**
 * A UI é uma página local: nada de abrir janelas novas nem navegar para outro
 * endereço dentro do app, e nenhuma permissão (câmera, microfone...) concedida.
 * Links externos vão pelo IPC próprio (ex.: open:edge).
 */
function lockDown(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
}

function createWindows({ BrowserWindow, appRoot, isDev, isShoot, appState, onMainWindowClosed }) {
  const iconPath = path.join(appRoot, 'assets', 'icon.png');
  const preloadPath = path.join(appRoot, 'preload.js');

  function createWindow() {
    appState.mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 960,
      minHeight: 600,
      backgroundColor: '#0f1422',
      title: 'CentralTI',
      show: !isShoot, // no modo de captura a janela fica oculta
      icon: iconPath,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        // O preload só usa contextBridge/ipcRenderer, então roda no sandbox:
        // se o renderer for comprometido, ele não alcança Node/sistema.
        sandbox: true
      }
    });

    appState.mainWindow.setMenuBarVisibility(false);
    lockDown(appState.mainWindow);
    appState.mainWindow.loadFile(path.join(appRoot, 'src', 'renderer', 'index.html'));

    if (isDev) {
      appState.mainWindow.webContents.openDevTools({ mode: 'detach' });
    }

    appState.mainWindow.on('closed', () => {
      appState.mainWindow = null;
      onMainWindowClosed();
    });
  }

  function createActivationWindow(lic) {
    appState.licenseWindow = new BrowserWindow({
      width: 540,
      height: 700,
      resizable: false,
      backgroundColor: '#0f1422',
      title: 'Ativar CentralTI',
      icon: iconPath,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    appState.licenseWindow.setMenuBarVisibility(false);
    lockDown(appState.licenseWindow);
    appState.licenseWindow.loadFile(path.join(appRoot, 'src', 'renderer', 'activation.html'));
    appState.licenseWindow.webContents.on('did-finish-load', () => {
      if (appState.licenseWindow && !appState.licenseWindow.isDestroyed()) {
        appState.licenseWindow.webContents.send('license:state', lic);
      }
    });
    appState.licenseWindow.on('closed', () => {
      appState.licenseWindow = null;
    });
  }

  return { createWindow, createActivationWindow, iconPath };
}

module.exports = { createWindows };
