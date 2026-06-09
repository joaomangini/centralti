'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Dados
  getAll: () => ipcRenderer.invoke('db:getAll'),
  setCollection: (name, items) => ipcRenderer.invoke('db:setCollection', name, items),
  exportDb: () => ipcRenderer.invoke('db:export'),
  importDb: () => ipcRenderer.invoke('db:import'),

  // Configurações
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  // App
  appInfo: () => ipcRenderer.invoke('app:info'),

  // Licenciamento
  license: {
    get: () => ipcRenderer.invoke('license:get'),
    machineId: () => ipcRenderer.invoke('license:machineId'),
    activate: (key) => ipcRenderer.invoke('license:activate', key),
    restart: () => ipcRenderer.invoke('license:restart'),
    onState: (cb) => {
      const fn = (_e, d) => cb(d);
      ipcRenderer.on('license:state', fn);
      return fn;
    }
  },

  // Monitoramento
  monitor: {
    getSnapshot: () => ipcRenderer.invoke('monitor:getSnapshot'),
    refresh: () => ipcRenderer.invoke('monitor:refresh'),
    onUpdate: (cb) => {
      const fn = (_e, data) => cb(data);
      ipcRenderer.on('monitor:update', fn);
      return fn;
    },
    offUpdate: (fn) => ipcRenderer.removeListener('monitor:update', fn)
  },

  // VNC ao vivo
  vnc: {
    open: (host, port) => ipcRenderer.invoke('vnc:open', host, port)
  },

  // Captura de tela: grava no PC do operador o PNG tirado do canvas VNC.
  capture: {
    save: (deviceName, dataUrl) => ipcRenderer.invoke('capture:save', deviceName, dataUrl)
  },

  // Ações remotas (reiniciar/desligar/abortar/mensagem)
  action: (type, host, opts) => ipcRenderer.invoke('action:run', type, host, opts),

  // Relatórios & QR
  report: {
    inventario: () => ipcRenderer.invoke('report:inventario'),
    chamados: () => ipcRenderer.invoke('report:chamados')
  },
  qr: {
    generate: (text, width) => ipcRenderer.invoke('qr:generate', text, width)
  },

  // Impressoras (SNMP) e abrir no Edge
  printer: {
    read: (ip) => ipcRenderer.invoke('printer:read', ip)
  },
  openInEdge: (url) => ipcRenderer.invoke('open:edge', url),

  // WhatsApp bot (Baileys) — conecta 1x e envia automaticamente
  whatsapp: {
    status: () => ipcRenderer.invoke('whatsapp:status'),
    connect: () => ipcRenderer.invoke('whatsapp:connect'),
    connectWithCode: (phone) => ipcRenderer.invoke('whatsapp:connectWithCode', phone),
    logout: () => ipcRenderer.invoke('whatsapp:logout'),
    send: (to, text) => ipcRenderer.invoke('whatsapp:send', to, text),
    onEvent: (cb) => {
      const fn = (_e, d) => cb(d);
      ipcRenderer.on('whatsapp:event', fn);
      return fn;
    },
    offEvent: (fn) => ipcRenderer.removeListener('whatsapp:event', fn)
  }
});
