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
        sandbox: false
      }
    });

    appState.mainWindow.setMenuBarVisibility(false);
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
        sandbox: false
      }
    });
    appState.licenseWindow.setMenuBarVisibility(false);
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
