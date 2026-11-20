'use strict';

/* ===================================================================
   CentralTI — controlador da UI (renderer)
   =================================================================== */

const State = {
  db: null,
  settings: null,
  view: 'dashboard',
  onLeave: null // cleanup da view atual (subscriptions, timers)
};

// Mesmo padrão do main (src/main/store.js → defaultDb). Usado quando não há tema salvo.
const DEFAULT_THEME = 'claro';

const TITLES = {
  dashboard: 'Dashboard',
  inventario: 'Inventário',
  monitoramento: 'Monitoramento',
  problemas: 'Problemas',
  relatorios: 'Relatórios',
  whatsapp: 'WhatsApp',
  config: 'Configurações'
};

/* ----------------------------- util ----------------------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, attrs = {}, html = '') => {
  const n = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') n.className = v;
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else n.setAttribute(k, v);
  });
  if (html) n.innerHTML = html;
  return n;
};

function flashSaved(msg = 'Salvo', extra = {}) {
  const hint = $('#savedHint');
  hint.textContent = '✓ ' + msg;
  hint.classList.toggle('clickable', !!extra.onClick);
  hint.onclick = extra.onClick || null;
  hint.classList.add('show');
  clearTimeout(flashSaved._t);
  flashSaved._t = setTimeout(() => hint.classList.remove('show'), extra.ms || 1400);
}

function uid() {
  return crypto.randomUUID();
}

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );

// Grava uma coleção e avisa o utilizador se falhar (em vez de perder em silêncio).
async function saveCol(name) {
  try {
    await window.api.setCollection(name, State.db[name]);
    return true;
  } catch (e) {
    alert(
      '⚠ Não foi possível gravar os dados (' +
        ((e && e.message) || 'erro') +
        ').\n\n' +
        'Verifique o antivírus/permissões da pasta. As alterações podem NÃO ter sido guardadas.'
    );
    return false;
  }
}

async function persist(name, opts = {}) {
  const ok = await saveCol(name);
  if (!ok) return false;
  if (opts.history) addHistory(opts.history);
  flashSaved(opts.msg);
  return true;
}

function addHistory(entry) {
  State.db.history.unshift({ id: uid(), ts: new Date().toISOString(), ...entry });
  if (State.db.history.length > 1000) State.db.history.length = 1000;
  saveCol('history');
}

/* ----------------------------- Modal ----------------------------- */

// Valor inicial de um campo. Num cadastro existente vale o que está guardado,
// inclusive vazio (senão um campo limpo voltaria ao padrão ao salvar). O padrão
// só entra quando o campo não tem valor guardado (cadastro novo).
function initialValue(f, values) {
  const v = values[f.name] !== undefined ? values[f.name] : (f.default ?? '');
  return v == null ? '' : String(v);
}

function openModal({
  title,
  message,
  fields,
  values = {},
  onSubmit,
  submitLabel = 'Salvar',
  onClose
}) {
  const back = el('div', { class: 'modal-backdrop' });
  const modal = el('div', { class: 'modal' });

  const head = el('div', { class: 'modal-head' }, `<h3>${esc(title)}</h3>`);
  const xBtn = el('button', { class: 'x', title: 'Fechar' }, '&times;');
  head.appendChild(xBtn);

  const body = el('div', { class: 'modal-body' });
  if (!fields.length) body.style.display = 'block'; // modal só de texto
  if (message) body.appendChild(el('p', { class: 'muted' }, esc(message)));

  fields.forEach((f) => {
    const wrap = el('label', { class: 'field' + (f.full ? ' full' : '') });
    wrap.appendChild(el('span', { class: f.required ? 'req' : '' }, esc(f.label)));
    let input;
    if (f.type === 'select') {
      input = el('select');
      const atual = initialValue(f, values);
      (f.options || []).forEach(([v, t]) => {
        const o = el('option', { value: v }, esc(t));
        if (atual === v) o.selected = true;
        input.appendChild(o);
      });
    } else if (f.type === 'textarea') {
      input = el('textarea');
      input.value = initialValue(f, values);
    } else {
      input = el('input', { type: f.type || 'text' });
      input.value = initialValue(f, values);
      if (f.placeholder) input.placeholder = f.placeholder;
    }
    input.name = f.name;
    wrap.appendChild(input);
    body.appendChild(wrap);
  });

  const foot = el('div', { class: 'modal-foot' });
  const cancel = el('button', { class: 'btn' }, 'Cancelar');
  const save = el('button', { class: 'btn btn-primary' }, esc(submitLabel));
  foot.appendChild(cancel);
  foot.appendChild(save);

  modal.appendChild(head);
  modal.appendChild(body);
  modal.appendChild(foot);
  back.appendChild(modal);
  document.body.appendChild(back);

  let done = false; // true quando enviado com sucesso (não dispara onClose)
  function onEsc(e) {
    if (e.key === 'Escape') close();
  }
  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onEsc);
    if (!done && onClose) onClose();
  };
  xBtn.onclick = close;
  cancel.onclick = close;
  back.addEventListener('click', (e) => {
    if (e.target === back) close();
  });
  document.addEventListener('keydown', onEsc);

  save.onclick = () => {
    const data = {};
    fields.forEach((f) => {
      const input = body.querySelector(`[name="${f.name}"]`);
      data[f.name] = (input.value || '').trim();
    });
    const missing = fields.filter((f) => f.required && !data[f.name]);
    if (missing.length) {
      const first = body.querySelector(`[name="${missing[0].name}"]`);
      first.focus();
      first.style.borderColor = 'var(--danger)';
      return;
    }
    done = true;
    onSubmit(data, close);
  };

  const firstInput = body.querySelector('input, select, textarea');
  if (firstInput) firstInput.focus();
}

function confirmDialog(msg, onYes, onNo) {
  openModal({
    title: 'Confirmar',
    message: msg,
    fields: [],
    submitLabel: 'Confirmar',
    onSubmit: (_d, close) => {
      close();
      onYes();
    },
    onClose: onNo
  });
}

/* ----------------------------- boot ----------------------------- */

async function boot() {
  State.db = await window.api.getAll();
  State.settings = await window.api.getSettings();
  applyTheme(State.settings.theme);

  const info = await window.api.appInfo();
  $('#appVersion').textContent = 'v' + info.version;

  // Login por PIN — só entra em cena se houver operador cadastrado.
  await exigirLoginSeNecessario();

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });

  // Banco mudou no processo principal (leitura SNMP automática): atualiza o
  // estado e re-renderiza só as views "calmas" — nunca no meio de um modal,
  // nem no Monitoramento (reiniciaria as transmissões VNC ao vivo) ou
  // Configurações/WhatsApp (perderia foco/estado de digitação).
  window.api.onDbChanged((db) => {
    State.db = db;
    const calm = ['dashboard', 'inventario', 'problemas', 'relatorios'].includes(State.view);
    if (calm && !document.querySelector('.modal-backdrop')) navigate(State.view);
  });

  // Clique numa notificação do Windows → vai direto para a view do aviso.
  window.api.onNavigate((view) => navigate(view));

  navigate('dashboard');
}

function applyTheme(theme) {
  const t = theme === 'claro' || theme === 'escuro' ? theme : DEFAULT_THEME;
  document.documentElement.setAttribute('data-theme', t);
}

/* ------------------------ operador (login por PIN) ------------------------ */

const Auth = { operador: null, exigeLogin: false };

/**
 * Pede o PIN quando há operadores cadastrados. Sem operadores, devolve logo —
 * é o que mantém as instalações atuais funcionando sem pedir nada.
 * O modal é propositalmente sem "Cancelar": ou entra, ou o app não abre.
 */
async function exigirLoginSeNecessario() {
  let st;
  try {
    st = await window.api.auth.status();
  } catch (_) {
    return; // se a autenticação falhar, não trava o app
  }
  Auth.exigeLogin = !!st.exigeLogin;
  Auth.operador = st.operador;
  if (!st.exigeLogin || st.autenticado) {
    atualizarBarraOperador();
    return;
  }

  await new Promise((resolve) => {
    const back = el('div', { class: 'modal-backdrop' });
    const modal = el('div', { class: 'modal' });
    modal.style.maxWidth = '380px';
    modal.innerHTML = `
      <div class="modal-head"><h3>Identifique-se</h3></div>
      <div class="modal-body" style="display:block">
        <p class="muted">Digite o seu PIN para usar o CentralTI. As ações ficam registadas em seu nome.</p>
        <label class="field full"><span>PIN</span>
          <input type="password" inputmode="numeric" autocomplete="off" id="pinInput" />
        </label>
        <p class="msg err" id="pinErr" style="display:none"></p>
      </div>
      <div class="modal-foot"></div>`;
    const foot = modal.querySelector('.modal-foot');
    const btn = el('button', { class: 'btn btn-primary' }, 'Entrar');
    foot.appendChild(btn);
    back.appendChild(modal);
    document.body.appendChild(back);

    const input = modal.querySelector('#pinInput');
    const erro = modal.querySelector('#pinErr');
    input.focus();

    const tentar = async () => {
      btn.disabled = true;
      const r = await window.api.auth.login(input.value);
      if (r && r.ok) {
        Auth.operador = r.operador;
        back.remove();
        atualizarBarraOperador();
        armarLogoutAutomatico();
        resolve();
        return;
      }
      erro.textContent = (r && r.error) || 'Não foi possível entrar.';
      erro.style.display = 'block';
      input.value = '';
      input.focus();
      btn.disabled = false;
    };
    btn.onclick = tentar;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') tentar();
    });
  });
}

/**
 * Sai da sessão sozinho após um tempo sem uso.
 *
 * Num PC partilhado, sem isto a auditoria é ficção: quem abre a app de manhã
 * fica a "assinar" tudo o que os colegas fizerem no resto do dia. Só liga
 * quando há operadores cadastrados; 0 nas Configurações desliga.
 */
const Inatividade = { timer: null, ligado: false };

function armarLogoutAutomatico() {
  const min = Number(State.settings && State.settings.autoLogoutMin);
  desarmarLogoutAutomatico();
  if (!Auth.exigeLogin || !Auth.operador || !(min > 0)) return;

  const reiniciar = () => {
    clearTimeout(Inatividade.timer);
    Inatividade.timer = setTimeout(async () => {
      // não interrompe alguém a meio de um formulário aberto
      if (document.querySelector('.modal-backdrop')) return reiniciar();
      await window.api.auth.logout();
      Auth.operador = null;
      atualizarBarraOperador();
      desarmarLogoutAutomatico();
      await exigirLoginSeNecessario();
      navigate(State.view);
    }, min * 60000);
  };

  ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'].forEach((ev) =>
    document.addEventListener(ev, reiniciar, { passive: true })
  );
  Inatividade.ligado = reiniciar;
  reiniciar();
}

function desarmarLogoutAutomatico() {
  clearTimeout(Inatividade.timer);
  Inatividade.timer = null;
  if (Inatividade.ligado) {
    ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'].forEach((ev) =>
      document.removeEventListener(ev, Inatividade.ligado)
    );
    Inatividade.ligado = false;
  }
}

/** Mostra na barra lateral quem está usando o app (e permite trocar). */
function atualizarBarraOperador() {
  const alvo = $('#appVersion');
  if (!alvo || !alvo.parentElement) return;
  let box = $('#operadorBox');
  if (!Auth.operador) {
    if (box) box.remove();
    return;
  }
  if (!box) {
    box = el('div', { class: 'operador-box', id: 'operadorBox' });
    alvo.parentElement.insertBefore(box, alvo);
  }
  box.innerHTML = `<span class="operador-nome" title="Operador ativo">${esc(Auth.operador.nome)}</span>`;
  const sair = el('button', { class: 'btn-link', title: 'Trocar de operador' }, 'trocar');
  sair.onclick = async () => {
    await window.api.auth.logout();
    Auth.operador = null;
    atualizarBarraOperador();
    await exigirLoginSeNecessario();
    navigate(State.view);
  };
  box.appendChild(sair);
}

function navigate(view) {
  if (State.onLeave) {
    try {
      State.onLeave();
    } catch (_) {}
    State.onLeave = null;
  }

  State.view = view;
  document
    .querySelectorAll('.nav-item')
    .forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#viewTitle').textContent = TITLES[view] || view;

  const root = $('#view');
  root.innerHTML = '';
  (
    ({
      dashboard: renderDashboard,
      inventario: renderInventario,
      monitoramento: renderMonitoramento,
      problemas: renderProblemas,
      relatorios: renderRelatorios,
      whatsapp: renderWhatsapp,
      config: renderConfig
    })[view] || renderDashboard
  )(root);
}

/* ----------------------------- Dashboard ----------------------------- */

function renderDashboard(root) {
  const { devices = [], toners = [] } = State.db;
  const maquinas = devices.filter((d) => d.tipo === 'maquina').length;
  const impressoras = devices.filter((d) => d.tipo === 'impressora').length;
  const tonersEstoque = toners.filter(
    (t) => t.status === 'Em estoque' || t.status === 'Em uso'
  ).length;
  // Mesma regra das Pendências: estoque = só toners "Em estoque".
  const baixos = modelosComEstoqueBaixo().length;

  const cards = [
    {
      label: 'Máquinas',
      value: maquinas,
      accent: 'var(--primary)',
      ico: '<path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z"/>'
    },
    {
      label: 'Impressoras',
      value: impressoras,
      accent: 'var(--ok)',
      ico: '<path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z"/>'
    },
    {
      label: 'Toners cadastrados',
      value: tonersEstoque,
      accent: 'var(--warn)',
      ico: '<path d="M20 8h-3V4H3c-1.1 0-2 .9-2 2v11h2c0 1.66 1.34 3 3 3s3-1.34 3-3h6c0 1.66 1.34 3 3 3s3-1.34 3-3h2v-5l-3-4zM6 18.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/>'
    },
    {
      label: 'Modelos c/ estoque baixo',
      value: baixos,
      accent: 'var(--danger)',
      ico: '<path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/>'
    }
  ];

  const grid = el('div', { class: 'cards' });
  cards.forEach((c) => {
    grid.appendChild(
      el(
        'div',
        { class: 'card', style: `--accent:${c.accent}` },
        `
      <div class="card-top">
        <div class="card-ico"><svg viewBox="0 0 24 24">${c.ico}</svg></div>
      </div>
      <div class="card-value">${c.value}</div>
      <div class="card-label">${c.label}</div>
    `
      )
    );
  });
  root.appendChild(grid);

  renderPendencias(root);

  const isEmpty = devices.length === 0 && toners.length === 0;
  root.appendChild(
    el(
      'div',
      { class: 'panel' },
      `
    <h2>Bem-vindo ao CentralTI</h2>
    <p class="muted">
      Plataforma única de TI do hospital: o <strong>inventário</strong> (máquinas,
      impressoras e toners) e o <strong>monitoramento ao vivo</strong> das máquinas
      no mesmo cadastro.
    </p>
    ${isEmpty ? '<p class="muted">Ainda não há dados. Vá em <strong>Inventário</strong> para cadastrar a primeira máquina.</p>' : ''}
  `
    )
  );
}

/* ----------------------------- Inventário ----------------------------- */

const Inv = { seg: 'maquina', search: '', setor: '' };

const ICONS = {
  maquina:
    '<path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z"/>',
  impressora:
    '<path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z"/>',
  toner:
    '<path d="M20 8h-3V4H3c-1.1 0-2 .9-2 2v11h2c0 1.66 1.34 3 3 3s3-1.34 3-3h6c0 1.66 1.34 3 3 3s3-1.34 3-3h2v-5l-3-4zM6 18.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/>'
};

const SEGMENTS = [
  { key: 'maquina', label: 'Máquinas', coll: 'devices' },
  { key: 'impressora', label: 'Impressoras', coll: 'devices' },
  { key: 'toner', label: 'Toners', coll: 'toners' }
];

const SCHEMAS = {
  maquina: [
    { name: 'nome', label: 'Nome / Etiqueta', required: true, placeholder: 'Ex.: PC-RECEPCAO-01' },
    { name: 'setor', label: 'Setor', placeholder: 'Ex.: Recepção' },
    { name: 'host', label: 'Host (IP ou nome p/ monitorar)', placeholder: 'Ex.: 192.168.0.50' },
    { name: 'vncPorta', label: 'Porta VNC', placeholder: 'Padrão: 5900', default: '5900' },
    { name: 'vncSenha', label: 'Senha VNC', type: 'password', default: 'teste' },
    {
      name: 'mac',
      label: 'MAC (para ligar pela rede)',
      placeholder: 'Ex.: 00-1A-2B-3C-4D-5E'
    },
    { name: 'usuario', label: 'Usuário' },
    { name: 'patrimonio', label: 'Patrimônio' },
    { name: 'obs', label: 'Observações', type: 'textarea', full: true }
  ],
  impressora: [
    { name: 'nome', label: 'Nome / Etiqueta', required: true, placeholder: 'Ex.: IMP-FARMACIA' },
    { name: 'setor', label: 'Setor' },
    { name: 'modelo', label: 'Modelo', placeholder: 'Ex.: HP LaserJet M428' },
    { name: 'ip', label: 'IP' },
    { name: 'serie', label: 'Número de série' },
    { name: 'patrimonio', label: 'Patrimônio' },
    { name: 'tonerModelo', label: 'Toner que usa', placeholder: 'Ex.: HP CF259A' },
    { name: 'obs', label: 'Observações', type: 'textarea', full: true }
  ],
  toner: [
    { name: 'marca', label: 'Marca', required: true, placeholder: 'Ex.: HP' },
    { name: 'modelo', label: 'Modelo', required: true, placeholder: 'Ex.: CF259A' },
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      default: 'Em estoque',
      options: [
        ['Em estoque', 'Em estoque'],
        ['Em uso', 'Em uso'],
        ['Descartado', 'Descartado']
      ]
    },
    { name: 'setor', label: 'Setor' },
    { name: 'impressora', label: 'Impressora (se em uso)' },
    { name: 'obs', label: 'Observações', type: 'textarea', full: true }
  ]
};

function invItems(seg) {
  if (seg === 'toner') return State.db.toners;
  return State.db.devices.filter((d) => d.tipo === seg);
}

function invFiltered() {
  const seg = Inv.seg;
  const q = Inv.search.toLowerCase();
  return invItems(seg).filter((it) => {
    if (Inv.setor && (it.setor || '') !== Inv.setor) return false;
    if (!q) return true;
    // só campos de texto/número: não varre a senha VNC nem objetos internos
    // (ex.: o resultado SNMP, que viraria "[object Object]" e casaria com "object").
    return Object.entries(it).some(
      ([k, v]) =>
        k !== 'vncSenha' &&
        v !== null &&
        typeof v !== 'object' &&
        String(v).toLowerCase().includes(q)
    );
  });
}

/* ----------------------------- Estoque de toner ----------------------------- */

// Contagem por modelo (toners não descartados). "estoque" = só 'Em estoque';
// "emUso" = instalados agora. Modelos só com toners "Em uso" aparecem com estoque 0.
function stockByModel() {
  const map = {};
  State.db.toners.forEach((t) => {
    if (t.status === 'Descartado') return;
    const key = `${t.marca || ''} ${t.modelo || ''}`.trim() || '—';
    const m = (map[key] = map[key] || { estoque: 0, emUso: 0 });
    if (t.status === 'Em estoque') m.estoque++;
    else if (t.status === 'Em uso') m.emUso++;
  });
  return map;
}

// Modelos abaixo do mínimo configurado (usado pelo Dashboard e pelas Pendências).
function modelosComEstoqueBaixo() {
  const low = State.settings.lowStockThreshold ?? 2;
  return Object.entries(stockByModel()).filter(([, m]) => m.estoque < low);
}

function renderInventario(root) {
  renderPendencias(root);
  if (Inv.seg === 'toner') renderTonerStock(root);

  const seg = el('div', { class: 'segment' });
  SEGMENTS.forEach((s) => {
    const b = el(
      'button',
      { class: Inv.seg === s.key ? 'active' : '' },
      `<svg viewBox="0 0 24 24">${ICONS[s.key]}</svg>${s.label}`
    );
    b.onclick = () => {
      Inv.seg = s.key;
      Inv.search = '';
      Inv.setor = '';
      navigate('inventario');
    };
    seg.appendChild(b);
  });
  root.appendChild(seg);

  // contadores de chamados (toner/manutenção) no topo das Impressoras
  if (Inv.seg === 'impressora') {
    const cs = chamadoStats();
    const bar = el('div', { class: 'rel-summary' });
    [
      [cs.mesToner, 'Trocas de toner (mês)', 'var(--warn)'],
      [cs.mesReparo, 'Manutenções (mês)', 'var(--primary)'],
      [cs.totToner, 'Toner (total)', 'var(--text-dim)'],
      [cs.totReparo, 'Manutenção (total)', 'var(--text-dim)']
    ].forEach(([v, l, c]) => {
      bar.appendChild(
        el(
          'div',
          { class: 'rel-stat' },
          `<span class="rel-stat-val" style="color:${c}">${v}</span><span class="rel-stat-lbl">${l}</span>`
        )
      );
    });
    root.appendChild(bar);
  }

  const toolbar = el('div', { class: 'toolbar' });
  const search = el(
    'div',
    { class: 'search' },
    '<svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 10-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0A4.5 4.5 0 1114 9.5 4.5 4.5 0 019.5 14z"/></svg>'
  );
  const searchInput = el('input', { type: 'text', placeholder: 'Buscar...' });
  searchInput.value = Inv.search;
  searchInput.oninput = () => {
    Inv.search = searchInput.value;
    refreshTable();
  };
  search.appendChild(searchInput);
  toolbar.appendChild(search);

  const setores = [
    ...new Set(
      invItems(Inv.seg)
        .map((i) => i.setor)
        .filter(Boolean)
    )
  ].sort();
  const setorSel = el('select');
  setorSel.appendChild(el('option', { value: '' }, 'Todos os setores'));
  setores.forEach((s) => {
    const o = el('option', { value: s }, s);
    if (Inv.setor === s) o.selected = true;
    setorSel.appendChild(o);
  });
  setorSel.onchange = () => {
    Inv.setor = setorSel.value;
    refreshTable();
  };
  toolbar.appendChild(setorSel);

  if (Inv.seg === 'impressora') {
    const snmpAll = el(
      'button',
      { class: 'btn' },
      '<svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.96 7.96 0 0012 4a8 8 0 108 8h-2a6 6 0 11-6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg> Atualizar contadores'
    );
    snmpAll.onclick = () => readAllPrinters(snmpAll);
    toolbar.appendChild(snmpAll);
  }

  const novoBtn = el(
    'button',
    { class: 'btn btn-primary' },
    '<svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg> Novo'
  );
  novoBtn.onclick = () => openItemForm(Inv.seg);
  toolbar.appendChild(novoBtn);

  // Importar do AD só faz sentido para máquinas (o AD não conhece impressoras
  // nem toners do inventário).
  if (Inv.seg === 'maquina') {
    const adBtn = el('button', { class: 'btn' }, 'Importar do AD');
    adBtn.title = 'Trazer as máquinas do domínio Windows (Active Directory)';
    adBtn.onclick = () => importarDoAd(adBtn);
    toolbar.appendChild(adBtn);
  }

  root.appendChild(toolbar);

  const panel = el('div', { class: 'panel' });
  panel.id = 'tablePanel';
  root.appendChild(panel);
  refreshTable();
}

function refreshTable() {
  const panel = $('#tablePanel');
  if (!panel) return;
  panel.innerHTML = '';
  const items = invFiltered();
  const total = invItems(Inv.seg).length;

  const count = el(
    'div',
    { class: 'result-count' },
    `Mostrando ${items.length} de ${total} ${SEGMENTS.find((s) => s.key === Inv.seg).label.toLowerCase()}`
  );
  count.style.marginBottom = '12px';
  panel.appendChild(count);

  if (!items.length) {
    panel.appendChild(
      el(
        'div',
        { class: 'empty' },
        `
      <svg viewBox="0 0 24 24">${ICONS[Inv.seg]}</svg>
      <p>${total === 0 ? 'Nada cadastrado ainda.' : 'Nenhum resultado para o filtro.'}</p>
    `
      )
    );
    return;
  }

  const cols = {
    maquina: ['Nome', 'Setor', 'Host', 'Usuário'],
    impressora: ['Nome', 'Setor', 'Modelo', 'IP', 'Toner', 'Contador'],
    toner: ['Marca / Modelo', 'Status', 'Setor', 'Impressora']
  }[Inv.seg];

  const tbl = el('table', { class: 'tbl' });
  tbl.appendChild(
    el('thead', {}, `<tr>${cols.map((c) => `<th>${c}</th>`).join('')}<th></th></tr>`)
  );
  const tbody = el('tbody');

  items.forEach((it) => {
    const tr = el('tr');
    let cells = '';
    if (Inv.seg === 'maquina') {
      cells = `<td><strong>${esc(it.nome)}</strong></td><td>${esc(it.setor) || '—'}</td>
               <td>${esc(it.host) || '—'}</td><td>${esc(it.usuario) || '—'}</td>`;
    } else if (Inv.seg === 'impressora') {
      const ipCell = it.ip
        ? `<button class="link-ip" title="Abrir ${esc(it.ip)} no Edge">${esc(it.ip)}</button>`
        : '—';
      const cont =
        it.snmp && it.snmp.counter != null ? Number(it.snmp.counter).toLocaleString('pt-BR') : '—';
      cells = `<td><strong>${esc(it.nome)}</strong></td><td>${esc(it.setor) || '—'}</td>
               <td>${esc(it.modelo) || '—'}</td><td>${ipCell}</td>
               <td>${tonerSummary(it.snmp)}</td><td>${cont}</td>`;
    } else {
      const st = it.status || 'Em estoque';
      const cls = st === 'Em uso' ? 'ok' : st === 'Descartado' ? 'dim' : 'warn';
      cells = `<td><strong>${esc(it.marca)} ${esc(it.modelo)}</strong></td>
               <td><span class="badge ${cls}">${esc(st)}</span></td>
               <td>${esc(it.setor) || '—'}</td><td>${esc(it.impressora) || '—'}</td>`;
    }

    let extraBtns = '';
    if (Inv.seg === 'impressora') {
      extraBtns =
        `<button class="icon-btn whats" title="Pedir toner / reparo (WhatsApp)"><svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg></button>` +
        `<button class="icon-btn snmp" title="Ler toner/contador (SNMP)"><svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.96 7.96 0 0012 4a8 8 0 108 8h-2a6 6 0 11-6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg></button>`;
    }
    tr.innerHTML =
      cells +
      `<td><div class="actions">${extraBtns}
      <button class="icon-btn edit" title="Editar"><svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg></button>
      <button class="icon-btn del"  title="Remover"><svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg></button>
    </div></td>`;
    tr.querySelector('.edit').onclick = () => openItemForm(Inv.seg, it);
    tr.querySelector('.del').onclick = () => removeItem(Inv.seg, it);
    const ipBtn = tr.querySelector('.link-ip');
    if (ipBtn) ipBtn.onclick = () => window.api.openInEdge('http://' + it.ip);
    const sBtn = tr.querySelector('.snmp');
    if (sBtn) {
      if (it.snmp && it.snmp.at)
        sBtn.title = `Última leitura: ${fmtTime(it.snmp.at)}${it.snmp.ok ? '' : ' (sem resposta)'}`;
      sBtn.onclick = () => readPrinterSnmp(it, sBtn);
    }
    const wBtn = tr.querySelector('.whats');
    if (wBtn) wBtn.onclick = (e) => printerWhatsMenu(e.clientX, e.clientY, it);
    tbody.appendChild(tr);
  });
  tbl.appendChild(tbody);
  panel.appendChild(tbl);
}

/**
 * Traz as máquinas do domínio. Mostra só as que ainda NÃO estão no inventário e
 * deixa escolher quais entram — importar tudo por cima apagaria/duplicaria o
 * trabalho de quem cadastrou à mão.
 */
async function importarDoAd(btn) {
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = 'Consultando o domínio…';
  let r;
  try {
    r = await window.api.adList();
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }

  if (!r || !r.ok) {
    alert((r && r.error) || 'Não foi possível consultar o Active Directory.');
    return;
  }
  if (!r.novas.length) {
    alert(
      r.total
        ? `O domínio tem ${r.total} máquina(s) e todas já estão no inventário.`
        : 'Nenhuma máquina encontrada no domínio.'
    );
    return;
  }

  const back = el('div', { class: 'modal-backdrop' });
  const modal = el('div', { class: 'modal' });
  modal.style.maxWidth = '640px';
  modal.innerHTML = `
    <div class="modal-head"><h3>Importar do Active Directory</h3><button class="x" title="Fechar">&times;</button></div>
    <div class="modal-body" style="display:block">
      <p class="muted">${r.novas.length} máquina(s) no domínio ainda não estão no inventário${
        r.jaExistem ? ` (${r.jaExistem} já estavam)` : ''
      }. Escolha as que quer cadastrar:</p>
      <div class="ad-list"></div>
    </div>
    <div class="modal-foot"></div>`;
  const lista = modal.querySelector('.ad-list');
  lista.innerHTML = r.novas
    .map(
      (c, i) =>
        `<label class="ad-item"><input type="checkbox" data-i="${i}" checked />
         <span><strong>${esc(c.nome)}</strong>${c.setor ? ` · ${esc(c.setor)}` : ''}
         <small class="muted">${esc(c.host)}</small></span></label>`
    )
    .join('');

  const foot = modal.querySelector('.modal-foot');
  const cancelar = el('button', { class: 'btn' }, 'Cancelar');
  const importar = el('button', { class: 'btn btn-primary' }, 'Importar selecionadas');
  foot.appendChild(cancelar);
  foot.appendChild(importar);
  back.appendChild(modal);
  document.body.appendChild(back);

  const fechar = () => back.remove();
  cancelar.onclick = fechar;
  modal.querySelector('.x').onclick = fechar;

  importar.onclick = async () => {
    const escolhidas = [...lista.querySelectorAll('input:checked')].map(
      (i) => r.novas[+i.dataset.i]
    );
    if (!escolhidas.length) return fechar();
    escolhidas.forEach((c) => {
      State.db.devices.push({
        id: uid(),
        tipo: 'maquina',
        nome: c.nome,
        setor: c.setor || '',
        host: c.host || c.nome,
        vncPorta: '5900',
        vncSenha: 'teste',
        usuario: '',
        patrimonio: '',
        obs: c.obs || '',
        criadoEm: new Date().toISOString()
      });
    });
    const ok = await saveCol('devices');
    fechar();
    if (ok) {
      flashSaved(`${escolhidas.length} máquina(s) importada(s)`);
      addHistory({ tipo: 'Importação', alvo: `${escolhidas.length} máquina(s) do AD` });
      navigate('inventario');
    }
  };
}

function openItemForm(seg, item = null) {
  const segLabel = SEGMENTS.find((s) => s.key === seg).label.replace(/s$/, '');
  openModal({
    title: (item ? 'Editar ' : 'Novo ') + segLabel.toLowerCase(),
    fields: SCHEMAS[seg],
    values: item || {},
    onSubmit: (data, close) => {
      if (seg === 'toner') {
        if (item) {
          Object.assign(item, data);
        } else {
          State.db.toners.push({ id: uid(), criadoEm: new Date().toISOString(), ...data });
        }
        persist('toners', {
          msg: item ? 'Toner atualizado' : 'Toner cadastrado',
          history: {
            tipo: item ? 'Edição' : 'Cadastro',
            alvo: `Toner ${data.marca} ${data.modelo}`
          }
        });
      } else {
        if (item) {
          Object.assign(item, data);
        } else {
          State.db.devices.push({
            id: uid(),
            tipo: seg,
            criadoEm: new Date().toISOString(),
            ...data
          });
        }
        persist('devices', {
          msg: item ? 'Atualizado' : 'Cadastrado',
          history: { tipo: item ? 'Edição' : 'Cadastro', alvo: `${segLabel} ${data.nome}` }
        });
      }
      close();
      navigate('inventario');
    }
  });
}

function removeItem(seg, item) {
  const nome = seg === 'toner' ? `${item.marca} ${item.modelo}` : item.nome;
  confirmDialog(`Remover "${nome}"? Esta ação não pode ser desfeita.`, () => {
    if (seg === 'toner') {
      State.db.toners = State.db.toners.filter((t) => t.id !== item.id);
      persist('toners', { msg: 'Removido', history: { tipo: 'Remoção', alvo: `Toner ${nome}` } });
    } else {
      State.db.devices = State.db.devices.filter((d) => d.id !== item.id);
      persist('devices', { msg: 'Removido', history: { tipo: 'Remoção', alvo: `${seg} ${nome}` } });
    }
    navigate('inventario');
  });
}

/* --------------------- impressoras: SNMP + Edge --------------------- */

function tonerSummary(snmp) {
  if (!snmp || !snmp.toners || !snmp.toners.length) {
    return snmp && snmp.error
      ? `<span class="muted" title="${esc(snmp.error)}">sem SNMP</span>`
      : '—';
  }
  const title = esc(
    snmp.toners
      .map((t) => `${t.desc}: ${t.pct >= 0 ? t.pct + '%' : t.pct === -3 ? 'OK' : '?'}`)
      .join(' · ')
  );
  const known = snmp.toners.filter((t) => typeof t.pct === 'number' && t.pct >= 0);
  if (!known.length) {
    return snmp.toners.some((t) => t.pct === -3)
      ? `<span class="badge ok" title="${title}">OK</span>`
      : '—';
  }
  const min = Math.min(...known.map((t) => t.pct));
  const cls = min < 10 ? 'danger' : min < 25 ? 'warn' : 'ok';
  return `<span class="badge ${cls}" title="${title}">${min}%</span>`;
}

async function readPrinterSnmp(device, btn) {
  if (!device.ip) {
    alert('Esta impressora não tem IP cadastrado.');
    return;
  }
  if (btn) {
    btn.disabled = true;
    btn.classList.add('spin');
  }
  try {
    // Leitura SNMP — erro aqui significa que a impressora não respondeu
    device.snmp = await window.api.printer.read(device.ip, device.id);
  } catch (e) {
    device.snmp = { ok: false, error: e.message || 'erro', at: new Date().toISOString() };
  }
  try {
    // Guarda — erro aqui não apaga os dados lidos acima
    await window.api.setCollection('devices', State.db.devices);
  } catch (_) {}
  refreshTable();
  flashSaved(device.snmp && device.snmp.ok ? 'Lido: ' + device.nome : 'Sem SNMP em ' + device.ip);
}

async function readAllPrinters(btn) {
  const lista = State.db.devices.filter((d) => d.tipo === 'impressora' && d.ip);
  if (!lista.length) {
    alert('Nenhuma impressora com IP cadastrado.');
    return;
  }
  const orig = btn.innerHTML;
  btn.disabled = true;
  let ok = 0,
    fail = 0;
  try {
    // Leituras em paralelo (lotes de 5) — muito mais rápido que sequencial
    const BATCH = 5;
    for (let i = 0; i < lista.length; i += BATCH) {
      const lote = lista.slice(i, i + BATCH);
      btn.innerHTML = `Lendo ${Math.min(i + BATCH, lista.length)}/${lista.length}…`;
      await Promise.all(
        lote.map(async (p) => {
          try {
            p.snmp = await window.api.printer.read(p.ip, p.id);
            if (p.snmp.ok) ok++;
            else fail++;
          } catch (e) {
            p.snmp = { ok: false, error: e.message || 'erro', at: new Date().toISOString() };
            fail++;
          }
        })
      );
      try {
        await window.api.setCollection('devices', State.db.devices);
      } catch (_) {}
      refreshTable();
    }
    flashSaved(`Contadores: ${ok} lidos, ${fail} sem resposta`);
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

// Estatísticas de chamados (toner/manutenção) a partir do histórico.
function chamadoStats() {
  const now = new Date();
  const ym = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const s = { mesToner: 0, mesReparo: 0, totToner: 0, totReparo: 0, abertos: 0 };
  (State.db.history || []).forEach((h) => {
    if (h.tipo !== 'Chamado') return;
    if (h.status !== 'resolvido') s.abertos++;
    const noMes = (h.ts || '').slice(0, 7) === ym;
    if (h.kind === 'toner') {
      s.totToner++;
      if (noMes) s.mesToner++;
    } else if (h.kind === 'reparo') {
      s.totReparo++;
      if (noMes) s.mesReparo++;
    }
  });
  return s;
}

/* --------------------- pedidos via WhatsApp --------------------- */

function sanitizeWhats(num) {
  let d = String(num || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length <= 11) d = '55' + d; // adiciona DDI do Brasil se faltar
  return d;
}

// Confirma e ENVIA a mensagem automaticamente pelo bot do WhatsApp.
// meta = { kind: 'toner'|'reparo', device } — registra o chamado no histórico.
async function confirmAndSend(text, titulo, meta = {}) {
  const fornecedor = State.settings.fornecedorNome || 'FG Copiadora';
  const num = sanitizeWhats(State.settings.fornecedorWhats);
  if (!num) {
    alert('Configure o WhatsApp da ' + fornecedor + ' em Configurações.');
    navigate('config');
    return;
  }
  const st = await window.api.whatsapp.status();
  if (st.status !== 'connected') {
    alert('O WhatsApp não está conectado. Vá na aba WhatsApp e clique em "Conectar".');
    navigate('whatsapp');
    return;
  }

  const back = el('div', { class: 'modal-backdrop' });
  const modal = el('div', { class: 'modal' });
  modal.style.maxWidth = '460px';
  modal.innerHTML = `
    <div class="modal-head"><h3>${esc(titulo || 'Enviar para ' + fornecedor)}</h3><button class="x" title="Fechar">&times;</button></div>
    <div class="modal-body" style="display:block">
      <p class="muted">Enviar para <b>${esc(fornecedor)}</b> pelo WhatsApp:</p>
      <div class="whats-msg-preview">${esc(text)}</div>
    </div>
    <div class="modal-foot"></div>`;
  back.appendChild(modal);
  document.body.appendChild(back);

  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onEsc);
  };
  function onEsc(e) {
    if (e.key === 'Escape') close();
  }
  document.addEventListener('keydown', onEsc);
  modal.querySelector('.x').onclick = close;
  back.addEventListener('click', (e) => {
    if (e.target === back) close();
  });

  const foot = modal.querySelector('.modal-foot');
  const cancel = el('button', { class: 'btn' }, 'Cancelar');
  cancel.onclick = close;
  const send = el('button', { class: 'btn btn-primary' }, 'Enviar');
  let _sending = false; // guarda contra duplo envio
  // Dá baixa de 1 toner do estoque (se for pedido de troca) e registra o chamado.
  // Separado do envio: o Baileys às vezes ENTREGA a mensagem mas falha o ack
  // (ligação instável) → não podemos perder o registo nesses casos.
  async function registrarBaixaEChamado() {
    let tonerDescontado = null;
    if (meta.kind === 'toner' && meta.device && meta.device.tonerModelo) {
      const modelo = meta.device.tonerModelo.trim().toLowerCase();
      // 1) O toner que estava "Em uso" nesta impressora foi gasto na troca →
      //    passa a "Descartado" (sai do "Em uso", mas fica registado p/ consumo).
      let descartou = false;
      State.db.toners.forEach((t) => {
        if (t.status === 'Em uso' && (t.impressora || '') === meta.device.nome) {
          t.status = 'Descartado';
          t.descartadoEm = new Date().toISOString();
          descartou = true;
        }
      });
      // 2) Tira um novo do estoque (do modelo da impressora) e marca "Em uso".
      //    Guarda contra modelo vazio/só espaços: includes('') casaria com QUALQUER
      //    toner (baixa errada). Só procura quando há um modelo real.
      const idx = modelo
        ? State.db.toners.findIndex(
            (t) =>
              t.status === 'Em estoque' &&
              `${t.marca || ''} ${t.modelo || ''}`.trim().toLowerCase().includes(modelo)
          )
        : -1;
      if (idx >= 0) {
        State.db.toners[idx].status = 'Em uso';
        State.db.toners[idx].impressora = meta.device.nome;
        State.db.toners[idx].setor = meta.device.setor || '';
        tonerDescontado = `${State.db.toners[idx].marca} ${State.db.toners[idx].modelo}`;
      }
      // Persiste se houve descarte e/ou nova baixa.
      if (descartou || idx >= 0) await saveCol('toners');
    }
    const descricao =
      meta.kind === 'reparo'
        ? meta.descricao || ''
        : 'Toner: ' + (tonerDescontado || (meta.device && meta.device.tonerModelo) || '—');
    addHistory({
      tipo: 'Chamado',
      kind: meta.kind || '',
      alvo: meta.device ? meta.device.nome : titulo || 'Pedido',
      setor: meta.device ? meta.device.setor || '' : '',
      titulo: titulo || 'Pedido',
      descricao,
      toner: tonerDescontado || undefined,
      status: 'aberto' // fechado depois em Relatórios → Chamados ("Resolver")
    });
    // Re-renderiza a vista atual p/ atualizar já os contadores (toner/chamados)
    // e o stock — sem isto o ecrã só mudava ao trocar de aba e voltar.
    try {
      navigate(State.view);
    } catch (_) {}
  }

  send.onclick = async () => {
    if (_sending) return;
    _sending = true;
    send.disabled = true;
    send.textContent = 'Enviando…';
    // Numa rede instável o envio pode PENDURAR (o Baileys entrega a mensagem mas
    // a promessa nunca resolve) — corremos com timeout p/ a UI não ficar presa.
    let r;
    try {
      r = await Promise.race([
        window.api.whatsapp.send(State.settings.fornecedorWhats, text),
        new Promise((resolve) =>
          setTimeout(() => resolve({ ok: false, error: 'sem confirmação em 15s (timeout)' }), 15000)
        )
      ]);
    } catch (e) {
      r = { ok: false, error: (e && e.message) || 'erro' };
    }
    if (r && r.ok) {
      flashSaved('Enviado para ' + fornecedor);
      await registrarBaixaEChamado();
      close();
    } else {
      // Envio não confirmado: a mensagem pode ter saído na mesma (ligação instável).
      // Pergunta se deve registar o chamado/baixa de toner mesmo assim.
      const msgErro = (r && r.error) || 'erro desconhecido';
      const registar = confirm(
        'Não consegui confirmar a entrega no WhatsApp (' +
          msgErro +
          ').\n\n' +
          'Com ligação instável, a mensagem costuma chegar ao fornecedor mesmo assim.\n\n' +
          'Registar a troca de toner / chamado mesmo assim?'
      );
      if (registar) {
        await registrarBaixaEChamado();
        flashSaved('Registado (envio não confirmado)');
        close();
      } else {
        _sending = false;
        send.disabled = false;
        send.textContent = 'Enviar';
      }
    }
  };
  foot.appendChild(cancel);
  foot.appendChild(send);
}

function printerInfoLines(d) {
  const contador =
    d.snmp && d.snmp.counter != null ? Number(d.snmp.counter).toLocaleString('pt-BR') : '—';
  const serie = d.serie || (d.snmp && d.snmp.serial) || '—';
  return (
    `🖨️ Impressora: ${d.nome}\n` +
    `🏥 Setor: ${d.setor || '—'}\n` +
    `📋 Modelo: ${d.modelo || '—'}\n` +
    `🔢 Nº de série: ${serie}\n` +
    `📄 Contador: ${contador}`
  );
}

// Pedido de troca de toner — usado no menu da impressora E nas pendências
// do dashboard (alerta de toner baixo).
function sendTonerRequest(device) {
  const fornecedor = State.settings.fornecedorNome || 'FG Copiadora';
  confirmAndSend(
    `Olá, ${fornecedor}! Solicito *troca de toner*:\n\n` +
      printerInfoLines(device) +
      `\n🎨 Toner: ${device.tonerModelo || '—'}`,
    'Pedir troca de toner',
    { kind: 'toner', device }
  );
}

function printerWhatsMenu(x, y, device) {
  closeCtxMenu();
  const menu = el('div', { class: 'ctx-menu' });
  const item = (label, svg, handler) => {
    const b = el('button', {}, `<svg viewBox="0 0 24 24">${svg}</svg>${label}`);
    b.onclick = () => {
      closeCtxMenu();
      handler();
    };
    return b;
  };

  menu.appendChild(
    item(
      'Pedir troca de toner',
      '<path d="M20 8h-3V4H3c-1.1 0-2 .9-2 2v11h2c0 1.66 1.34 3 3 3s3-1.34 3-3h6c0 1.66 1.34 3 3 3s3-1.34 3-3h2v-5l-3-4zM6 18.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/>',
      () => sendTonerRequest(device)
    )
  );
  menu.appendChild(
    item(
      'Solicitar reparo / manutenção',
      '<path d="M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z"/>',
      () => promptRepair(device)
    )
  );

  menu.style.left = '0px';
  menu.style.top = '0px';
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
  setTimeout(() => document.addEventListener('click', closeCtxMenu, { once: true }), 0);
}

function promptRepair(device) {
  const fornecedor = State.settings.fornecedorNome || 'FG Copiadora';
  openModal({
    title: 'Solicitar reparo — ' + device.nome,
    fields: [
      {
        name: 'problema',
        label: 'Descreva o problema',
        type: 'textarea',
        full: true,
        required: true,
        placeholder: 'Ex.: puxando 2 folhas, manchando a impressão, atolando papel, não liga…'
      }
    ],
    submitLabel: 'Enviar no WhatsApp',
    onSubmit: (data, close) => {
      close();
      confirmAndSend(
        `Olá, ${fornecedor}! Solicito *reparo/manutenção*:\n\n` +
          printerInfoLines(device) +
          `\n\n⚠️ Problema: ${data.problema}`,
        'Solicitar reparo',
        { kind: 'reparo', device, descricao: data.problema }
      );
    }
  });
}

/* --------------------- aba WhatsApp (bot: conecta 1x e envia automático) --------------------- */

const WA_STATUS_TXT = {
  connected: '🟢 Conectado',
  connecting: '🟡 Conectando…',
  qr: '🟡 Aguardando leitura do QR',
  pairing: '🟡 Aguardando código no telefone',
  disconnected: '🔴 Desconectado'
};

async function renderWhatsapp(root) {
  const panel = el('div', { class: 'panel' });
  panel.style.textAlign = 'center';
  panel.appendChild(el('h2', {}, 'WhatsApp — envio automático'));
  const statusEl = el('div', { class: 'wa-status' });
  const body = el('div', {});
  panel.appendChild(statusEl);
  panel.appendChild(body);
  root.appendChild(panel);

  const render = async (st) => {
    statusEl.textContent = WA_STATUS_TXT[st.status] || st.status;
    statusEl.className = 'wa-status ' + st.status;
    body.innerHTML = '';

    // Botão "Ligar com número" (código de 8 dígitos) — alternativa ao QR (iPhone).
    const openCodeModal = () =>
      openModal({
        title: 'Ligar com número de telefone',
        fields: [
          {
            name: 'fone',
            label: 'Número do WhatsApp a ligar (com DDD)',
            required: true,
            placeholder: 'Ex.: 11 99999-9999'
          }
        ],
        submitLabel: 'Gerar código',
        onSubmit: async (data, close) => {
          close();
          const r = await window.api.whatsapp.connectWithCode(data.fone);
          if (r && !r.ok) alert('Não foi possível iniciar: ' + (r.error || 'erro'));
        }
      });
    const codeBtn = () => {
      const b = el('button', { class: 'btn' }, 'Ligar com número (iPhone)');
      b.style.marginLeft = '8px';
      b.onclick = openCodeModal;
      return b;
    };

    if (st.status === 'connected') {
      body.appendChild(
        el(
          'p',
          { class: 'muted' },
          'Conectado. Os botões de Toner/Reparo nas impressoras enviam o pedido automaticamente para o fornecedor.'
        )
      );
      const out = el('button', { class: 'btn btn-danger' }, 'Desconectar / trocar número');
      out.onclick = () =>
        confirmDialog('Desconectar este WhatsApp do CentralTI?', async () => {
          await window.api.whatsapp.logout();
        });
      body.appendChild(out);
    } else if (st.pairingCode) {
      body.appendChild(
        el(
          'p',
          { class: 'muted' },
          'No telefone: WhatsApp → Aparelhos conectados → Conectar aparelho → "Conectar com número de telefone", e digite este código:'
        )
      );
      const code = el('div', {}, esc(st.pairingCode));
      code.style.cssText =
        'font-size:2.1em;font-weight:700;letter-spacing:6px;background:#fff;color:#111;border-radius:14px;padding:16px 22px;margin:12px auto;display:inline-block';
      body.appendChild(code);
      body.appendChild(
        el(
          'p',
          { class: 'muted', style: 'font-size:0.85em' },
          'O código expira em poucos minutos. Se não funcionar, clique em "Gerar outro".'
        )
      );
      const again = el('button', { class: 'btn' }, 'Gerar outro');
      again.onclick = openCodeModal;
      body.appendChild(again);
    } else if (st.status === 'qr' && st.qr) {
      body.appendChild(
        el(
          'p',
          { class: 'muted' },
          'No celular: WhatsApp → Aparelhos conectados → Conectar aparelho, e escaneie o código:'
        )
      );
      const img = el('img', { width: '260', height: '260', alt: 'QR' });
      img.style.cssText =
        'background:#fff;border-radius:14px;padding:12px;margin:8px auto;display:block';
      body.appendChild(img);
      try {
        img.src = await window.api.qr.generate(st.qr, 360);
      } catch (_) {}
      body.appendChild(
        el(
          'p',
          { class: 'muted', style: 'font-size:0.85em' },
          'iPhone com dificuldade no QR? Use a opção abaixo:'
        )
      );
      body.appendChild(codeBtn());
    } else {
      body.appendChild(
        el(
          'p',
          { class: 'muted' },
          st.status === 'pairing'
            ? 'Gerando código de ligação…'
            : st.status === 'connecting'
              ? 'Conectando ao WhatsApp… aguarde o QR aparecer.'
              : 'Conecte o WhatsApp uma vez para o app poder enviar os pedidos sozinho.'
        )
      );
      if (st.error && st.status === 'disconnected') {
        const errEl = el(
          'p',
          { style: 'color:#c0392b;font-size:0.85em;word-break:break-all;margin:8px 0' },
          '⚠ ' + st.error
        );
        body.appendChild(errEl);
      }
      // botão sempre presente — durante "conectando" serve para forçar nova tentativa
      const b = el(
        'button',
        { class: 'btn btn-primary' },
        st.status === 'connecting' ? 'Tentar de novo' : 'Conectar WhatsApp (QR)'
      );
      b.onclick = async () => {
        b.disabled = true;
        b.textContent = 'Conectando…';
        await window.api.whatsapp.connect();
      };
      body.appendChild(b);
      body.appendChild(codeBtn());
    }
  };

  // Registra o listener e o cleanup ANTES do await: se o utilizador sair da aba
  // enquanto o status ainda está a ser lido, o listener não fica órfão.
  const listener = window.api.whatsapp.onEvent((st) => render(st));
  State.onLeave = () => {
    window.api.whatsapp.offEvent(listener);
  };
  render(await window.api.whatsapp.status());
}

/* --------------------- Pendências & estoque de toner --------------------- */

function computePendencias() {
  const pend = [];
  const low = State.settings.lowStockThreshold ?? 2;

  modelosComEstoqueBaixo().forEach(([modelo, m]) => {
    pend.push({
      crit: m.estoque === 0,
      txt: `Estoque baixo: ${modelo}`,
      sub: `${m.estoque} em estoque (mínimo ${low})`
    });
  });

  State.db.devices
    .filter((d) => d.tipo === 'impressora' && !d.tonerModelo)
    .forEach((i) =>
      pend.push({
        crit: false,
        txt: `Impressora sem toner definido: ${i.nome}`,
        sub: i.setor || 'sem setor'
      })
    );

  // Toner baixo detectado pela leitura SNMP (manual ou automática) — com
  // atalho que abre o pedido de troca já pronto para o fornecedor.
  const alertPct = Number(State.settings.tonerAlertPct ?? 15);
  if (alertPct > 0) {
    State.db.devices
      .filter((d) => d.tipo === 'impressora' && d.snmp && d.snmp.ok)
      .forEach((d) => {
        const known = (d.snmp.toners || []).filter((t) => typeof t.pct === 'number' && t.pct >= 0);
        if (!known.length) return;
        const min = Math.min(...known.map((t) => t.pct));
        if (min > alertPct) return;
        pend.push({
          crit: min <= 5,
          txt: `Toner baixo: ${d.nome} (${min}%)`,
          sub: d.setor || 'sem setor',
          act: { label: 'Pedir toner', run: () => sendTonerRequest(d) }
        });
      });
  }

  // Chamados ainda não resolvidos com o fornecedor
  const abertos = (State.db.history || []).filter(
    (h) => h.tipo === 'Chamado' && h.status !== 'resolvido'
  ).length;
  if (abertos > 0) {
    pend.push({
      crit: false,
      txt: `${abertos} chamado${abertos > 1 ? 's' : ''} em aberto com o fornecedor`,
      sub: 'Marque como resolvido quando for atendido',
      act: {
        label: 'Ver chamados',
        run: () => {
          Rel.seg = 'chamados';
          navigate('relatorios');
        }
      }
    });
  }

  return pend;
}

function renderPendencias(root) {
  const pend = computePendencias();
  if (!pend.length) return;
  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', {}, `⚠ Pendências (${pend.length})`));
  const list = el('div', { class: 'pend-list' });
  pend.forEach((p) => {
    const item = el(
      'div',
      { class: 'pend-item' + (p.crit ? ' crit' : '') },
      `
      <div class="pend-txt">${esc(p.txt)}<small>${esc(p.sub)}</small></div>
    `
    );
    if (p.act) {
      const b = el('button', { class: 'btn' }, esc(p.act.label));
      b.onclick = p.act.run;
      item.appendChild(b);
    }
    list.appendChild(item);
  });
  panel.appendChild(list);
  root.appendChild(panel);
}

function renderTonerStock(root) {
  const entries = Object.entries(stockByModel()).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  if (!entries.length) return;
  const low = State.settings.lowStockThreshold ?? 2;

  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', {}, 'Estoque de toner por modelo'));
  const grid = el('div', { class: 'stock-grid' });
  entries.forEach(([modelo, m]) => {
    grid.appendChild(
      el(
        'div',
        { class: 'stock-item' + (m.estoque < low ? ' low' : '') },
        `
      <div class="qtd">${m.estoque}</div><div class="nome">${esc(modelo)}</div>
      ${m.emUso ? `<div class="nome">${m.emUso} em uso</div>` : ''}
    `
      )
    );
  });
  panel.appendChild(grid);
  root.appendChild(panel);
}

/* ========================= Monitoramento ========================= */

const Mon = {
  state: {},
  _listener: null,
  _timer: null,
  _nextTick: null,
  search: '',
  openGroup: null, // perfil (setor) selecionado; null = relatório geral. Só ele transmite ao vivo
  _search: null, // input de busca (desabilitado na visão geral)
  live: new Map() // deviceId -> RFB ao vivo
};

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function monMachines() {
  return State.db.devices.filter((d) => d.tipo === 'maquina');
}

function buildMonCard(device) {
  const card = el('div', { class: 'mon-card', dataset: { id: device.id } });
  card.innerHTML = `
    <div class="mc-header">
      <span class="mc-dots"><i style="color:#ef4444">●</i><i style="color:#f59e0b">●</i><i style="color:#22c55e">●</i></span>
      <span class="mc-name">${esc(device.nome)}</span>
      <span class="mc-sector">${esc(device.setor || '')}</span>
    </div>
    <div class="mon-live"><div class="mon-live-msg">iniciando…</div></div>
    <div class="mc-stats">
      <span data-stat="ping">—</span><span class="mc-sep">|</span>
      <span data-stat="cpu">CPU —</span><span class="mc-sep">|</span>
      <span data-stat="ram">RAM —</span><span class="mc-sep">|</span>
      <span data-stat="uptime">—</span><span class="mc-sep">|</span>
      <span data-stat="res">—</span><span class="mc-sep">|</span>
      <span data-stat="disk">—</span>
    </div>
    <div class="mc-footer">
      <span class="mc-host">${esc(device.host || '—')}:${esc(device.vncPorta || '5900')}</span>
      <span class="mc-user" data-user>—</span>
      <span class="mc-badge waiting" data-badge>◌ Aguardando</span>
    </div>`;

  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    showCardMenu(e.clientX, e.clientY, device, card);
  });
  card.addEventListener('dblclick', () => openVncViewer(device));

  const live = card.querySelector('.mon-live');
  live.onclick = () => openVncViewer(device);
  updateCard(card, Mon.state[device.id]);
  startLive(device, live, card);
  return card;
}

function _uptimeStr(boot) {
  if (!boot) return null;
  try {
    const b = String(boot);
    const bdt = new Date(
      `${b.slice(0, 4)}-${b.slice(4, 6)}-${b.slice(6, 8)}T${b.slice(8, 10)}:${b.slice(10, 12)}:${b.slice(12, 14)}`
    );
    const secs = Math.floor((Date.now() - bdt.getTime()) / 1000);
    const d = Math.floor(secs / 86400),
      h = Math.floor((secs % 86400) / 3600),
      m = Math.floor((secs % 3600) / 60);
    return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
  } catch (_) {
    return null;
  }
}

function updateCard(card, entry) {
  const hasEntry = entry && entry.lastCheck;
  const online = hasEntry && entry.online;
  const offline = hasEntry && !entry.online;
  card.classList.toggle('online', !!online);
  card.classList.toggle('offline', !!offline);

  const badge = card.querySelector('[data-badge]');
  if (badge) {
    if (online) {
      badge.textContent = '● AO VIVO';
      badge.className = 'mc-badge live';
    } else if (offline) {
      badge.textContent = '○ Offline';
      badge.className = 'mc-badge off';
    } else {
      badge.textContent = '◌ Aguardando';
      badge.className = 'mc-badge waiting';
    }
  }

  const userEl = card.querySelector('[data-user]');
  if (userEl) userEl.textContent = (entry && entry.user) || '—';

  function stat(key, text, color) {
    const s = card.querySelector(`[data-stat="${key}"]`);
    if (!s) return;
    s.textContent = text;
    s.style.color = color || '';
  }

  if (!entry) return;

  const ms = entry.latency;
  stat(
    'ping',
    ms !== null && ms !== undefined ? `Ping ${ms}ms` : '—',
    ms == null ? '' : ms < 50 ? 'var(--ok)' : ms < 150 ? 'var(--warn)' : 'var(--danger)'
  );

  const cpu = entry.cpu;
  stat(
    'cpu',
    cpu != null ? `CPU ${cpu}%` : 'CPU —',
    cpu == null ? '' : cpu < 60 ? 'var(--ok)' : cpu < 85 ? 'var(--warn)' : 'var(--danger)'
  );

  const ram = entry.ram;
  stat(
    'ram',
    ram != null ? `RAM ${ram}%` : 'RAM —',
    ram == null ? '' : ram < 70 ? 'var(--ok)' : ram < 90 ? 'var(--warn)' : 'var(--danger)'
  );

  const up = _uptimeStr(entry.boot);
  stat('uptime', up ? `Uptime ${up}` : '—', up ? 'var(--ok)' : '');

  const df = entry.diskFree;
  stat(
    'disk',
    df != null ? `C: ${df}GB` : '—',
    df == null ? '' : df < 10 ? 'var(--danger)' : df < 25 ? 'var(--warn)' : 'var(--ok)'
  );
}

/* --------------------- telas ao vivo (VNC viewOnly) --------------------- */

// Sem senha cadastrada não enviamos credencial: o noVNC dispara "credentialsrequired"
// e a tela pede a senha (em vez de tentar uma senha vazia e falhar).
function vncCredenciais(device) {
  return device.vncSenha ? { password: device.vncSenha } : {};
}

function startLive(device, container, card) {
  if (!device.host) return;
  if (!window.RFB) {
    container.innerHTML = '<div class="mon-live-msg">VNC carregando…</div>';
    window.addEventListener('novnc-ready', () => startLive(device, container, card), {
      once: true
    });
    return;
  }

  const RECONNECT_MS = 10000;

  function connect() {
    if (!container.isConnected) return;
    container.innerHTML = '<div class="mon-live-msg">conectando…</div>';

    window.api.vnc
      .open(device.host, device.vncPorta)
      .then(({ url }) => {
        if (!container.isConnected) return;
        container.innerHTML = '';
        const screen = el('div', { class: 'mon-live-screen' });
        container.appendChild(screen);
        screen.style.width = (container.offsetWidth || 280) + 'px';
        screen.style.height = (container.offsetHeight || 180) + 'px';

        const rfb = new window.RFB(screen, url, { credentials: vncCredenciais(device) });
        rfb.viewOnly = true;
        rfb.scaleViewport = true;
        rfb.background = '#000';

        rfb.addEventListener('connect', () => {
          Mon.live.set(device.id, rfb);
          // Captura resolução do canvas para a stats bar
          setTimeout(() => {
            const cv = screen.querySelector('canvas');
            if (cv && cv.width > 0 && card && card.isConnected) {
              const r = card.querySelector('[data-stat="res"]');
              if (r) {
                r.textContent = `${cv.width}x${cv.height}`;
                r.style.color = 'var(--text-dim)';
              }
            }
          }, 1200);
        });
        rfb.addEventListener('disconnect', () => {
          if (Mon.live.get(device.id) === rfb) Mon.live.delete(device.id);
          if (container.isConnected) {
            container.innerHTML = '<div class="mon-live-msg">reconectando…</div>';
            setTimeout(connect, RECONNECT_MS);
          }
        });
        rfb.addEventListener('securityfailure', () => {
          if (container.isConnected)
            container.innerHTML = '<div class="mon-live-msg err">senha VNC?</div>';
        });
      })
      .catch(() => {
        if (container.isConnected) {
          container.innerHTML = '<div class="mon-live-msg">reconectando…</div>';
          setTimeout(connect, RECONNECT_MS);
        }
      });
  }

  setTimeout(connect, 1500);
}

function stopAllLive() {
  Mon.live.forEach((rfb) => {
    try {
      rfb.disconnect();
    } catch (_) {}
  });
  Mon.live.clear();
}

// Captura a tela ao vivo do card (canvas VNC em resolução cheia) e salva no PC.
function captureScreen(device, card) {
  const canvas = card && card.querySelector('.mon-live canvas');
  if (!canvas || !canvas.width) {
    alert('A tela ainda não conectou. Espere a imagem aparecer e tente de novo.');
    return;
  }
  let dataUrl;
  try {
    dataUrl = canvas.toDataURL('image/png');
  } catch (_) {
    alert('Não foi possível capturar esta tela.');
    return;
  }
  window.api.capture
    .save(device.nome || device.host || 'tela', dataUrl)
    .then((res) => {
      if (res && res.ok) {
        const where = res.dir
          ? '…\\' + res.dir.split(/[\\/]/).slice(-2).join('\\')
          : 'Imagens\\CentralTI\\Capturas';
        flashSaved('Captura salva em ' + where + ' — clique para ver', {
          ms: 6000,
          onClick: () => window.api.capture.showFile(res.path)
        });
      } else alert('Falha ao salvar a captura: ' + ((res && res.error) || 'erro'));
    })
    .catch((e) => alert('Falha ao salvar a captura: ' + (e.message || 'erro')));
}

/* --------------------- menu de contexto + ações --------------------- */

function closeCtxMenu() {
  const m = document.querySelector('.ctx-menu');
  if (m) m.remove();
}

function showCardMenu(x, y, device, card) {
  closeCtxMenu();
  const entry = Mon.state[device.id];
  const menu = el('div', { class: 'ctx-menu' });
  const item = (label, svg, handler, danger) => {
    const b = el(
      'button',
      { class: danger ? 'danger' : '' },
      svg ? `<svg viewBox="0 0 24 24">${svg}</svg>${label}` : label
    );
    b.onclick = () => {
      closeCtxMenu();
      handler();
    };
    return b;
  };
  const sep = () => el('div', { class: 'ctx-sep' });

  menu.appendChild(
    item(
      'Detalhes',
      '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/>',
      () => openDetailsDialog(device, entry)
    )
  );
  menu.appendChild(
    item(
      'Editar',
      '<path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>',
      () => openItemForm('maquina', device)
    )
  );
  menu.appendChild(sep());
  menu.appendChild(
    item(
      'Ver tela completa',
      '<path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z"/>',
      () => openVncViewer(device)
    )
  );
  menu.appendChild(
    item(
      'Capturar tela',
      '<path d="M9 2 7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8a3 3 0 100 6 3 3 0 000-6z"/>',
      () => captureScreen(device, card)
    )
  );
  menu.appendChild(
    item(
      'Abrir pasta de capturas',
      '<path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>',
      () =>
        window.api.capture.openFolder().then((r) => {
          if (r && !r.ok) alert('Não foi possível abrir a pasta: ' + (r.error || 'erro'));
        })
    )
  );
  menu.appendChild(
    item(
      'Ctrl+Alt+Del',
      '<path d="M17 1H7c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-2-2-2zM12 20c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zM17 17H7V4h10v13z"/>',
      () => {
        const rfb = Mon.live.get(device.id);
        if (rfb) rfb.sendCtrlAltDel();
        else alert('VNC não conectado.');
      }
    )
  );
  menu.appendChild(sep());
  menu.appendChild(
    item(
      'Enviar mensagem',
      '<path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/>',
      () => promptMessage(device)
    )
  );
  if (device.setor) {
    menu.appendChild(
      item(
        `Mensagem para todo o setor`,
        '<path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/>',
        () => promptSectorMessage(device.setor)
      )
    );
  }
  menu.appendChild(sep());
  menu.appendChild(
    item(
      'Reiniciar',
      '<path d="M17.65 6.35A7.96 7.96 0 0012 4a8 8 0 108 8h-2a6 6 0 11-6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/>',
      () => runAction(device, 'restart', 'Reiniciar'),
      true
    )
  );
  menu.appendChild(
    item(
      'Desligar',
      '<path d="M13 3h-2v10h2V3zm4.83 2.17l-1.42 1.42A6.92 6.92 0 0119 12a7 7 0 11-7-7v2a5 5 0 105 5 4.96 4.96 0 00-2.17-4.41z"/>',
      () => runAction(device, 'shutdown', 'Desligar'),
      true
    )
  );
  menu.appendChild(
    item(
      'Cancelar desligamento',
      '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm5 11H7v-2h10v2z"/>',
      () => runAction(device, 'abort', 'Cancelar desligamento de')
    )
  );
  // Ligar (Wake-on-LAN) fica por último porque é a única que serve com a
  // máquina desligada — as de cima exigem que ela esteja no ar.
  menu.appendChild(
    item(
      'Ligar (Wake-on-LAN)',
      '<path d="M13 3h-2v10h2V3zm4.83 2.17l-1.42 1.42A6.92 6.92 0 0119 12a7 7 0 11-7-7v2a5 5 0 105 5 4.96 4.96 0 00-2.17-4.41z"/>',
      () => wakeDevice(device)
    )
  );

  menu.style.left = '0px';
  menu.style.top = '0px';
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
  setTimeout(() => document.addEventListener('click', closeCtxMenu, { once: true }), 0);
}

function openDetailsDialog(device, entry) {
  const isOnline = entry && entry.online;
  const status = isOnline ? '● AO VIVO' : entry && entry.lastCheck ? '○ Offline' : '◌ Aguardando';
  const up = _uptimeStr(entry && entry.boot);
  const df = entry && entry.diskFree;
  const dt = entry && entry.diskTotal;
  const diskStr = df != null ? `${df} GB livres${dt ? ` de ${dt} GB` : ''}` : '—';
  const cpuRam = entry && entry.cpu != null ? `${entry.cpu}% / ${entry.ram}%` : '— / —';

  const rows = [
    ['Status', status],
    ['Setor', device.setor || '—'],
    ['Host : Porta', `${device.host}:${device.vncPorta || '5900'}`],
    ['Usuário logado', (entry && entry.user) || '—'],
    ['Windows', (entry && entry.osname) || '—'],
    ['Versão', (entry && entry.osver) || '—'],
    ['Fabricante', (entry && entry.vendor) || '—'],
    ['Modelo', (entry && entry.model) || '—'],
    ['Nº de série', (entry && entry.serial) || '—'],
    ['IP', (entry && entry.ip) || device.host || '—'],
    ['MAC', (entry && entry.mac) || '—'],
    ['Disco C:', diskStr],
    ['CPU / RAM', cpuRam],
    ['Ligada há', up || '—'],
    ['Verificado', entry && entry.lastCheck ? fmtTime(entry.lastCheck) : '—']
  ];

  const back = el('div', { class: 'modal-backdrop' });
  const modal = el('div', { class: 'modal' });
  modal.style.maxWidth = '480px';
  const head = el('div', { class: 'modal-head' });
  head.appendChild(el('h3', {}, esc(device.nome)));
  const xBtn = el('button', { class: 'x' }, '×');
  head.appendChild(xBtn);
  const body = el('div', { class: 'modal-body' });
  body.style.cssText = 'display:block;padding:16px 22px';
  const grid = el('div', { class: 'det-grid' });
  rows.forEach(([k, v]) => {
    const row = el('div', { class: 'det-row' });
    row.appendChild(el('span', { class: 'det-key' }, esc(k)));
    row.appendChild(el('span', { class: 'det-val' }, esc(String(v))));
    grid.appendChild(row);
  });
  body.appendChild(grid);
  const foot = el('div', { class: 'modal-foot' });
  const closeBtn = el('button', { class: 'btn btn-primary' }, 'Fechar');
  foot.appendChild(closeBtn);
  modal.appendChild(head);
  modal.appendChild(body);
  modal.appendChild(foot);
  back.appendChild(modal);
  document.body.appendChild(back);
  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onEsc);
  };
  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onEsc);
  xBtn.onclick = close;
  closeBtn.onclick = close;
  back.addEventListener('click', (e) => {
    if (e.target === back) close();
  });
}

function promptSectorMessage(setor) {
  const machines = monMachines().filter((d) => d.setor === setor && d.host);
  if (!machines.length) {
    alert(`Nenhuma máquina com host no setor "${setor}".`);
    return;
  }
  openModal({
    title: `Mensagem para o setor: ${setor}`,
    fields: [
      {
        name: 'text',
        label: `Enviar para ${machines.length} máquina(s) do setor`,
        type: 'textarea',
        full: true,
        required: true,
        placeholder: 'Texto da mensagem…'
      }
    ],
    submitLabel: `Enviar para ${machines.length} máquinas`,
    onSubmit: async (data, close) => {
      close();
      let ok = 0;
      for (const m of machines) {
        const r = await window.api.action('message', m.host, { text: data.text });
        if (r && r.ok) ok++;
      }
      flashSaved(`Enviado: ${ok}/${machines.length} máquinas — setor ${setor}`);
      addHistory({
        tipo: 'Ação remota',
        alvo: `Mensagem setor ${setor} (${ok}/${machines.length})`
      });
    }
  });
}

async function runAction(device, type, label) {
  if (!device.host) {
    alert('Esta máquina não tem host configurado.');
    return;
  }
  if (type !== 'abort') {
    const ok = await new Promise((res) =>
      confirmDialog(
        `${label} "${device.nome}" (${device.host})? A ação vale para a máquina remota.`,
        () => res(true),
        () => res(false)
      )
    );
    if (!ok) return;
  }
  const r = await window.api.action(type, device.host, {});
  if (r && r.ok) {
    flashSaved(`${label} enviado`);
    addHistory({ tipo: 'Ação remota', alvo: `${label} ${device.nome}` });
  } else {
    alert(`Falha ao ${label.toLowerCase()}: ${(r && r.err) || 'erro desconhecido'}`);
  }
}

/**
 * Liga a máquina pela rede (Wake-on-LAN). Diferente das outras ações remotas,
 * esta serve justamente quando a máquina está DESLIGADA — por isso não exige
 * host, só o MAC. O monitor aprende o MAC por WMI enquanto a máquina está
 * ligada; se ainda não souber, dá para preencher no cadastro.
 */
async function wakeDevice(device) {
  const mac = device.mac || (Mon.state[device.id] && Mon.state[device.id].mac);
  if (!mac) {
    alert(
      `Não sei o endereço MAC de "${device.nome}".\n\n` +
        'O MAC é descoberto sozinho enquanto a máquina está ligada, ' +
        'ou pode ser preenchido no cadastro dela (Inventário › editar).'
    );
    return;
  }
  const r = await window.api.wake(mac);
  if (r && r.ok) {
    flashSaved('Sinal de ligar enviado');
    addHistory({ tipo: 'Ação remota', alvo: `Ligar ${device.nome}` });
  } else {
    alert(
      `Falha ao enviar o sinal: ${(r && r.error) || 'erro'}\n\n` +
        'Lembre-se: o Wake-on-LAN precisa estar ativado na BIOS e na placa de rede ' +
        'da máquina, e o sinal não atravessa roteadores (só vale na mesma rede).'
    );
  }
}

function promptMessage(device) {
  if (!device.host) {
    alert('Esta máquina não tem host configurado.');
    return;
  }
  openModal({
    title: `Mensagem para ${device.nome}`,
    fields: [
      { name: 'text', label: 'Texto da mensagem', type: 'textarea', full: true, required: true }
    ],
    submitLabel: 'Enviar',
    onSubmit: async (data, close) => {
      close();
      const r = await window.api.action('message', device.host, { text: data.text });
      if (r && r.ok) {
        flashSaved('Mensagem enviada');
        addHistory({ tipo: 'Ação remota', alvo: `Mensagem p/ ${device.nome}` });
      } else {
        alert(`Falha ao enviar: ${(r && r.err) || 'erro'}`);
      }
    }
  });
}

/* --------------------- visualizador VNC (noVNC) --------------------- */

function openVncViewer(device) {
  if (!device.host) {
    alert('Esta máquina não tem host configurado.');
    return;
  }
  if (!window.RFB) {
    alert('Componente VNC ainda carregando, tente em 1 segundo.');
    return;
  }

  const back = el('div', { class: 'modal-backdrop' });
  const modal = el('div', { class: 'modal vnc-modal' });

  const status = el('span', { class: 'vnc-status' }, 'conectando…');
  const cadBtn = el('button', { class: 'btn' }, 'Ctrl+Alt+Del');
  const closeBtn = el('button', { class: 'btn' }, 'Fechar');

  const head = el('div', { class: 'vnc-head' });
  head.appendChild(el('span', { class: 'vnc-title' }, esc(device.nome)));
  head.appendChild(status);
  const tools = el('div', { class: 'vnc-tools' });
  const zoomBtn = el(
    'button',
    { class: 'btn', title: 'Mostra a tela sem reduzir: fica mais nítida, com barra de rolagem' },
    'Tamanho real'
  );
  tools.appendChild(zoomBtn);
  tools.appendChild(cadBtn);
  tools.appendChild(closeBtn);
  head.appendChild(tools);

  const porta = device.vncPorta || '5900';
  const screen = el('div', { class: 'vnc-screen' });
  const canvasHost = el('div', { class: 'vnc-canvas' }); // noVNC desenha aqui dentro
  const overlay = el('div', { class: 'vnc-overlay' });
  screen.appendChild(canvasHost);
  screen.appendChild(overlay);

  modal.appendChild(head);
  modal.appendChild(screen);
  back.appendChild(modal);
  document.body.appendChild(back);

  const setStatus = (t) => {
    status.textContent = t;
  };
  const setOverlay = (html) => {
    if (html === null) {
      overlay.style.display = 'none';
      return;
    }
    overlay.style.display = 'grid';
    overlay.innerHTML = html;
  };
  setOverlay(
    `<div><div class="vnc-spin">⟳</div><div class="vnc-omsg">Conectando a ${esc(device.host)}:${esc(porta)}…</div></div>`
  );

  let rfb = null,
    connected = false,
    timer = null,
    modoReal = false;
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    try {
      if (rfb) rfb.disconnect();
    } catch (_) {}
    rfb = null;
    back.remove();
    document.removeEventListener('keydown', onEsc);
  };
  const onEsc = (e) => {
    if (e.key === 'Escape') cleanup();
  };
  document.addEventListener('keydown', onEsc);
  closeBtn.onclick = cleanup;
  // (no modo VNC NÃO fechamos ao clicar no fundo — evita encerrar a sessão sem querer)

  window.api.vnc
    .open(device.host, device.vncPorta)
    .then(({ url }) => {
      rfb = new window.RFB(canvasHost, url, { credentials: vncCredenciais(device) });
      rfb.scaleViewport = true;
      rfb.background = '#000';

      // Alterna entre ajustar à janela (reduz, pode borrar) e tamanho real (1:1, nítido).
      zoomBtn.onclick = () => {
        if (!rfb) return;
        modoReal = !modoReal;
        rfb.scaleViewport = !modoReal;
        canvasHost.style.overflow = modoReal ? 'auto' : 'hidden';
        zoomBtn.textContent = modoReal ? 'Ajustar à tela' : 'Tamanho real';
      };

      rfb.addEventListener('connect', () => {
        connected = true;
        setStatus('conectado · controle ativo');
        setOverlay(null);
      });
      rfb.addEventListener('disconnect', (e) => {
        const clean = e.detail && e.detail.clean;
        setStatus(clean ? 'desconectado' : 'conexão perdida');
        if (!connected) {
          setOverlay(
            `<div class="vnc-omsg vnc-err">Não foi possível mostrar a tela de <b>${esc(device.host)}:${esc(porta)}</b>.<br><br>A máquina pode estar online (monitoramento ok), mas <b>sem servidor VNC</b> rodando ou com a <b>porta ${esc(porta)} bloqueada</b>.</div>`
          );
        } else {
          setOverlay(`<div class="vnc-omsg">Conexão encerrada.</div>`);
        }
      });
      rfb.addEventListener('credentialsrequired', () => {
        openModal({
          title: 'Senha do VNC',
          fields: [
            {
              name: 'pw',
              label: `Senha de ${device.nome}`,
              type: 'password',
              full: true,
              required: true
            }
          ],
          submitLabel: 'Conectar',
          onSubmit: (d, close) => {
            close();
            rfb.sendCredentials({ password: d.pw });
          }
        });
      });
      rfb.addEventListener('securityfailure', () => {
        setStatus('falha de autenticação');
        setOverlay(
          '<div class="vnc-omsg vnc-err">Falha de autenticação — a senha do VNC parece incorreta.</div>'
        );
      });

      cadBtn.onclick = () => {
        if (rfb) rfb.sendCtrlAltDel();
      };

      // sem resposta em 15s
      timer = setTimeout(() => {
        if (!connected) {
          setStatus('sem resposta');
          setOverlay(
            `<div class="vnc-omsg vnc-err">Sem resposta de <b>${esc(device.host)}:${esc(porta)}</b> após 15s.<br><br>A porta VNC (${esc(porta)}) parece fechada ou não há servidor VNC nessa máquina.</div>`
          );
        }
      }, 15000);
    })
    .catch((err) => {
      setStatus('erro');
      setOverlay(
        `<div class="vnc-omsg vnc-err">Erro ao abrir a ponte VNC: ${esc(err.message)}</div>`
      );
    });
}

/* ----- perfis (setores): chips, relatório geral e perfil selecionado ----- */

// Perfil = setor. Máquina sem setor cai em "Sem setor".
function monPerfis() {
  const g = {};
  monMachines().forEach((d) => {
    const s = d.setor || 'Sem setor';
    (g[s] = g[s] || []).push(d);
  });
  return Object.entries(g).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
}

// Números de um conjunto de máquinas. online/offline contam só máquinas com host
// (as monitoradas); as que ainda não foram verificadas entram em "aguardando".
function monStats(list) {
  const monitoradas = list.filter((d) => d.host);
  const cpu = [],
    ram = [];
  let on = 0,
    off = 0,
    discoCritico = 0;
  monitoradas.forEach((d) => {
    const e = Mon.state[d.id];
    if (!e || !e.lastCheck) return;
    if (!e.online) {
      off++;
      return;
    }
    on++;
    if (e.cpu != null) cpu.push(e.cpu);
    if (e.ram != null) ram.push(e.ram);
    if (e.diskFree != null && e.diskFree < 10) discoCritico++;
  });
  const media = (a) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
  return {
    total: list.length,
    comHost: monitoradas.length,
    on,
    off,
    aguardando: monitoradas.length - on - off,
    cpu: media(cpu),
    ram: media(ram),
    discoCritico
  };
}

// Cor de saúde do perfil: tudo online = verde; parte offline = amarelo; tudo offline = vermelho.
function saudePerfil(st) {
  if (!st.on && !st.off) return '';
  if (st.off === 0) return 'ok';
  if (st.on === 0) return 'danger';
  return 'warn';
}

// Abrevia nomes longos nos gráficos (o nome completo fica no tooltip).
function abrevia(texto, max) {
  const s = String(texto);
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function validarPerfilAberto() {
  if (Mon.openGroup && !monPerfis().some(([s]) => s === Mon.openGroup)) Mon.openGroup = null;
}

function selecionarPerfil(setor) {
  stopAllLive();
  Mon.openGroup = setor;
  renderMonChips();
  renderMonContent();
  updateMonSearchState();
}

function updateMonSearchState() {
  const s = Mon._search;
  if (!s) return;
  s.disabled = !Mon.openGroup;
  s.placeholder = Mon.openGroup
    ? `Buscar máquina em ${Mon.openGroup}…`
    : 'Escolha um perfil para buscar';
}

// Barra de perfis no topo: "Visão geral" + um chip por setor.
function renderMonChips() {
  const box = document.getElementById('monChips');
  if (!box) return;
  validarPerfilAberto();
  box.innerHTML = '';
  const addChip = (label, st, active, onClick) => {
    const meta = st.comHost ? `${st.on}/${st.comHost} online` : 'sem host';
    const b = el(
      'button',
      { class: 'perfil-chip' + (active ? ' active' : '') },
      `<span class="pc-dot ${saudePerfil(st)}"></span><span>${esc(label)}</span><span class="pc-meta">${meta}</span>`
    );
    b.onclick = onClick;
    box.appendChild(b);
  };
  addChip('Visão geral', monStats(monMachines()), !Mon.openGroup, () => selecionarPerfil(null));
  monPerfis().forEach(([setor, list]) =>
    addChip(setor, monStats(list), Mon.openGroup === setor, () => selecionarPerfil(setor))
  );
}

// Conteúdo: o perfil escolhido, ou o relatório geral se nenhum estiver selecionado.
function renderMonContent() {
  const wrap = document.getElementById('monGroups');
  if (!wrap) return;
  validarPerfilAberto();
  stopAllLive();
  wrap.innerHTML = '';
  if (!monMachines().length) {
    wrap.appendChild(
      el(
        'div',
        { class: 'empty' },
        `
      <svg viewBox="0 0 24 24"><path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z"/></svg>
      <p>Nenhuma máquina cadastrada. Adicione em <strong>Inventário</strong>.</p>`
      )
    );
    return;
  }
  if (Mon.openGroup) renderMonPerfil(wrap, Mon.openGroup);
  else renderMonRelatorio(wrap);
}

// Chamado a cada atualização do monitor. No perfil só atualiza os cards (preserva
// as telas ao vivo); na visão geral redesenha o relatório.
function onMonUpdate() {
  renderMonChips();
  if (Mon.openGroup) updateAllCards();
  else renderMonContent();
}

// Atualiza telemetria/status sem recriar o DOM (preserva telas ao vivo).
function updateAllCards() {
  document
    .querySelectorAll('#monGroups .mon-card')
    .forEach((card) => updateCard(card, Mon.state[card.dataset.id]));
}

// Máquinas de um perfil, com as telas ao vivo e as sem host listadas embaixo.
function renderMonPerfil(wrap, setor) {
  const list = monPerfis().find(([s]) => s === setor)[1];
  const st = monStats(list);
  wrap.appendChild(
    el(
      'div',
      { class: 'perfil-head' },
      `
    <h2>${esc(setor)}</h2>
    <span class="muted">${st.total} máquina(s) · ${st.on} online · ${st.off} offline${st.aguardando ? ` · ${st.aguardando} aguardando` : ''}</span>`
    )
  );

  const q = Mon.search.toLowerCase();
  const visiveis = list.filter(
    (d) =>
      d.host && (!q || (d.nome + ' ' + d.host + ' ' + (d.usuario || '')).toLowerCase().includes(q))
  );
  if (visiveis.length) {
    const grid = el('div', { class: 'mon-grid' });
    visiveis.forEach((d) => grid.appendChild(buildMonCard(d)));
    wrap.appendChild(grid);
  } else {
    wrap.appendChild(
      el(
        'div',
        { class: 'empty' },
        `<p>${q ? 'Nenhuma máquina encontrada para a busca.' : 'Nenhuma máquina com host neste perfil.'}</p>`
      )
    );
  }
  appendSemHost(wrap, list);
}

function appendSemHost(wrap, machines) {
  const semHost = machines.filter((d) => !d.host);
  if (!semHost.length) return;
  const section = el('div', { class: 'mon-no-host' });
  section.appendChild(el('h3', {}, `Sem host configurado (${semHost.length})`));
  const listEl = el('div', { class: 'mon-no-host-list' });
  semHost.forEach((d) =>
    listEl.appendChild(
      el(
        'div',
        { class: 'mon-no-host-item' },
        `<strong>${esc(d.nome)}</strong>${d.setor ? esc(d.setor) : 'sem setor'}`
      )
    )
  );
  section.appendChild(listEl);
  wrap.appendChild(section);
}

// Relatório geral: KPIs, dois gráficos (disponibilidade e uso médio) e tabela por perfil.
function renderMonRelatorio(wrap) {
  const perfis = monPerfis().map(([setor, list]) => ({ setor, ...monStats(list) }));
  const geral = monStats(monMachines());
  const pct = (v) => (v != null ? v + '%' : '—');

  wrap.appendChild(
    el(
      'div',
      { class: 'perfil-head' },
      `
    <h2>Desempenho por perfil</h2>
    <span class="muted">Escolha um perfil acima para ver as máquinas. Atualiza a cada verificação.</span>`
    )
  );

  const cards = el('div', { class: 'cards' });
  [
    ['Máquinas', geral.total, 'var(--primary)'],
    ['Online', geral.on, 'var(--viz-ok)'],
    ['Offline', geral.off, 'var(--viz-crit)'],
    ['CPU média', pct(geral.cpu), 'var(--viz-cpu)'],
    ['RAM média', pct(geral.ram), 'var(--viz-ram)'],
    ['Disco C: crítico (<10 GB)', geral.discoCritico, 'var(--warn)']
  ].forEach(([label, value, accent]) =>
    cards.appendChild(
      el(
        'div',
        { class: 'card', style: `--accent:${accent}` },
        `<div class="card-value">${value}</div><div class="card-label">${label}</div>`
      )
    )
  );
  wrap.appendChild(cards);

  const graficos = el('div', { class: 'perf-grid' });
  graficos.appendChild(
    vizPanel(
      'Disponibilidade por perfil',
      'Quanto das máquinas monitoradas está online agora',
      svgDisponibilidade(perfis),
      vizLegenda([
        ['var(--viz-ok)', 'Online'],
        ['var(--viz-crit)', 'Offline']
      ])
    )
  );
  graficos.appendChild(
    vizPanel(
      'Uso médio por perfil',
      'CPU e RAM médias de cada perfil (quanto mais comprida a barra, mais uso)',
      svgUso(perfis),
      vizLegenda([
        ['var(--viz-cpu)', 'CPU'],
        ['var(--viz-ram)', 'RAM']
      ])
    )
  );
  wrap.appendChild(graficos);

  // Tabela: é a versão em texto dos gráficos (todo número aparece aqui também).
  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', {}, 'Tabela por perfil'));
  const tbl = el('table', { class: 'tbl perfil-tbl' });
  tbl.innerHTML =
    '<thead><tr><th>Perfil</th><th>Máquinas</th><th>Online</th><th>Offline</th><th>CPU média</th><th>RAM média</th><th>Disco crítico</th></tr></thead>';
  const tb = el('tbody');
  tb.innerHTML = perfis
    .map(
      (r) => `<tr class="perfil-row" data-setor="${esc(r.setor)}">
    <td><strong>${esc(r.setor)}</strong></td>
    <td class="num">${r.total}</td><td class="num">${r.on}</td><td class="num">${r.off}</td>
    <td class="num">${pct(r.cpu)}</td><td class="num">${pct(r.ram)}</td><td class="num">${r.discoCritico}</td></tr>`
    )
    .join('');
  tb.querySelectorAll('.perfil-row').forEach((tr) => {
    tr.onclick = () => selecionarPerfil(tr.dataset.setor);
  });
  tbl.appendChild(tb);
  panel.appendChild(tbl);
  wrap.appendChild(panel);

  appendSemHost(wrap, monMachines());
}

function vizPanel(titulo, sub, svg, legenda) {
  const p = el('div', { class: 'panel' });
  p.appendChild(el('h2', {}, esc(titulo)));
  p.appendChild(el('p', { class: 'muted perf-sub' }, esc(sub)));
  p.appendChild(el('div', { class: 'chart-wrap' }, svg));
  p.appendChild(el('div', {}, legenda));
  return p;
}

function vizLegenda(itens) {
  return `<div class="viz-legend">${itens
    .map(([cor, txt]) => `<span><i style="background:${cor}"></i>${esc(txt)}</span>`)
    .join('')}</div>`;
}

// Barras horizontais empilhadas: online + offline, sempre somando a 100% das máquinas
// monitoradas do perfil. Um segundo traço de 2px separa os dois segmentos.
function svgDisponibilidade(perfis) {
  const dados = perfis.filter((r) => r.comHost > 0);
  if (!dados.length) return '<p class="muted">Nenhuma máquina monitorada ainda.</p>';
  const LBL = 130,
    BAR = 300,
    PAD = 92,
    ROW = 40,
    BH = 18,
    TOP = 6,
    EIXO = 24;
  const W = LBL + BAR + PAD;
  const H = TOP + dados.length * ROW + EIXO;
  let s = `<svg class="viz-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Disponibilidade por perfil">`;
  [0, 50, 100].forEach((p) => {
    const x = LBL + (BAR * p) / 100;
    s += `<line x1="${x}" y1="${TOP}" x2="${x}" y2="${H - EIXO}" style="stroke:var(--border)" stroke-width="1"/>`;
    s += `<text x="${x}" y="${H - 6}" text-anchor="middle" style="fill:var(--text-dim)" font-size="11">${p}%</text>`;
  });
  dados.forEach((r, i) => {
    const y = TOP + i * ROW + (ROW - BH) / 2;
    const pOn = (r.on / r.comHost) * BAR;
    const pOff = (r.off / r.comHost) * BAR;
    const gap = pOn > 0 && pOff > 0 ? 2 : 0;
    s += `<text x="${LBL - 10}" y="${y + BH / 2 + 4}" text-anchor="end" style="fill:var(--text)" font-size="13">${esc(abrevia(r.setor, 14))}</text>`;
    s += `<rect x="${LBL}" y="${y}" width="${BAR}" height="${BH}" rx="4" style="fill:var(--panel-2)"/>`;
    if (pOn > 0)
      s += `<rect class="viz-mark" x="${LBL}" y="${y}" width="${pOn}" height="${BH}" rx="4" style="fill:var(--viz-ok)"><title>${esc(r.setor)}: ${r.on} online</title></rect>`;
    if (pOff > 0)
      s += `<rect class="viz-mark" x="${LBL + pOn + gap}" y="${y}" width="${pOff}" height="${BH}" rx="4" style="fill:var(--viz-crit)"><title>${esc(r.setor)}: ${r.off} offline</title></rect>`;
    s += `<text x="${LBL + BAR + 8}" y="${y + BH / 2 + 4}" style="fill:var(--text)" font-size="12">${r.on}/${r.comHost} online</text>`;
  });
  return s + '</svg>';
}

// Barras horizontais por perfil: CPU (azul) e RAM (laranja), em %. Uma linha por
// perfil, com o nome à esquerda: legível mesmo com muitos perfis.
function svgUso(perfis) {
  const dados = perfis.filter((r) => r.cpu != null || r.ram != null);
  if (!dados.length)
    return '<p class="muted">Sem leituras de CPU/RAM ainda (máquinas offline ou aguardando).</p>';
  const LBL = 130,
    BAR = 300,
    PAD = 52,
    ROW = 36,
    BH = 11,
    TOP = 6,
    EIXO = 24;
  const W = LBL + BAR + PAD;
  const H = TOP + dados.length * ROW + EIXO;
  let s = `<svg class="viz-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Uso médio de CPU e RAM por perfil">`;
  [0, 50, 100].forEach((p) => {
    const x = LBL + (BAR * p) / 100;
    s += `<line x1="${x}" y1="${TOP}" x2="${x}" y2="${H - EIXO}" style="stroke:var(--border)" stroke-width="1"/>`;
    s += `<text x="${x}" y="${H - 6}" text-anchor="middle" style="fill:var(--text-dim)" font-size="11">${p}%</text>`;
  });
  dados.forEach((r, i) => {
    const linhaY = TOP + i * ROW;
    const y0 = linhaY + (ROW - (2 * BH + 2)) / 2;
    s += `<text x="${LBL - 10}" y="${linhaY + ROW / 2 + 4}" text-anchor="end" style="fill:var(--text)" font-size="13">${esc(abrevia(r.setor, 14))}</text>`;
    [
      ['cpu', 'CPU', 'var(--viz-cpu)'],
      ['ram', 'RAM', 'var(--viz-ram)']
    ].forEach(([k, nome, cor], j) => {
      const v = r[k];
      const y = y0 + j * (BH + 2);
      s += `<rect x="${LBL}" y="${y}" width="${BAR}" height="${BH}" rx="3" style="fill:var(--panel-2)"/>`;
      if (v == null) {
        s += `<text x="${LBL + BAR + 6}" y="${y + BH - 1}" style="fill:var(--text-dim)" font-size="12">—</text>`;
        return;
      }
      const w = Math.max(2, (BAR * v) / 100);
      s += `<rect class="viz-mark" x="${LBL}" y="${y}" width="${w}" height="${BH}" rx="3" style="fill:${cor}"><title>${esc(r.setor)} · ${nome} média: ${v}%</title></rect>`;
      s += `<text x="${LBL + BAR + 6}" y="${y + BH - 1}" style="fill:var(--text)" font-size="12">${v}%</text>`;
    });
  });
  return s + '</svg>';
}

function updateMonInfo(infoEl) {
  const entries = Object.values(Mon.state);
  if (!entries.length) {
    infoEl.textContent = 'Aguardando primeira verificação…';
    return;
  }
  const online = entries.filter((e) => e.online).length;
  const offline = entries.filter((e) => e.lastCheck && !e.online).length;
  infoEl.textContent = `${online} online · ${offline} offline · escolha um perfil para ver as telas ao vivo`;
}

const MON_REFRESH_SVG =
  '<svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>';

function renderMonitoramento(root) {
  const interval = (State.settings.pingIntervalSec || 30) * 1000;

  root.appendChild(el('div', { class: 'perfil-bar', id: 'monChips' }));

  const toolbar = el('div', { class: 'mon-toolbar' });
  const infoEl = el('span', { class: 'mon-info' }, 'Aguardando primeira verificação…');
  const search = el(
    'div',
    { class: 'search' },
    '<svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 10-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0A4.5 4.5 0 1114 9.5 4.5 4.5 0 019.5 14z"/></svg>'
  );
  const searchInput = el('input', { type: 'text' });
  searchInput.value = Mon.search;
  Mon._search = searchInput;
  const groupsWrap = el('div', { id: 'monGroups' });
  let searchTimer = null;
  searchInput.oninput = () => {
    Mon.search = searchInput.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderMonContent(), 300);
  };
  search.appendChild(searchInput);
  const countdownEl = el('span', { class: 'mon-countdown' });
  const refreshBtn = el(
    'button',
    { class: 'btn btn-primary' },
    MON_REFRESH_SVG + ' Verificar agora'
  );

  toolbar.appendChild(infoEl);
  toolbar.appendChild(search);
  toolbar.appendChild(countdownEl);
  toolbar.appendChild(refreshBtn);
  root.appendChild(toolbar);
  root.appendChild(groupsWrap);

  updateMonSearchState();
  renderMonChips();
  renderMonContent();

  window.api.monitor.getSnapshot().then((state) => {
    Mon.state = state;
    onMonUpdate();
    updateMonInfo(infoEl);
  });
  Mon._listener = window.api.monitor.onUpdate((state) => {
    Mon.state = state;
    Mon._nextTick = Date.now() + interval;
    onMonUpdate();
    updateMonInfo(infoEl);
  });

  Mon._nextTick = null;
  Mon._timer = setInterval(() => {
    if (!Mon._nextTick) {
      countdownEl.textContent = '';
      return;
    }
    const secs = Math.max(0, Math.round((Mon._nextTick - Date.now()) / 1000));
    countdownEl.textContent = secs > 0 ? `próxima em ${secs}s` : 'verificando…';
  }, 1000);

  refreshBtn.onclick = async () => {
    refreshBtn.disabled = true;
    refreshBtn.textContent = 'Verificando…';
    const state = await window.api.monitor.refresh();
    Mon.state = state;
    Mon._nextTick = Date.now() + interval;
    onMonUpdate();
    updateMonInfo(infoEl);
    refreshBtn.disabled = false;
    refreshBtn.innerHTML = MON_REFRESH_SVG + ' Verificar agora';
  };

  State.onLeave = () => {
    stopAllLive();
    if (Mon._listener) window.api.monitor.offUpdate(Mon._listener);
    if (Mon._timer) clearInterval(Mon._timer);
    Mon._listener = null;
    Mon._timer = null;
    Mon._search = null;
  };
}

/* ----------------------------- Problemas ----------------------------- */

// Reúne num só lugar os mesmos problemas que disparam os avisos do canto da
// tela (notificações do Windows): máquina offline, disco quase cheio,
// memória alta e toner baixo — assim dá para varrer tudo de uma vez e agir
// antes de virar chamado.
function collectProblems() {
  const s = State.settings || {};
  const diskPct = Number(s.diskAlertPct) || 0;
  const tonerPct = Number(s.tonerAlertPct) || 0;
  const RAM_PCT = 90; // memória não tem limite próprio nas Configurações

  const fmtDH = (iso) =>
    iso
      ? new Date(iso).toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        })
      : '';

  const probs = [];
  (State.db.devices || []).forEach((d) => {
    if (d.tipo === 'maquina') {
      const e = Mon.state[d.id];
      if (!e) return;
      if (e.online === false) {
        probs.push({
          sev: 'danger',
          gravidade: 'Crítico',
          device: d,
          problema: 'Offline',
          detalhe:
            'Sem responder ao ping' +
            (e.lastSeen ? ' — visto por último ' + fmtDH(e.lastSeen) : ''),
          act: 'mon'
        });
        return; // offline: a telemetria antiga não vira problema extra
      }
      if (diskPct > 0 && typeof e.disk === 'number' && e.disk >= diskPct) {
        probs.push({
          sev: 'danger',
          gravidade: 'Crítico',
          device: d,
          problema: 'Disco quase cheio',
          detalhe: `C: em ${e.disk}%` + (e.diskFree != null ? ` (livre ${e.diskFree} GB)` : ''),
          act: 'mon'
        });
      }
      if (typeof e.ram === 'number' && e.ram >= RAM_PCT) {
        probs.push({
          sev: 'warn',
          gravidade: 'Atenção',
          device: d,
          problema: 'Memória alta',
          detalhe: `RAM em ${e.ram}%`,
          act: 'mon'
        });
      }
    } else if (d.tipo === 'impressora' && tonerPct > 0 && d.snmp && d.snmp.ok) {
      const known = (d.snmp.toners || []).filter((t) => typeof t.pct === 'number' && t.pct >= 0);
      if (!known.length) return;
      const min = Math.min(...known.map((t) => t.pct));
      if (min <= tonerPct) {
        probs.push({
          sev: 'warn',
          gravidade: 'Atenção',
          device: d,
          problema: 'Toner baixo',
          detalhe: `Menor nível: ${min}%`,
          act: 'toner'
        });
      }
    }
  });

  // críticos primeiro; empate em ordem alfabética
  probs.sort(
    (a, b) =>
      (a.sev === 'danger' ? 0 : 1) - (b.sev === 'danger' ? 0 : 1) ||
      String(a.device.nome || '').localeCompare(String(b.device.nome || ''))
  );
  return probs;
}

function buildProblemas(wrap) {
  wrap.innerHTML = '';
  const probs = collectProblems();

  if (!probs.length) {
    wrap.appendChild(
      el(
        'div',
        { class: 'panel' },
        `<h2>✓ Nenhum problema detectado</h2>
         <p class="muted">Todas as máquinas monitoradas estão respondendo e dentro dos limites
         de disco, memória e toner. Os limites são ajustáveis em Configurações.</p>`
      )
    );
    return;
  }

  const criticos = probs.filter((p) => p.sev === 'danger').length;
  wrap.appendChild(
    el(
      'p',
      { class: 'muted' },
      `${probs.length} problema${probs.length > 1 ? 's' : ''} — ` +
        `${criticos} crítico${criticos === 1 ? '' : 's'}, ${probs.length - criticos} de atenção.`
    )
  );

  const tbl = el('table', { class: 'tbl' });
  tbl.innerHTML = `<thead><tr>
    <th>Gravidade</th><th>Equipamento</th><th>Setor</th><th>Problema</th><th>Detalhe</th><th></th>
  </tr></thead>`;
  const tb = el('tbody', {});
  probs.forEach((p) => {
    const tr = el('tr', {});
    tr.innerHTML = `
      <td><span class="badge ${p.sev}">${p.gravidade}</span></td>
      <td>${esc(p.device.nome || p.device.host || '—')}</td>
      <td>${esc(p.device.setor || '—')}</td>
      <td>${esc(p.problema)}</td>
      <td>${esc(p.detalhe)}</td>`;
    const td = el('td', {});
    const btn = el('button', { class: 'btn' }, p.act === 'toner' ? 'Pedir toner' : 'Ver máquina');
    btn.onclick = () => {
      if (p.act === 'toner') sendTonerRequest(p.device);
      else {
        // abre o Monitoramento já no setor da máquina com problema
        Mon.openGroup = p.device.setor || 'Sem setor';
        navigate('monitoramento');
      }
    };
    td.appendChild(btn);
    tr.appendChild(td);
    tb.appendChild(tr);
  });
  tbl.appendChild(tb);

  const panel = el('div', { class: 'panel' });
  panel.appendChild(tbl);
  wrap.appendChild(panel);
}

function renderProblemas(root) {
  root.appendChild(
    el(
      'p',
      { class: 'muted' },
      'Os mesmos avisos que aparecem no canto da tela (offline, disco, memória e toner), ' +
        'todos reunidos aqui e atualizados ao vivo.'
    )
  );
  const wrap = el('div', { id: 'probList' });
  root.appendChild(wrap);
  buildProblemas(wrap);

  // mesma fonte do Monitoramento: snapshot agora + atualizações ao vivo
  window.api.monitor.getSnapshot().then((state) => {
    Mon.state = state;
    buildProblemas(wrap);
  });
  const listener = window.api.monitor.onUpdate((state) => {
    Mon.state = state;
    buildProblemas(wrap);
  });
  State.onLeave = () => window.api.monitor.offUpdate(listener);
}

/* ========================= Relatórios (Fase 5) ========================= */

const Rel = { seg: 'inventario' };

function renderRelatorios(root) {
  const seg = el('div', { class: 'segment rel-tabs rel-print-hidden' });
  [
    ['inventario', 'Inventário'],
    ['chamados', 'Chamados'],
    ['impressao', 'Impressão'],
    ['consumo', 'Consumo de toner'],
    ['historico', 'Histórico'],
    ['etiquetas', 'Etiquetas']
  ].forEach(([key, lbl]) => {
    const b = el('button', { class: Rel.seg === key ? 'active' : '' }, lbl);
    b.onclick = () => {
      Rel.seg = key;
      navigate('relatorios');
    };
    seg.appendChild(b);
  });
  root.appendChild(seg);

  if (Rel.seg === 'inventario') renderRelInventario(root);
  else if (Rel.seg === 'chamados') renderRelChamados(root);
  else if (Rel.seg === 'impressao') renderRelImpressao(root);
  else if (Rel.seg === 'consumo') renderRelConsumo(root);
  else if (Rel.seg === 'historico') renderRelHistorico(root);
  else renderRelEtiquetas(root);
}

/* ─── aba Histórico (auditoria: o que foi feito e por quem) ─── */

const Hist = { dias: 30, autor: '', tipo: '', busca: '' };

function histFiltrado() {
  const corte = Hist.dias
    ? new Date(Date.now() - Hist.dias * 86400000).toISOString()
    : '0000-01-01';
  const q = Hist.busca.trim().toLowerCase();

  return (State.db.history || [])
    .filter((h) => !h.ts || h.ts >= corte)
    .filter((h) => !Hist.autor || (h.autor || '(não identificado)') === Hist.autor)
    .filter((h) => !Hist.tipo || h.tipo === Hist.tipo)
    .filter((h) => {
      if (!q) return true;
      return [h.tipo, h.alvo, h.setor, h.autor, h.descricao, h.titulo]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    })
    .slice()
    .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));
}

function renderRelHistorico(root) {
  const todos = State.db.history || [];
  const semAutor = todos.filter((h) => !h.autor).length;

  // Com ano: esta aba mostra até 90 dias (ou tudo), então "12/03" seria ambíguo.
  const fmtDH = (iso) =>
    iso
      ? new Date(iso).toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        })
      : '—';

  root.appendChild(
    el(
      'p',
      { class: 'muted' },
      'Tudo o que foi feito no CentralTI — cadastros, remoções, pedidos ao fornecedor e ações ' +
        'remotas — com o nome de quem fez.'
    )
  );

  // Se ninguém está identificado, explica porquê em vez de mostrar "—" sem contexto.
  if (semAutor === todos.length && todos.length) {
    const aviso = el('div', { class: 'panel aviso-auditoria' });
    aviso.innerHTML =
      '<strong>Os registos ainda não têm nome.</strong><br>' +
      '<span class="muted">Cadastre os operadores em Configurações → Operadores. ' +
      'A partir daí o app pede PIN ao abrir e passa a registar quem fez cada ação. ' +
      'O que já está no histórico continua sem identificação.</span>';
    root.appendChild(aviso);
  }

  /* ---- filtros ---- */
  const barra = el('div', { class: 'toolbar rel-print-hidden' });

  const busca = el('input', { class: 'search', placeholder: 'Buscar…', type: 'search' });
  busca.value = Hist.busca;
  busca.oninput = () => {
    Hist.busca = busca.value;
    atualizar();
  };
  barra.appendChild(busca);

  const selPeriodo = el('select');
  [
    [7, 'Últimos 7 dias'],
    [30, 'Últimos 30 dias'],
    [90, 'Últimos 90 dias'],
    [0, 'Tudo']
  ].forEach(([v, t]) => {
    const o = el('option', { value: String(v) }, t);
    if (Hist.dias === v) o.selected = true;
    selPeriodo.appendChild(o);
  });
  selPeriodo.onchange = () => {
    Hist.dias = Number(selPeriodo.value);
    atualizar();
  };
  barra.appendChild(selPeriodo);

  const autores = [...new Set(todos.map((h) => h.autor || '(não identificado)'))].sort();
  const selAutor = el('select');
  selAutor.appendChild(el('option', { value: '' }, 'Todas as pessoas'));
  autores.forEach((a) => {
    const o = el('option', { value: a }, esc(a));
    if (Hist.autor === a) o.selected = true;
    selAutor.appendChild(o);
  });
  selAutor.onchange = () => {
    Hist.autor = selAutor.value;
    atualizar();
  };
  barra.appendChild(selAutor);

  const tipos = [...new Set(todos.map((h) => h.tipo).filter(Boolean))].sort();
  const selTipo = el('select');
  selTipo.appendChild(el('option', { value: '' }, 'Todas as ações'));
  tipos.forEach((t) => {
    const o = el('option', { value: t }, esc(t));
    if (Hist.tipo === t) o.selected = true;
    selTipo.appendChild(o);
  });
  selTipo.onchange = () => {
    Hist.tipo = selTipo.value;
    atualizar();
  };
  barra.appendChild(selTipo);

  const expBtn = el(
    'button',
    { class: 'btn btn-primary' },
    '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg> Exportar Excel'
  );
  expBtn.onclick = async () => {
    const r = await window.api.report.historico(histFiltrado());
    if (r && r.ok) flashSaved('Histórico exportado');
  };
  barra.appendChild(expBtn);

  root.appendChild(barra);

  const painel = el('div', { class: 'panel' });
  root.appendChild(painel);

  function atualizar() {
    const lista = histFiltrado();
    painel.innerHTML = '';
    painel.appendChild(
      el('div', { class: 'muted' }, `Mostrando ${lista.length} de ${todos.length} registro(s)`)
    );
    if (!lista.length) {
      painel.appendChild(el('p', { class: 'muted' }, 'Nada encontrado com esses filtros.'));
      return;
    }
    const t = el('table', { class: 'tbl' });
    t.innerHTML =
      '<thead><tr><th>Data</th><th>Ação</th><th>Item</th><th>Setor</th><th>Quem fez</th><th>Detalhe</th></tr></thead>';
    const b = el('tbody');
    b.innerHTML = lista
      .map(
        (h) =>
          `<tr><td>${esc(fmtDH(h.ts))}</td>
           <td>${esc(h.tipo || '—')}</td>
           <td><strong>${esc(h.alvo || '—')}</strong></td>
           <td>${esc(h.setor) || '—'}</td>
           <td>${h.autor ? esc(h.autor) : '<span class="muted">não identificado</span>'}</td>
           <td>${esc(h.descricao || h.titulo || '—')}</td></tr>`
      )
      .join('');
    t.appendChild(b);
    painel.appendChild(t);
  }

  atualizar();
}

/* ─── aba Impressão (páginas por mês via contadores SNMP) ── */

async function renderRelImpressao(root) {
  const data = await window.api.report.impressaoData(6);
  const ymAtual = data.months.length ? data.months[data.months.length - 1].ym : '';
  const comLeitura = data.printers.filter((p) => p.lastCounter != null);
  const pagMes = data.printers.reduce((acc, p) => acc + (p.byMonth[ymAtual] || 0), 0);
  const pagTotal = data.printers.reduce((acc, p) => acc + (p.hasAny ? p.total : 0), 0);

  const sp = el('div', { class: 'panel' });
  sp.appendChild(el('h2', {}, 'Volume de impressão'));
  const sum = el('div', { class: 'rel-summary' });
  [
    [pagMes.toLocaleString('pt-BR'), 'Páginas este mês'],
    [pagTotal.toLocaleString('pt-BR'), 'Páginas (6 meses)'],
    [comLeitura.length, 'Impressoras com leitura']
  ].forEach(([v, l]) =>
    sum.appendChild(
      el(
        'div',
        { class: 'rel-stat' },
        `<span class="rel-stat-val">${v}</span><span class="rel-stat-lbl">${l}</span>`
      )
    )
  );
  sp.appendChild(sum);
  root.appendChild(sp);

  const toolbar = el('div', { class: 'toolbar' });
  const expBtn = el(
    'button',
    { class: 'btn btn-primary' },
    '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg> Exportar Excel (12 meses)'
  );
  expBtn.onclick = async () => {
    expBtn.disabled = true;
    const r = await window.api.report.impressao();
    expBtn.disabled = false;
    if (r.ok) flashSaved('Exportado: ' + r.path.split('\\').pop());
  };
  toolbar.appendChild(expBtn);
  root.appendChild(toolbar);

  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', {}, 'Páginas impressas por mês'));
  if (!comLeitura.length) {
    panel.appendChild(
      el(
        'p',
        { class: 'muted' },
        'Ainda sem leituras de contador. Elas são registradas a cada leitura SNMP ' +
          '(botão 🔄 nas impressoras ou a leitura automática) — o relatório vai se ' +
          'preenchendo com o tempo: o 1º mês fecha quando houver 2 leituras em dias diferentes.'
      )
    );
    root.appendChild(panel);
    return;
  }

  const tbl = el('table', { class: 'tbl' });
  tbl.innerHTML = `<thead><tr><th>Impressora</th><th>Setor</th>${data.months
    .map((m) => `<th>${esc(m.label)}</th>`)
    .join('')}<th>Total</th><th>Contador atual</th></tr></thead>`;
  const tb = el('tbody');
  // Monta tudo e atribui UMA vez: `innerHTML +=` dentro do laço reserializava
  // e reparseava a tabela inteira a cada linha (custo quadrático).
  tb.innerHTML = data.printers
    .slice()
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''))
    .map((p) => {
      const meses = data.months
        .map((m) => {
          const v = p.byMonth[m.ym];
          return `<td>${v != null ? v.toLocaleString('pt-BR') : '—'}</td>`;
        })
        .join('');
      return `<tr><td><strong>${esc(p.nome)}</strong></td><td>${esc(p.setor) || '—'}</td>${meses}
        <td><strong>${p.hasAny ? p.total.toLocaleString('pt-BR') : '—'}</strong></td>
        <td>${p.lastCounter != null ? p.lastCounter.toLocaleString('pt-BR') : '—'}</td></tr>`;
    })
    .join('');
  tbl.appendChild(tb);
  panel.appendChild(tbl);
  root.appendChild(panel);
}

/* ─── aba Chamados (toner / manutenção) ─────────────────── */

function renderRelChamados(root) {
  const cs = chamadoStats();
  const chamados = (State.db.history || [])
    .filter((h) => h.tipo === 'Chamado')
    .slice()
    .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));

  const sp = el('div', { class: 'panel' });
  sp.appendChild(el('h2', {}, 'Resumo de chamados'));
  const sum = el('div', { class: 'rel-summary' });
  [
    [cs.abertos, 'Em aberto', cs.abertos > 0 ? 'var(--warn)' : ''],
    [cs.mesToner, 'Trocas de toner (mês)'],
    [cs.mesReparo, 'Manutenções (mês)'],
    [cs.totToner, 'Toner (período todo)'],
    [cs.totReparo, 'Manutenção (período todo)']
  ].forEach(([v, l, c]) =>
    sum.appendChild(
      el(
        'div',
        { class: 'rel-stat' },
        `<span class="rel-stat-val"${c ? ` style="color:${c}"` : ''}>${v}</span><span class="rel-stat-lbl">${l}</span>`
      )
    )
  );
  sp.appendChild(sum);
  root.appendChild(sp);

  const toolbar = el('div', { class: 'toolbar' });
  const expBtn = el(
    'button',
    { class: 'btn btn-primary' },
    '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg> Exportar Excel (mês + total)'
  );
  expBtn.onclick = async () => {
    expBtn.disabled = true;
    const r = await window.api.report.chamados();
    expBtn.disabled = false;
    if (r.ok) flashSaved('Exportado: ' + r.path.split('\\').pop());
  };
  toolbar.appendChild(expBtn);
  root.appendChild(toolbar);

  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', {}, `Histórico de chamados (${chamados.length})`));
  if (!chamados.length) {
    panel.appendChild(
      el(
        'p',
        { class: 'muted' },
        'Nenhum chamado registrado ainda. Eles aparecem aqui quando você envia um pedido de toner ou manutenção pelo WhatsApp.'
      )
    );

    root.appendChild(panel);
    return;
  }
  const fmtDH = (iso) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const tbl = el('table', { class: 'tbl' });
  tbl.innerHTML =
    '<thead><tr><th>Data</th><th>Tipo</th><th>Impressora</th><th>Setor</th><th>Descrição</th><th>Quem</th><th>Status</th><th></th></tr></thead>';
  const tb = el('tbody');
  chamados.forEach((h) => {
    const tipo =
      h.kind === 'toner'
        ? '<span class="badge warn">Troca de toner</span>'
        : h.kind === 'reparo'
          ? '<span class="badge ok">Manutenção</span>'
          : esc(h.titulo || 'Chamado');

    const aberto = h.status !== 'resolvido';
    const status = aberto
      ? '<span class="badge warn">Aberto</span>'
      : `<span class="badge ok" title="Resolvido em ${esc(fmtDH(h.resolvedAt))}">Resolvido</span>`;
    // tempo de atendimento (abertura → resolução)
    let acao = '';
    if (!aberto && h.resolvedAt && h.ts) {
      const dias = (new Date(h.resolvedAt) - new Date(h.ts)) / 86400000;
      acao = `<small class="muted">${dias < 1 ? 'no mesmo dia' : Math.round(dias * 10) / 10 + ' dia(s)'}</small>`;
    }

    const tr = el('tr');
    tr.innerHTML = `<td>${esc(fmtDH(h.ts))}</td><td>${tipo}</td><td><strong>${esc(h.alvo || '—')}</strong></td><td>${esc(h.setor) || '—'}</td><td>${esc(h.descricao || '—')}</td><td>${esc(h.autor || '—')}</td><td>${status}</td>
      <td>${aberto ? '<button class="icon-btn resolve" title="Marcar como resolvido"><svg viewBox="0 0 24 24"><path d="M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z"/></svg></button>' : acao}</td>`;
    const rb = tr.querySelector('.resolve');
    if (rb) {
      rb.onclick = () => {
        h.status = 'resolvido';
        h.resolvedAt = new Date().toISOString();
        saveCol('history').then((ok) => {
          if (ok) flashSaved('Chamado resolvido');
          navigate('relatorios');
        });
      };
    }
    tb.appendChild(tr);
  });
  tbl.appendChild(tb);
  panel.appendChild(tbl);
  root.appendChild(panel);
}

/* ─── aba Inventário ─────────────────────────────────────── */

function renderRelInventario(root) {
  const { devices = [], toners = [] } = State.db;
  const maq = devices.filter((d) => d.tipo === 'maquina');
  const imp = devices.filter((d) => d.tipo === 'impressora');

  const summary = el('div', { class: 'rel-summary rel-print-hidden' });
  [
    [maq.length, 'Máquinas'],
    [imp.length, 'Impressoras'],
    [toners.filter((t) => t.status !== 'Descartado').length, 'Toners ativos'],
    [toners.filter((t) => t.status === 'Descartado').length, 'Toners descartados']
  ].forEach(([v, l]) => {
    summary.appendChild(
      el(
        'div',
        { class: 'rel-stat' },
        `<span class="rel-stat-val">${v}</span><span class="rel-stat-lbl">${l}</span>`
      )
    );
  });
  root.appendChild(summary);

  const toolbar = el('div', { class: 'toolbar rel-print-hidden' });
  const expBtn = el(
    'button',
    { class: 'btn btn-primary' },
    '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg> Exportar Excel'
  );
  expBtn.onclick = async () => {
    expBtn.disabled = true;
    const r = await window.api.report.inventario();
    expBtn.disabled = false;
    if (r.ok) flashSaved('Exportado: ' + r.path.split('\\').pop());
  };
  toolbar.appendChild(expBtn);
  root.appendChild(toolbar);

  if (!devices.length) {
    root.appendChild(
      el('div', { class: 'panel' }, '<p class="muted">Nenhum dispositivo cadastrado.</p>')
    );
    return;
  }

  if (maq.length) {
    const p = el('div', { class: 'panel' });
    p.appendChild(el('h2', {}, `Máquinas (${maq.length})`));
    const t = el('table', { class: 'tbl' });
    t.innerHTML = `<thead><tr><th>Nome</th><th>Setor</th><th>Host</th><th>Usuário</th><th>Patrimônio</th></tr></thead>`;
    const b = el('tbody');
    b.innerHTML = maq
      .map(
        (d) =>
          `<tr><td><strong>${esc(d.nome)}</strong></td><td>${esc(d.setor) || '—'}</td><td>${esc(d.host) || '—'}</td><td>${esc(d.usuario) || '—'}</td><td>${esc(d.patrimonio) || '—'}</td></tr>`
      )
      .join('');
    t.appendChild(b);
    p.appendChild(t);
    root.appendChild(p);
  }

  if (imp.length) {
    const p = el('div', { class: 'panel' });
    p.appendChild(el('h2', {}, `Impressoras (${imp.length})`));
    const t = el('table', { class: 'tbl' });
    t.innerHTML = `<thead><tr><th>Nome</th><th>Setor</th><th>Modelo</th><th>IP</th><th>Toner</th></tr></thead>`;
    const b = el('tbody');
    b.innerHTML = imp
      .map(
        (d) =>
          `<tr><td><strong>${esc(d.nome)}</strong></td><td>${esc(d.setor) || '—'}</td><td>${esc(d.modelo) || '—'}</td><td>${esc(d.ip) || '—'}</td><td>${esc(d.tonerModelo) || '—'}</td></tr>`
      )
      .join('');
    t.appendChild(b);
    p.appendChild(t);
    root.appendChild(p);
  }
}

/* ─── aba Consumo ────────────────────────────────────────── */

function renderRelConsumo(root) {
  const { toners = [] } = State.db;
  const counts = [
    [toners.filter((t) => t.status === 'Em estoque').length, 'Em estoque'],
    [toners.filter((t) => t.status === 'Em uso').length, 'Em uso'],
    [toners.filter((t) => t.status === 'Descartado').length, 'Descartados']
  ];

  const sp = el('div', { class: 'panel' });
  sp.appendChild(el('h2', {}, 'Status atual dos toners'));
  const sum = el('div', { class: 'rel-summary' });
  counts.forEach(([v, l]) =>
    sum.appendChild(
      el(
        'div',
        { class: 'rel-stat' },
        `<span class="rel-stat-val">${v}</span><span class="rel-stat-lbl">${l}</span>`
      )
    )
  );
  sp.appendChild(sum);
  root.appendChild(sp);

  const data = _monthlyToners(6);
  const hasData = data.some((d) => d.entradas + d.saidas > 0);

  const cp = el('div', { class: 'panel' });
  cp.appendChild(el('h2', {}, 'Movimentação de toners — últimos 6 meses'));

  if (hasData) {
    const wrap = el('div', { class: 'chart-wrap' });
    wrap.innerHTML = _tonerChartSvg(data);
    cp.appendChild(wrap);
    const legend = el('div', { class: 'chart-legend' });
    legend.innerHTML =
      '<span><span class="chart-dot ok"></span>Entradas</span><span><span class="chart-dot danger"></span>Saídas</span>';
    cp.appendChild(legend);
  } else {
    cp.appendChild(
      el(
        'div',
        { class: 'placeholder-note' },
        '<p>Ainda sem histórico. O gráfico aparece conforme você cadastra e remove toners.</p>'
      )
    );
  }
  root.appendChild(cp);
}

function _monthlyToners(months) {
  const now = new Date();
  const buckets = Array.from({ length: months }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return {
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: d
        .toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
        .replace(' de ', '/'),
      entradas: 0,
      saidas: 0
    };
  });
  (State.db.history || []).forEach((h) => {
    if (!String(h.alvo || '').startsWith('Toner')) return;
    const b = buckets.find((x) => x.key === (h.ts || '').slice(0, 7));
    if (!b) return;
    if (h.tipo === 'Cadastro') b.entradas++;
    if (h.tipo === 'Remoção') b.saidas++;
  });
  return buckets;
}

function _tonerChartSvg(data) {
  const W = 560,
    H = 160,
    PL = 34,
    PB = 24;
  const maxV = Math.max(1, ...data.flatMap((d) => [d.entradas, d.saidas]));
  const areaH = H - PB - 10;
  const slotW = (W - PL - 8) / data.length;
  const bw = Math.max(7, Math.floor(slotW * 0.28));

  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px;display:block">`;
  [0.5, 1].forEach((f) => {
    const v = Math.round(maxV * f),
      y = 10 + areaH - Math.round((v / maxV) * areaH);
    s += `<line x1="${PL}" y1="${y}" x2="${W - 4}" y2="${y}" stroke="var(--border)" stroke-width="0.5" stroke-dasharray="4,3"/>`;
    s += `<text x="${PL - 3}" y="${y + 3}" text-anchor="end" fill="var(--text-dim)" font-size="9">${v}</text>`;
  });
  s += `<line x1="${PL}" y1="8" x2="${PL}" y2="${10 + areaH}" stroke="var(--border)"/>`;
  s += `<line x1="${PL}" y1="${10 + areaH}" x2="${W - 4}" y2="${10 + areaH}" stroke="var(--border)"/>`;

  data.forEach((d, i) => {
    const cx = PL + slotW * i + slotW / 2;
    const x1 = cx - bw - 2,
      x2 = cx + 2,
      base = 10 + areaH;
    const h1 = d.entradas ? Math.max(3, Math.round((d.entradas / maxV) * areaH)) : 0;
    const h2 = d.saidas ? Math.max(3, Math.round((d.saidas / maxV) * areaH)) : 0;
    if (h1)
      s += `<rect x="${x1}" y="${base - h1}" width="${bw}" height="${h1}" fill="var(--ok)" rx="2" opacity=".85"/>`;
    if (d.entradas)
      s += `<text x="${x1 + bw / 2}" y="${base - h1 - 3}" text-anchor="middle" fill="var(--text)" font-size="9">${d.entradas}</text>`;
    if (h2)
      s += `<rect x="${x2}" y="${base - h2}" width="${bw}" height="${h2}" fill="var(--danger)" rx="2" opacity=".85"/>`;
    if (d.saidas)
      s += `<text x="${x2 + bw / 2}" y="${base - h2 - 3}" text-anchor="middle" fill="var(--text)" font-size="9">${d.saidas}</text>`;
    s += `<text x="${cx}" y="${base + 14}" text-anchor="middle" fill="var(--text-dim)" font-size="9">${d.label}</text>`;
  });
  return s + '</svg>';
}

/* ─── aba Etiquetas ─────────────────────────────────────── */

function renderRelEtiquetas(root) {
  const machines = State.db.devices.filter((d) => d.tipo === 'maquina');

  if (!machines.length) {
    root.appendChild(
      el('div', { class: 'panel' }, '<p class="muted">Nenhuma máquina cadastrada.</p>')
    );
    return;
  }

  const printSvg =
    '<svg viewBox="0 0 24 24"><path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z"/></svg>';
  const toolbar = el('div', { class: 'toolbar rel-print-hidden' });
  const printBtn = el(
    'button',
    { class: 'btn btn-primary', disabled: 'true' },
    'Gerando QR Codes…'
  );
  printBtn.onclick = () => {
    document.body.classList.add('print-mode');
    window.print();
    window.addEventListener('afterprint', () => document.body.classList.remove('print-mode'), {
      once: true
    });
  };
  toolbar.appendChild(printBtn);
  root.appendChild(toolbar);

  const grid = el('div', { class: 'rel-label-grid' });
  root.appendChild(grid);

  const qrJobs = machines.map((d) => {
    const card = el('div', { class: 'rel-label-card' });
    card.innerHTML = `
      <div class="rel-label-name">${esc(d.nome)}</div>
      <div class="rel-label-info">
        ${d.setor ? `<div><b>Setor:</b> ${esc(d.setor)}</div>` : ''}
        ${d.host ? `<div><b>Host:</b> ${esc(d.host)}</div>` : ''}
        ${d.patrimonio ? `<div><b>Patrimônio:</b> ${esc(d.patrimonio)}</div>` : ''}
        ${d.usuario ? `<div><b>Usuário:</b> ${esc(d.usuario)}</div>` : ''}
      </div>
      <div class="rel-label-qr" id="qlabel-${d.id}"><span class="rel-qr-spin">⟳</span></div>
    `;
    grid.appendChild(card);

    const qrText = [
      d.nome,
      d.setor && 'Setor: ' + d.setor,
      d.host && 'Host: ' + d.host,
      d.patrimonio && 'Pat: ' + d.patrimonio
    ]
      .filter(Boolean)
      .join('\n');
    return window.api.qr
      .generate(qrText)
      .then((url) => {
        const qe = document.getElementById('qlabel-' + d.id);
        if (qe) qe.innerHTML = `<img src="${url}" width="96" height="96" alt="QR">`;
      })
      .catch(() => {});
  });

  // só libera a impressão quando todos os QRs estiverem prontos
  Promise.all(qrJobs).then(() => {
    printBtn.disabled = false;
    printBtn.innerHTML = printSvg + ' Imprimir etiquetas';
  });
}

/* ----------------------------- Configurações ----------------------------- */

function renderConfig(root) {
  const s = State.settings;

  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', {}, 'Aparência'));
  const row = el('div', { class: 'row' });
  const themeField = el('label', { class: 'field' }, '<span>Tema</span>');
  const sel = el('select');
  [
    ['escuro', 'Escuro'],
    ['claro', 'Claro']
  ].forEach(([v, t]) => {
    const o = el('option', { value: v }, t);
    if ((s.theme || DEFAULT_THEME) === v) o.selected = true;
    sel.appendChild(o);
  });
  sel.addEventListener('change', async () => {
    applyTheme(sel.value);
    State.settings = await window.api.setSettings({ theme: sel.value });
    flashSaved('Tema salvo');
  });
  themeField.appendChild(sel);
  row.appendChild(themeField);
  panel.appendChild(row);
  root.appendChild(panel);

  // helper de campo de texto que salva ao sair do campo
  const mkField = (label, key, ph) => {
    const f = el('label', { class: 'field' }, `<span>${esc(label)}</span>`);
    const inp = el('input', { type: 'text' });
    inp.value = s[key] || '';
    if (ph) inp.placeholder = ph;
    inp.onchange = async () => {
      State.settings = await window.api.setSettings({ [key]: inp.value.trim() });
      flashSaved('Salvo');
    };
    f.appendChild(inp);
    return f;
  };

  // Fornecedor de toner / manutenção (WhatsApp)
  const fp = el('div', { class: 'panel' });
  fp.appendChild(el('h2', {}, 'Fornecedor de toner / manutenção'));
  fp.appendChild(
    el(
      'p',
      { class: 'muted' },
      'Usado nos botões "Pedir toner / reparo" das impressoras e na aba WhatsApp.'
    )
  );
  const frow = el('div', { class: 'row' });
  frow.appendChild(mkField('Nome do fornecedor', 'fornecedorNome', 'Ex.: FG Copiadora'));
  frow.appendChild(mkField('WhatsApp (com DDD)', 'fornecedorWhats', 'Ex.: 67 99999-9999'));
  fp.appendChild(frow);
  root.appendChild(fp);

  // helper de campo numérico (0 = recurso desligado)
  const mkNumField = (label, key) => {
    const f = el('label', { class: 'field' }, `<span>${esc(label)}</span>`);
    const inp = el('input', { type: 'number', min: '0' });
    inp.value = s[key] ?? 0;
    inp.onchange = async () => {
      State.settings = await window.api.setSettings({ [key]: Math.max(0, Number(inp.value) || 0) });
      flashSaved('Salvo');
    };
    f.appendChild(inp);
    return f;
  };

  // Rede (SNMP das impressoras)
  const np = el('div', { class: 'panel' });
  np.appendChild(el('h2', {}, 'Rede'));
  const nrow = el('div', { class: 'row' });
  nrow.appendChild(mkField('Comunidade SNMP das impressoras', 'snmpCommunity', 'public'));
  nrow.appendChild(
    mkNumField('Leitura automática das impressoras (min, 0 = desligada)', 'snmpAutoMin')
  );
  np.appendChild(nrow);
  root.appendChild(np);

  // Monitoramento & alertas
  const mp = el('div', { class: 'panel' });
  mp.appendChild(el('h2', {}, 'Monitoramento & alertas'));
  mp.appendChild(
    el(
      'p',
      { class: 'muted' },
      'Os alertas aparecem como notificação do Windows. Use 0 para desligar um alerta.'
    )
  );
  const mrow = el('div', { class: 'row' });
  mrow.appendChild(mkNumField('Intervalo do ping (s)', 'pingIntervalSec'));
  mrow.appendChild(mkNumField('Telemetria CPU/RAM/disco (s)', 'telemetryIntervalSec'));
  mrow.appendChild(mkNumField('Alerta de máquina offline (min)', 'alertOfflineMin'));
  mrow.appendChild(mkNumField('Alerta de disco cheio (%)', 'diskAlertPct'));
  mrow.appendChild(mkNumField('Alerta de toner baixo (%)', 'tonerAlertPct'));
  mp.appendChild(mrow);
  root.appendChild(mp);

  const bk = el('div', { class: 'panel' });
  bk.appendChild(el('h2', {}, 'Dados & Backup'));
  bk.appendChild(
    el(
      'p',
      { class: 'muted' },
      'Os dados ficam num arquivo JSON local. Exporte regularmente para ter cópia de segurança.'
    )
  );
  const actions = el('div', { class: 'row' });

  const expBtn = el(
    'button',
    { class: 'btn btn-primary' },
    '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg> Exportar dados'
  );
  expBtn.addEventListener('click', async () => {
    const r = await window.api.exportDb();
    if (r.ok) flashSaved('Exportado');
  });

  const impBtn = el(
    'button',
    { class: 'btn' },
    '<svg viewBox="0 0 24 24"><path d="M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z" transform="rotate(180 12 11)"/></svg> Importar dados'
  );
  impBtn.addEventListener('click', async () => {
    const r = await window.api.importDb();
    if (r.ok) {
      State.db = r.db;
      State.settings = await window.api.getSettings();
      applyTheme(State.settings.theme);
      flashSaved('Importado');
      navigate('dashboard');
    } else if (r.err) {
      alert('Não foi possível importar: ' + r.err);
    }
  });

  actions.appendChild(expBtn);
  actions.appendChild(impBtn);
  bk.appendChild(actions);
  root.appendChild(bk);

  // mkNumField é local desta função — passa-se explicitamente para o painel de
  // operadores poder reutilizar o mesmo campo numérico.
  renderOperadores(root, mkNumField);
}

/**
 * Gestão de operadores. Enquanto a lista está vazia, o app não pede PIN —
 * é o que evita trancar instalações que já estão a funcionar. O aviso na tela
 * deixa isso explícito para quem cadastra o primeiro.
 */
function renderOperadores(root, mkNumField) {
  const box = el('div', { class: 'panel' });
  box.appendChild(el('h2', {}, 'Operadores (quem usa o app)'));
  const info = el('p', { class: 'muted' });
  box.appendChild(info);

  const lista = el('div', { class: 'op-list' });
  box.appendChild(lista);

  const linhaCfg = el('div', { class: 'row' });
  linhaCfg.appendChild(
    mkNumField('Sair sozinho após inatividade (min, 0 = nunca)', 'autoLogoutMin')
  );
  box.appendChild(linhaCfg);

  const addBtn = el('button', { class: 'btn btn-primary' }, '+ Novo operador');
  addBtn.addEventListener('click', () => {
    openModal({
      title: 'Novo operador',
      fields: [
        { name: 'nome', label: 'Nome', required: true, placeholder: 'Ex.: Ana Paula' },
        { name: 'pin', label: 'PIN (4 a 8 dígitos)', type: 'password', required: true }
      ],
      submitLabel: 'Cadastrar',
      onSubmit: async (data, close) => {
        const r = await window.api.auth.addOperator(data.nome, data.pin);
        if (!r || !r.ok) {
          alert((r && r.error) || 'Não foi possível cadastrar.');
          return;
        }
        close();
        flashSaved('Operador cadastrado');
        // Passa a exigir login JÁ, sem esperar reiniciar o app. Sem isto, entre
        // cadastrar o primeiro operador e reabrir o programa ninguém estava
        // autenticado — e tudo o que fosse feito nesse intervalo ficava gravado
        // SEM nome, silenciosamente.
        await exigirLoginSeNecessario();
        navigate('config');
      }
    });
  });
  box.appendChild(addBtn);
  root.appendChild(box);

  window.api.auth.operators().then((ops) => {
    info.textContent = ops.length
      ? 'O app pede PIN ao abrir, e cada ação fica registada com o nome de quem a fez.'
      : 'Nenhum operador cadastrado — o app abre sem pedir PIN e o histórico não identifica quem fez cada ação. Cadastre operadores para passar a exigir login.';
    lista.innerHTML = '';
    ops.forEach((o) => {
      const linha = el('div', { class: 'op-item' }, `<span>${esc(o.nome)}</span>`);
      const rm = el('button', { class: 'btn btn-sm' }, 'Remover');
      rm.addEventListener('click', () => {
        confirmDialog(`Remover o operador "${o.nome}"?`, async () => {
          const r = await window.api.auth.removeOperator(o.id);
          if (r && r.ok) {
            flashSaved(
              r.restantes ? 'Operador removido' : 'Removido — o app volta a abrir sem PIN'
            );
            navigate('config');
          } else {
            alert((r && r.error) || 'Não foi possível remover.');
          }
        });
      });
      linha.appendChild(rm);
      lista.appendChild(linha);
    });
  });
}

/* ----------------------------- go ----------------------------- */

window.addEventListener('DOMContentLoaded', boot);
