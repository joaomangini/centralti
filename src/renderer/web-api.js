'use strict';

/**
 * Versão "navegador" do window.api (no app desktop quem faz isso é o preload.js).
 * Cada chamada vira um POST /rpc ao servidor do CentralTI; as atualizações em
 * tempo real chegam por Server-Sent Events. O resto da interface (app.js) não
 * sabe a diferença: o formato deste objeto é o mesmo do preload.
 */
(function () {
  document.documentElement.dataset.web = '1';

  async function rpc(channel, ...args) {
    const r = await fetch('/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CT': '1' },
      credentials: 'same-origin',
      body: JSON.stringify({ channel, args })
    });
    if (r.status === 401) {
      location.href = '/login.html';
      throw new Error('sessão expirada');
    }
    const j = await r.json().catch(() => ({ ok: false, error: 'resposta inválida do servidor' }));
    if (!j.ok) throw new Error(j.error || 'erro');
    return j.result;
  }

  // Relatórios: o navegador baixa o arquivo (no desktop abre a janela "Salvar como").
  function baixar(nome, query) {
    const a = document.createElement('a');
    a.href = '/export/' + nome + (query ? '?' + new URLSearchParams(query).toString() : '');
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return Promise.resolve({ ok: true, path: nome });
  }

  /* ----- tempo real: um único EventSource, vários ouvintes ----- */
  const ouvintes = new Map(); // canal -> Set<fn>
  let es = null;
  const emitir = (canal, dado) =>
    (ouvintes.get(canal) || new Set()).forEach((fn) => {
      try {
        fn(dado);
      } catch (_) {
        /* um ouvinte com defeito não derruba os outros */
      }
    });
  function garantirEventos() {
    if (es) return;
    es = new EventSource('/events');
    es.addEventListener('monitor:update', (ev) => {
      let d;
      try {
        d = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      emitir('monitor:update', d);
    });
    // Alguém (outro navegador, o app no PC, a leitura SNMP) mudou os dados: busca de novo.
    // O servidor só avisa; o banco em si nunca é empurrado (as senhas ficam fora).
    es.addEventListener('db:changed', async () => {
      try {
        emitir('db:changed', await rpc('db:getAll'));
      } catch (_) {
        /* próxima ação recarrega */
      }
    });
    // o navegador reconecta sozinho; sessão vencida cai no 401 do próximo rpc
    es.onerror = () => {};
  }
  const ouvir = (canal, cb) => {
    garantirEventos();
    if (!ouvintes.has(canal)) ouvintes.set(canal, new Set());
    ouvintes.get(canal).add(cb);
    return cb;
  };

  const indisponivel = () => Promise.resolve({ ok: false, error: 'indisponível pelo navegador' });

  window.api = {
    getAll: () => rpc('db:getAll'),
    setCollection: (name, items) => rpc('db:setCollection', name, items),
    exportDb: indisponivel,
    importDb: indisponivel,

    getSettings: () => rpc('settings:get'),
    setSettings: (patch) => rpc('settings:set', patch),
    appInfo: () => rpc('app:info'),
    logout: () =>
      fetch('/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CT': '1' },
        credentials: 'same-origin'
      }).finally(() => {
        location.href = '/login.html';
      }),

    onDbChanged: (cb) => ouvir('db:changed', cb),
    onNavigate: (cb) => cb, // notificações do Windows: só existem no app

    // O PIN de operadores é do app. No navegador quem manda é o usuário/perfil do login web,
    // e a autoria do histórico é carimbada pelo servidor.
    auth: {
      status: () => Promise.resolve({ exigeLogin: false, autenticado: true, operador: null }),
      login: indisponivel,
      logout: () => Promise.resolve({ ok: true }),
      operators: () => Promise.resolve([]),
      addOperator: indisponivel,
      removeOperator: indisponivel
    },

    monitor: {
      getSnapshot: () => rpc('monitor:getSnapshot'),
      refresh: () => rpc('monitor:refresh'),
      touch: (id) => rpc('monitor:touch', id),
      onUpdate: (cb) => ouvir('monitor:update', cb),
      offUpdate: (fn) => {
        const s = ouvintes.get('monitor:update');
        if (s) s.delete(fn);
      }
    },

    vnc: {
      // O servidor resolve host/porta/senha pelo id do cadastro; o navegador só recebe um token de uso único.
      open: async (host, port, id) => {
        const r = await rpc('vnc:open', host, port, id);
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        return {
          ok: true,
          url: `${proto}://${location.host}/vnc?token=${r.token}`,
          password: r.password
        };
      },
      probe: (host, port) => rpc('vnc:probe', host, port)
    },

    // Captura de tela: no navegador o PNG vai para a pasta de downloads.
    capture: {
      save: (deviceName, dataUrl) => {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `tela_${String(deviceName).replace(/[^\w.-]+/g, '_')}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return Promise.resolve({ ok: true, path: a.download, dir: 'Downloads' });
      },
      showFile: indisponivel,
      openFolder: indisponivel
    },

    action: (type, host, opts) => rpc('action:run', type, host, opts),
    actionBatch: (type, ids, opts) => rpc('action:batch', type, ids, opts),
    wake: (mac) => rpc('wol:wake', mac),
    adList: indisponivel,

    report: {
      inventario: () => baixar('inventario.xlsx'),
      chamados: () => baixar('chamados.xlsx'),
      monitoramento: (formato, setor) =>
        baixar(
          formato === 'csv' ? 'monitoramento.csv' : 'monitoramento.xlsx',
          setor ? { setor } : null
        ),
      impressao: () => baixar('impressao.xlsx'),
      impressaoData: (months) => rpc('report:impressaoData', months),
      historico: indisponivel
    },
    qr: { generate: (text, width) => rpc('qr:generate', text, width) },

    printer: { read: (ip, deviceId) => rpc('printer:read', ip, deviceId) },
    openInEdge: (url) => {
      if (/^https?:\/\//i.test(url || '')) window.open(url, '_blank', 'noopener');
      return Promise.resolve({ ok: true });
    },

    // WhatsApp existe só no app desktop (a sessão do aparelho é de quem a conectou).
    whatsapp: {
      status: () => Promise.resolve({ status: 'disconnected', qr: null }),
      connect: indisponivel,
      connectWithCode: indisponivel,
      logout: indisponivel,
      send: indisponivel,
      onEvent: (cb) => cb,
      offEvent: () => {}
    }
    // (sem `web`: a configuração do acesso pelo navegador só existe no app desktop)
  };
})();
