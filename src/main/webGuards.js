'use strict';

/**
 * O que o acesso pelo navegador (web) pode chamar, e com qual perfil mínimo.
 *
 * Perfis: leitura < operador < admin. Canal que não está em PERMS NÃO existe
 * para a web (janelas do sistema, WhatsApp, abrir no Edge, gestão do acesso
 * web, PIN de operadores do app...). O app desktop não passa por aqui.
 *
 * Os canais com regra extra recebem um "embrulho" que só roda quando a chamada
 * vem da web (`e.web === true`): senhas VNC nunca vão ao navegador, o operador
 * só ACRESCENTA ao histórico, e ações só valem para equipamentos cadastrados.
 */

const { validHost } = require('./validHost');

const PERMS = {
  'db:getAll': 'leitura',
  'settings:get': 'leitura',
  'app:info': 'leitura',
  'monitor:getSnapshot': 'leitura',
  'qr:generate': 'leitura',
  'report:impressaoData': 'leitura',

  'db:setCollection': 'operador',
  'monitor:refresh': 'operador',
  'monitor:touch': 'operador',
  'vnc:open': 'operador',
  'vnc:probe': 'operador',
  'action:run': 'operador',
  'action:batch': 'operador',
  'printer:read': 'operador',
  'wol:wake': 'operador',

  'settings:set': 'admin'
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const MAX_ITENS = 50000;

/**
 * @param {Record<string, { fn: Function }>} handlers  registro de createRegistry
 * @param {{
 *   store: any,
 *   dbForRenderer: () => any,          // banco com as senhas VNC já decifradas
 *   getBridge: () => any,              // ponte VNC (cria se preciso)
 *   notifyChanged: (colecao: string) => void
 * }} deps
 * @returns {Record<string, { perm: string, fn: Function }>}
 */
function buildWebHandlers(handlers, deps) {
  const { store, dbForRenderer, getBridge, notifyChanged } = deps;
  const devices = () => dbForRenderer().devices || [];
  const maquinaPorHost = (host) =>
    devices().find(
      (d) => d.tipo === 'maquina' && d.host && d.host.trim() === String(host || '').trim()
    );
  const maquinaPorId = (id) => devices().find((d) => d.id === id && d.tipo === 'maquina' && d.host);

  /** Wrappers: (orig) => (e, ...args). `e` = { web, user, role, ip }. */
  const wrap = {
    // Na web as senhas VNC NUNCA vão na lista: só um aviso de que existe senha.
    'db:getAll':
      (orig) =>
      async (e, ...a) => {
        const db = await orig(e, ...a);
        return {
          ...db,
          settings: limpaSettings(db.settings, e),
          devices: (db.devices || []).map((d) =>
            d && d.tipo === 'maquina' ? { ...d, vncSenha: '', vncSenhaSet: !!d.vncSenha } : d
          )
        };
      },

    'settings:get':
      (orig) =>
      async (e, ...a) =>
        limpaSettings(await orig(e, ...a), e),

    'settings:set': (orig) => async (e, patch) => {
      // o acesso web não se reconfigura (nem se tranca) pelo navegador
      const p = Object.fromEntries(
        Object.entries(isObj(patch) ? patch : {}).filter(([k]) => !k.startsWith('web'))
      );
      return limpaSettings(await orig(e, p), e);
    },

    'db:setCollection': (orig) => async (e, name, items) => {
      const ehAdmin = e.role === 'admin';
      if (name !== 'history' && !(ehAdmin && (name === 'devices' || name === 'toners'))) {
        throw new Error('sem permissão para alterar este cadastro');
      }
      if (!Array.isArray(items) || items.length > MAX_ITENS || !items.every(isObj)) {
        throw new Error('dados inválidos');
      }

      let final = items;
      if (name === 'devices') {
        // senha em branco + "tinha senha" = manter a que já existe
        const atuais = new Map(devices().map((d) => [d.id, d]));
        final = items.map((it) => {
          const { vncSenhaSet, ...d } = it;
          if (d.tipo === 'maquina' && !d.vncSenha && vncSenhaSet) {
            const antigo = atuais.get(d.id);
            if (antigo && antigo.vncSenha) d.vncSenha = antigo.vncSenha;
          }
          return d;
        });
      }
      if (name === 'history') {
        // Trilha de auditoria: pela web só se ACRESCENTA. Registros existentes
        // ficam como estão (não dá para apagar nem reescrever o rastro de
        // ninguém) e todo registro novo é carimbado com o usuário da sessão.
        const atuais = store.getAll().history || [];
        const ids = new Set(atuais.map((h) => h && h.id));
        const novos = items
          .filter((h) => h.id && !ids.has(h.id))
          .map((h) => ({ ...h, autor: `${e.user} (web)` }));
        final = [...atuais, ...novos];
      }

      const r = await orig(e, name, final);
      notifyChanged(name); // o app aberto no PC precisa recarregar, senão salvaria por cima
      return r;
    },

    // O destino da conexão vem do CADASTRO (pelo id ou pelo host cadastrado),
    // nunca de um host/porta escolhido pelo navegador. Devolve um token de uso
    // único + a senha só desta máquina.
    'vnc:open': () => async (e, host, port, id) => {
      const d = maquinaPorId(id) || maquinaPorHost(host);
      if (!d) throw new Error('máquina não encontrada');
      const p = Number(d.vncPorta) || Number(store.getSettings().vncPort) || 5900;
      const token = getBridge().createToken(d.host.trim(), p); // valida host e porta
      return { ok: true, token, password: d.vncSenha || undefined };
    },

    'vnc:probe': (orig) => async (e, host) => {
      const d = maquinaPorHost(host);
      if (!d) return { ok: false, stage: 'tcp', error: 'máquina não cadastrada' };
      const p = Number(d.vncPorta) || Number(store.getSettings().vncPort) || 5900;
      return orig(e, d.host.trim(), p);
    },

    'action:run': (orig) => async (e, type, host, opts) => {
      if (!maquinaPorHost(host)) return { ok: false, err: 'máquina não cadastrada' };
      return orig(e, type, host, isObj(opts) ? opts : {});
    },

    'printer:read': (orig) => async (e, ip, deviceId) => {
      const falha = (error) => ({
        ok: false,
        counter: null,
        serial: null,
        toners: [],
        error,
        at: new Date().toISOString()
      });
      if (!validHost(ip)) return falha('IP/host inválido');
      const ok = devices().some(
        (d) => d.tipo === 'impressora' && d.ip && d.ip.trim() === String(ip).trim()
      );
      if (!ok) return falha('impressora não cadastrada');
      return orig(e, ip, deviceId);
    },

    'wol:wake': (orig) => async (e, mac) => {
      const m = String(mac || '')
        .toLowerCase()
        .replace(/[^0-9a-f]/g, '');
      const ok = devices().some(
        (d) =>
          String(d.mac || '')
            .toLowerCase()
            .replace(/[^0-9a-f]/g, '') === m && m.length === 12
      );
      if (!ok) return { ok: false, error: 'MAC não cadastrado' };
      return orig(e, mac);
    },

    'app:info': (orig) => async (e) => ({
      ...(await orig(e)),
      userData: undefined,
      web: true,
      user: e.user,
      role: e.role
    })
  };

  /** @type {Record<string, { perm: string, fn: Function }>} */
  const out = {};
  for (const [canal, perm] of Object.entries(PERMS)) {
    const h = handlers[canal];
    if (!h && !wrap[canal]) continue; // canal ainda não existe nesta versão
    const orig = h ? h.fn : async () => null;
    out[canal] = { perm, fn: wrap[canal] ? wrap[canal](orig) : orig };
  }
  return out;
}

// Esconde da web as chaves do acesso web e (para quem não é admin) a comunidade SNMP.
function limpaSettings(s, e) {
  const o = { ...(s || {}) };
  Object.keys(o).forEach((k) => {
    if (k.startsWith('web')) delete o[k];
  });
  if (e.role !== 'admin') o.snmpCommunity = '';
  return o;
}

module.exports = { buildWebHandlers, PERMS };
