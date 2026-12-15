'use strict';

const fs = require('fs');
const path = require('path');
const appState = require('../appState');

/**
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   app: import('electron').App,
 *   dialog: import('electron').Dialog,
 *   shell: import('electron').Shell,
 *   reports: typeof import('../reports')
 * }} ctx
 */
function register({ ipcMain, app, dialog, shell, reports }) {
  ipcMain.handle('report:inventario', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
      title: 'Salvar relatório de inventário',
      defaultPath: `inventario-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    const buf = reports.generateInventarioXlsx(appState.store.getAll());
    fs.writeFileSync(filePath, buf);
    return { ok: true, path: filePath };
  });

  ipcMain.handle('report:chamados', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
      title: 'Salvar relatório de chamados',
      defaultPath: `chamados-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    const buf = reports.generateChamadosXlsx(appState.store.getAll().history);
    fs.writeFileSync(filePath, buf);
    return { ok: true, path: filePath };
  });

  // Histórico/auditoria. Recebe as entradas JÁ filtradas pela tela, para que o
  // arquivo saia igual ao que a pessoa está vendo.
  ipcMain.handle('report:historico', async (_e, entradas) => {
    const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
      title: 'Salvar histórico',
      defaultPath: `historico-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    fs.writeFileSync(filePath, reports.generateHistoricoXlsx(entradas || []));
    return { ok: true, path: filePath };
  });

  // dados p/ a tabela de páginas por mês (a UI mostra 6 meses; o Excel sai com 12)
  // Relatório de monitoramento (inventário + telemetria) em Excel ou CSV, geral ou por setor.
  ipcMain.handle('report:monitoramento', async (_e, formato, setor) => {
    const csv = formato === 'csv';
    const rotulo = setor
      ? String(setor)
          .toLowerCase()
          .replace(/[^a-z0-9]+/gi, '_')
      : 'todas';
    const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
      title: 'Salvar relatório de monitoramento',
      defaultPath: `monitoramento-${rotulo}-${new Date().toISOString().slice(0, 10)}.${csv ? 'csv' : 'xlsx'}`,
      filters: csv
        ? [{ name: 'CSV', extensions: ['csv'] }]
        : [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    const db = appState.store.getAll();
    const state = appState.monitor ? appState.monitor.getAll() : {};
    if (csv) fs.writeFileSync(filePath, reports.generateMonitorCsv(db, state, setor), 'utf8');
    else fs.writeFileSync(filePath, reports.generateMonitorXlsx(db, state, setor));
    return { ok: true, path: filePath };
  });

  ipcMain.handle('report:impressaoData', (_e, months) =>
    reports.monthlyPages(appState.store.getAll(), Math.max(1, Math.min(24, Number(months) || 6)))
  );

  ipcMain.handle('report:impressao', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
      title: 'Salvar relatório de impressão',
      defaultPath: `impressao-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { ok: false };
    const buf = reports.generateImpressaoXlsx(appState.store.getAll(), 12);
    fs.writeFileSync(filePath, buf);
    return { ok: true, path: filePath };
  });

  // Captura de tela: recebe um PNG (dataURL) vindo do canvas VNC no renderer e
  // grava na pasta de Imagens do operador. Silencioso: o VNC é viewOnly, então
  // o usuário da máquina remota não percebe nada.
  // Pasta onde as capturas são gravadas (pasta de Imagens do operador).
  const capturasDir = () => path.join(app.getPath('pictures'), 'CentralTI', 'Capturas');

  ipcMain.handle('capture:save', async (_e, deviceName, dataUrl) => {
    try {
      const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
      if (!m) return { ok: false, error: 'Imagem inválida' };
      const buf = Buffer.from(m[1], 'base64');
      const dir = capturasDir();
      fs.mkdirSync(dir, { recursive: true });
      const safe =
        String(deviceName || 'tela')
          .replace(/[^\w.\- ]+/g, '_')
          .trim() || 'tela';
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = path.join(dir, `${safe}_${ts}.png`);
      fs.writeFileSync(file, buf);
      return { ok: true, path: file, dir };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Abre o Explorer com a captura recém-salva já selecionada.
  // Por segurança, só aceita arquivos dentro da pasta de capturas.
  ipcMain.handle('capture:showFile', async (_e, file) => {
    try {
      const real = path.resolve(String(file || ''));
      if (!real.startsWith(capturasDir() + path.sep) || !fs.existsSync(real)) {
        return { ok: false, error: 'Arquivo não encontrado' };
      }
      shell.showItemInFolder(real);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Abre a pasta de capturas no Explorer (cria se ainda não existir).
  ipcMain.handle('capture:openFolder', async () => {
    try {
      const dir = capturasDir();
      fs.mkdirSync(dir, { recursive: true });
      const err = await shell.openPath(dir);
      return err ? { ok: false, error: err } : { ok: true, path: dir };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('qr:generate', async (_e, text, width) => {
    return reports.generateQr(text, width);
  });
}

module.exports = { register };
