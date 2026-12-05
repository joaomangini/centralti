'use strict';

/**
 * Nomes dos canais IPC — fonte única de verdade.
 *
 * Antes, cada canal era uma string literal repetida em três sítios
 * (preload.js, o módulo de ipc/ que o regista, e o renderer). Um erro de
 * digitação num deles não dava erro nenhum: o `invoke` ficava pendurado para
 * sempre ou o `on` nunca disparava — a funcionalidade simplesmente morria em
 * silêncio, e só se descobria usando a app.
 *
 * Este ficheiro é o CONTRATO declarado, e quem o faz valer é
 * test/ipcChannels.test.js: falha a build se o preload usar um canal que não
 * esteja aqui, se um canal declarado não tiver handler no main, ou se o main
 * enviar um evento que ninguém escuta. Ou seja: acrescentar um canal novo
 * obriga a registá-lo aqui, e um erro de digitação rebenta no CI em vez de
 * matar a funcionalidade em silêncio.
 *
 * (Optou-se por não substituir as ~40 strings literais nos call sites: o ganho
 * seria apanhar o typo no editor em vez de no teste, a troco de mexer no
 * preload.js — ficheiro em que uma falha de require deixa a app inteira sem
 * API. O teste já cobre o mesmo erro.)
 *
 * INVOKE = pedido/resposta (ipcMain.handle ↔ ipcRenderer.invoke)
 * EVENT  = aviso do main para o renderer (webContents.send ↔ ipcRenderer.on)
 */

const INVOKE = {
  // dados
  DB_GET_ALL: 'db:getAll',
  DB_SET_COLLECTION: 'db:setCollection',
  DB_EXPORT: 'db:export',
  DB_IMPORT: 'db:import',
  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',
  APP_INFO: 'app:info',

  // operadores / login por PIN
  AUTH_STATUS: 'auth:status',
  AUTH_LOGIN: 'auth:login',
  AUTH_LOGOUT: 'auth:logout',
  AUTH_OPERATORS: 'auth:operators',
  AUTH_ADD_OPERATOR: 'auth:addOperator',
  AUTH_REMOVE_OPERATOR: 'auth:removeOperator',

  // monitoramento
  MONITOR_GET_SNAPSHOT: 'monitor:getSnapshot',
  MONITOR_REFRESH: 'monitor:refresh',
  MONITOR_TOUCH: 'monitor:touch',

  // VNC
  VNC_OPEN: 'vnc:open',
  VNC_PROBE: 'vnc:probe',

  // captura de tela
  CAPTURE_SAVE: 'capture:save',
  CAPTURE_SHOW_FILE: 'capture:showFile',
  CAPTURE_OPEN_FOLDER: 'capture:openFolder',

  // ações remotas
  ACTION_RUN: 'action:run',
  ACTION_BATCH: 'action:batch',
  WOL_WAKE: 'wol:wake',

  // relatórios
  REPORT_INVENTARIO: 'report:inventario',
  REPORT_CHAMADOS: 'report:chamados',
  REPORT_MONITORAMENTO: 'report:monitoramento',
  REPORT_IMPRESSAO: 'report:impressao',
  REPORT_IMPRESSAO_DATA: 'report:impressaoData',
  REPORT_HISTORICO: 'report:historico',
  QR_GENERATE: 'qr:generate',

  // importação por Active Directory
  AD_LIST: 'ad:list',

  // impressoras
  PRINTER_READ: 'printer:read',
  OPEN_EDGE: 'open:edge',

  // acesso pelo navegador (só no app desktop)
  WEB_GET_CONFIG: 'web:getConfig',
  WEB_SET_CONFIG: 'web:setConfig',
  WEB_SAVE_USER: 'web:saveUser',
  WEB_DELETE_USER: 'web:deleteUser',

  // WhatsApp
  WHATSAPP_STATUS: 'whatsapp:status',
  WHATSAPP_CONNECT: 'whatsapp:connect',
  WHATSAPP_CONNECT_WITH_CODE: 'whatsapp:connectWithCode',
  WHATSAPP_LOGOUT: 'whatsapp:logout',
  WHATSAPP_SEND: 'whatsapp:send'
};

const EVENT = {
  DB_CHANGED: 'db:changed',
  UI_NAVIGATE: 'ui:navigate',
  MONITOR_UPDATE: 'monitor:update',
  WHATSAPP_EVENT: 'whatsapp:event'
};

module.exports = { INVOKE, EVENT };
