'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Dados
  getAll: () => ipcRenderer.invoke('db:getAll'),
  setCollection: (name, items) => ipcRenderer.invoke('db:setCollection', name, items),
  exportDb: () => ipcRenderer.invoke('db:export'),
  // mode: 'replace' (restaurar backup; padrão) ou 'merge' (acrescenta sem apagar; aceita CSV)
  importDb: (mode) => ipcRenderer.invoke('db:import', mode),

  // Configurações
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  // App
  appInfo: () => ipcRenderer.invoke('app:info'),

  // Banco alterado pelo processo principal (ex.: leitura SNMP automática)
  onDbChanged: (cb) => {
    const fn = (_e, db) => cb(db);
    ipcRenderer.on('db:changed', fn);
    return fn;
  },

  // Clique numa notificação do Windows pede navegação para uma view
  onNavigate: (cb) => {
    const fn = (_e, view) => cb(view);
    ipcRenderer.on('ui:navigate', fn);
    return fn;
  },

  // Operadores / login por PIN (quem fez cada ação)
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    login: (pin) => ipcRenderer.invoke('auth:login', pin),
    logout: () => ipcRenderer.invoke('auth:logout'),
    operators: () => ipcRenderer.invoke('auth:operators'),
    addOperator: (nome, pin) => ipcRenderer.invoke('auth:addOperator', nome, pin),
    removeOperator: (id) => ipcRenderer.invoke('auth:removeOperator', id)
  },

  // Monitoramento
  monitor: {
    getSnapshot: () => ipcRenderer.invoke('monitor:getSnapshot'),
    refresh: () => ipcRenderer.invoke('monitor:refresh'),
    touch: (id) => ipcRenderer.invoke('monitor:touch', id),
    onUpdate: (cb) => {
      const fn = (_e, data) => cb(data);
      ipcRenderer.on('monitor:update', fn);
      return fn;
    },
    offUpdate: (fn) => ipcRenderer.removeListener('monitor:update', fn)
  },

  // VNC ao vivo
  vnc: {
    // id = id do cadastro (usado só pelo acesso web, que escolhe o destino pelo cadastro)
    open: (host, port, id) => ipcRenderer.invoke('vnc:open', host, port, id),
    probe: (host, port) => ipcRenderer.invoke('vnc:probe', host, port)
  },

  // Captura de tela: grava no PC do operador o PNG tirado do canvas VNC.
  capture: {
    save: (deviceName, dataUrl) => ipcRenderer.invoke('capture:save', deviceName, dataUrl),
    showFile: (file) => ipcRenderer.invoke('capture:showFile', file),
    openFolder: () => ipcRenderer.invoke('capture:openFolder')
  },

  // Ações remotas (reiniciar/desligar/abortar/mensagem)
  action: (type, host, opts) => ipcRenderer.invoke('action:run', type, host, opts),
  // A mesma ação em várias máquinas (por id do cadastro): restart|shutdown|message|lock|logoff
  actionBatch: (type, ids, opts) => ipcRenderer.invoke('action:batch', type, ids, opts),

  // Wake-on-LAN — única ação que funciona com a máquina desligada
  wake: (mac) => ipcRenderer.invoke('wol:wake', mac),

  // Importação de máquinas do Active Directory (só leitura do domínio)
  adList: () => ipcRenderer.invoke('ad:list'),

  // Relatórios & QR
  report: {
    inventario: () => ipcRenderer.invoke('report:inventario'),
    chamados: () => ipcRenderer.invoke('report:chamados'),
    monitoramento: (formato, setor) => ipcRenderer.invoke('report:monitoramento', formato, setor),
    impressao: () => ipcRenderer.invoke('report:impressao'),
    impressaoData: (months) => ipcRenderer.invoke('report:impressaoData', months),
    historico: (entradas) => ipcRenderer.invoke('report:historico', entradas)
  },
  qr: {
    generate: (text, width) => ipcRenderer.invoke('qr:generate', text, width)
  },

  // Impressoras (SNMP) e abrir no Edge
  printer: {
    read: (ip, deviceId) => ipcRenderer.invoke('printer:read', ip, deviceId)
  },
  openInEdge: (url) => ipcRenderer.invoke('open:edge', url),

  // Acesso pelo navegador (configuração e usuários; só neste app)
  web: {
    getConfig: () => ipcRenderer.invoke('web:getConfig'),
    setConfig: (cfg) => ipcRenderer.invoke('web:setConfig', cfg),
    saveUser: (user, password, role) => ipcRenderer.invoke('web:saveUser', user, password, role),
    deleteUser: (user) => ipcRenderer.invoke('web:deleteUser', user)
  },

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
