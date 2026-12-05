'use strict';

/**
 * Acesso pelo navegador: liga o servidor web (webserver.js) ao resto do app.
 *
 * Guarda a lista de usuários web (web-users.json, na pasta de dados), as
 * sessões, o estado do servidor e a configuração (porta, lista de IPs). Os
 * canais que a web pode chamar vêm de webGuards.js; os relatórios para baixar
 * são os `exporters` daqui. Desligado por padrão (settings.webEnabled).
 */

const os = require('os');
const path = require('path');
const webserver = require('./webserver');
const webauth = require('./webauth');
const { buildWebHandlers } = require('./webGuards');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const today = () => new Date().toISOString().slice(0, 10);

// Nada vindo de fora (usuário do login, argumentos de ações) entra no log com
// quebra de linha ou caractere de controle: senão dava para forjar linhas.
const limpa = (v) =>
  String(v === undefined || v === null ? '' : v)
    // eslint-disable-next-line no-control-regex -- casar caracteres de controle é justamente a intenção
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .slice(0, 200);

// Auditoria: quem fez o quê pela web. Nunca grava senhas nem conteúdo de cadastros.
const AUDIT_SKIP = new Set([
  'db:getAll',
  'settings:get',
  'app:info',
  'monitor:getSnapshot',
  'qr:generate',
  'monitor:touch'
]);

/**
 * @param {{
 *   app: import('electron').App,
 *   appState: any,
 *   handlers: Record<string, { fn: Function }>,
 *   dbForRenderer: () => any,
 *   getBridge: () => any,
 *   reports: any,
 *   rendererDir: string,
 *   novncDir: string,
 *   log: (...a: any[]) => void,
 *   notifyDbChanged: () => void
 * }} deps
 */
function createWebService(deps) {
  const { app, appState, handlers, dbForRenderer, getBridge, reports, rendererDir, novncDir } =
    deps;
  const log = (...a) => deps.log(...a.map(limpa));

  const users = new webauth.UserStore(path.join(app.getPath('userData'), 'web-users.json'));
  const sessions = new webauth.Sessions();
  let srv = null;
  let state = { running: false, error: null };

  const store = () => appState.store;
  const allowRules = () => {
    const p = webauth.parseAllowList(store().getSettings().webAllow);
    return p.ok.length ? p.ok : webauth.DEFAULT_ALLOW; // lista vazia ou toda inválida = só rede interna
  };

  const webHandlers = () =>
    buildWebHandlers(handlers, {
      store: store(),
      dbForRenderer,
      getBridge,
      notifyChanged: () => deps.notifyDbChanged()
    });

  function audit(ctx, ch, args) {
    if (AUDIT_SKIP.has(ch)) return;
    const a = Array.isArray(args) ? args : [];
    let det = '';
    if (ch === 'action:run') det = `${limpa(a[0])} ${limpa(a[1])}`;
    else if (ch === 'action:batch')
      det = `${limpa(a[0])} em ${Array.isArray(a[1]) ? a[1].length : 0} máquina(s)`;
    else if (ch === 'db:setCollection')
      det = `${limpa(a[0])} (${Array.isArray(a[1]) ? a[1].length : 0} itens)`;
    else if (ch === 'vnc:open') det = `máquina ${limpa(a[2] || a[0])}`;
    else if (ch === 'settings:set')
      det = `chaves: ${Object.keys(a[0] && typeof a[0] === 'object' ? a[0] : {}).join(',')}`;
    log('[WEB]', ctx.user, `(${ctx.role})`, ctx.ip, limpa(ch), det);
  }

  const exporters = () => {
    const m = () => (appState.monitor ? appState.monitor.getAll() : {});
    const ex = {
      'inventario.xlsx': async () => ({
        mime: XLSX_MIME,
        filename: `inventario-${today()}.xlsx`,
        body: reports.generateInventarioXlsx(store().getAll())
      }),
      'chamados.xlsx': async () => ({
        mime: XLSX_MIME,
        filename: `chamados-${today()}.xlsx`,
        body: reports.generateChamadosXlsx(store().getAll().history)
      })
    };
    if (typeof reports.generateImpressaoXlsx === 'function') {
      ex['impressao.xlsx'] = async () => ({
        mime: XLSX_MIME,
        filename: `impressao-${today()}.xlsx`,
        body: reports.generateImpressaoXlsx(store().getAll(), 12)
      });
    }
    if (typeof reports.generateMonitorXlsx === 'function') {
      ex['monitoramento.xlsx'] = async (q) => ({
        mime: XLSX_MIME,
        filename: `monitoramento-${today()}.xlsx`,
        body: reports.generateMonitorXlsx(store().getAll(), m(), q.setor)
      });
      ex['monitoramento.csv'] = async (q) => ({
        mime: 'text/csv; charset=utf-8',
        filename: `monitoramento-${today()}.csv`,
        body: Buffer.from(reports.generateMonitorCsv(store().getAll(), m(), q.setor), 'utf8')
      });
    }
    return ex;
  };

  function lanUrls(port) {
    const out = [];
    const nets = os.networkInterfaces();
    Object.keys(nets).forEach((n) =>
      (nets[n] || []).forEach((i) => {
        if (i.family === 'IPv4' && !i.internal) {
          out.push({
            ip: i.address,
            url: `http://${i.address}:${port}`,
            dentroDaLista: webauth.ipAllowed(i.address, allowRules())
          });
        }
      })
    );
    return out;
  }

  function configView() {
    const s = store().getSettings();
    const port = Number(s.webPort) || 8080;
    return {
      enabled: s.webEnabled === true,
      port,
      bind: s.webBind === 'local' ? 'local' : 'todas',
      allow: s.webAllow || '',
      allowEfetiva: allowRules(),
      running: !!state.running,
      error: state.error || null,
      urls: lanUrls(port),
      users: users.list(),
      sessoes: sessions.count()
    };
  }

  /** (Re)liga ou desliga o servidor conforme a configuração salva. */
  async function apply() {
    if (srv) {
      srv.stop();
      srv = null;
    }
    state = { running: false, error: null };
    const s = store().getSettings();
    if (s.webEnabled !== true) return state;
    if (!users.hasAdmin()) {
      state.error = 'cadastre pelo menos um administrador';
      return state;
    }
    const port = Number(s.webPort) || 8080;
    const host = s.webBind === 'local' ? '127.0.0.1' : '0.0.0.0';
    const novo = webserver.createWebServer({
      users,
      sessions,
      handlers: webHandlers(),
      bridge: getBridge,
      rendererDir,
      novncDir,
      exporters: exporters(),
      allow: allowRules,
      log,
      audit
    });
    try {
      const st = await novo.start(port, host);
      srv = novo;
      state = { running: true, port: st.port, error: null };
      log(
        '[WEB] servidor ligado em',
        host + ':' + st.port,
        '| IPs permitidos:',
        allowRules().join(', ')
      );
    } catch (e) {
      state.error =
        e.code === 'EADDRINUSE'
          ? `a porta ${port} já está em uso (outro programa, ou o CentralTI aberto por outro usuário do Windows)`
          : e.message;
      log('[WEB] não foi possível ligar:', state.error);
    }
    return state;
  }

  async function setConfig(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : {};
    const port = Number(c.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error('porta inválida: use um número de 1024 a 65535');
    }
    const bind = c.bind === 'local' ? 'local' : 'todas';
    const allow = String(c.allow || '').trim();
    const pl = webauth.parseAllowList(allow);
    if (pl.invalidas.length) {
      throw new Error(
        'endereço(s) inválido(s) na lista de IPs permitidos: ' + pl.invalidas.join(', ')
      );
    }
    if (c.enabled === true && !users.hasAdmin()) {
      throw new Error('cadastre pelo menos um administrador antes de ligar o acesso web');
    }
    await store().setSettings({
      webEnabled: c.enabled === true,
      webPort: port,
      webBind: bind,
      webAllow: allow
    });
    await apply();
    return configView();
  }

  function saveUser(user, password, role) {
    const u = users.upsert(user, password, role);
    sessions.setRole(u, role);
    if (password) sessions.destroyUser(u); // trocou a senha: quem estava logado precisa entrar de novo
    return configView();
  }

  function deleteUser(user) {
    users.remove(user);
    sessions.destroyUser(
      String(user || '')
        .trim()
        .toLowerCase()
    );
    return configView();
  }

  /** Empurra um evento (ex.: monitor:update) para os navegadores conectados. */
  function broadcast(channel, data) {
    if (srv) srv.broadcast(channel, data);
  }

  function stop() {
    if (srv) {
      srv.stop();
      srv = null;
    }
    state = { running: false, error: null };
  }

  return { apply, stop, configView, setConfig, saveUser, deleteUser, broadcast, users, sessions };
}

module.exports = { createWebService, limpa };
