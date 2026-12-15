'use strict';

const XLSX = require('xlsx');
const QRCode = require('qrcode');

/* ──────────────────────────────────────────────
   Excel — inventário completo (3 abas)
   ────────────────────────────────────────────── */

function generateInventarioXlsx(db) {
  const wb = XLSX.utils.book_new();

  const maqRows = [
    ['Nome', 'Setor', 'Host / IP', 'Usuário', 'Patrimônio', 'Observações', 'Cadastrado em'],
    ...(db.devices || [])
      .filter((d) => d.tipo === 'maquina')
      .map((d) => [
        d.nome,
        d.setor,
        d.host,
        d.usuario,
        d.patrimonio,
        d.obs,
        d.criadoEm ? d.criadoEm.slice(0, 10) : ''
      ])
  ];
  XLSX.utils.book_append_sheet(wb, _sheet(maqRows), 'Máquinas');

  const impRows = [
    ['Nome', 'Setor', 'Modelo', 'IP', 'Patrimônio', 'Toner', 'Observações', 'Cadastrado em'],
    ...(db.devices || [])
      .filter((d) => d.tipo === 'impressora')
      .map((d) => [
        d.nome,
        d.setor,
        d.modelo,
        d.ip,
        d.patrimonio,
        d.tonerModelo,
        d.obs,
        d.criadoEm ? d.criadoEm.slice(0, 10) : ''
      ])
  ];
  XLSX.utils.book_append_sheet(wb, _sheet(impRows), 'Impressoras');

  const tonRows = [
    [
      'Marca',
      'Modelo',
      'Status',
      'Setor',
      'Impressora (se em uso)',
      'Observações',
      'Cadastrado em'
    ],
    ...(db.toners || []).map((t) => [
      t.marca,
      t.modelo,
      t.status,
      t.setor,
      t.impressora,
      t.obs,
      t.criadoEm ? t.criadoEm.slice(0, 10) : ''
    ])
  ];
  XLSX.utils.book_append_sheet(wb, _sheet(tonRows), 'Toners');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/**
 * Excel — histórico completo (auditoria): tudo o que foi feito e por quem.
 * Recebe já filtrado pela tela, para que o arquivo corresponda exatamente ao
 * que a pessoa está vendo — nada pior que exportar e vir coisa diferente.
 */
function generateHistoricoXlsx(entradas) {
  const lista = (entradas || []).slice().sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));
  const rows = [['Data', 'Hora', 'Ação', 'Item', 'Setor', 'Quem fez', 'Detalhe', 'Situação']];

  lista.forEach((h) => {
    const d = h.ts ? new Date(h.ts) : null;
    rows.push([
      d ? d.toLocaleDateString('pt-BR') : '',
      d ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '',
      h.tipo || '',
      h.alvo || '',
      h.setor || '',
      h.autor || '(não identificado)',
      h.descricao || h.titulo || '',
      h.tipo === 'Chamado' ? (h.status === 'resolvido' ? 'Resolvido' : 'Aberto') : ''
    ]);
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, _sheet(rows), 'Histórico');

  // Resumo por pessoa: responde "quem mexeu em quê" sem ler linha a linha.
  const porAutor = new Map();
  lista.forEach((h) => {
    const quem = h.autor || '(não identificado)';
    if (!porAutor.has(quem)) porAutor.set(quem, new Map());
    const porTipo = porAutor.get(quem);
    porTipo.set(h.tipo || '—', (porTipo.get(h.tipo || '—') || 0) + 1);
  });

  const tipos = [...new Set(lista.map((h) => h.tipo || '—'))].sort();
  const resumo = [['Quem fez', ...tipos, 'Total']];
  [...porAutor.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([quem, porTipo]) => {
      const linha = tipos.map((t) => porTipo.get(t) || 0);
      resumo.push([quem, ...linha, linha.reduce((s, n) => s + n, 0)]);
    });
  XLSX.utils.book_append_sheet(wb, _sheet(resumo), 'Resumo por pessoa');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/* Excel — chamados (toner / manutenção) com resumo mensal */
function generateChamadosXlsx(history) {
  const chamados = (history || []).filter((h) => h.tipo === 'Chamado');
  const tipoTxt = (k) =>
    k === 'toner' ? 'Troca de toner' : k === 'reparo' ? 'Manutenção' : 'Chamado';

  const rows = [
    [
      'Data',
      'Hora',
      'Tipo',
      'Impressora',
      'Setor',
      'Descrição',
      'Quem registou',
      'Status',
      'Resolvido em',
      'Tempo (dias)'
    ]
  ];
  chamados
    .slice()
    .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''))
    .forEach((h) => {
      const d = h.ts ? new Date(h.ts) : null;
      const res = h.resolvedAt ? new Date(h.resolvedAt) : null;
      const dias = d && res ? Math.round(((res.getTime() - d.getTime()) / 86400000) * 10) / 10 : '';
      rows.push([
        d ? d.toLocaleDateString('pt-BR') : '',
        d ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '',
        tipoTxt(h.kind),
        h.alvo || '',
        h.setor || '',
        h.descricao || '',
        h.autor || '',
        h.status === 'resolvido' ? 'Resolvido' : 'Aberto',
        res ? res.toLocaleDateString('pt-BR') : '',
        dias
      ]);
    });

  // resumo por mês
  const porMes = {};
  chamados.forEach((h) => {
    const ym = (h.ts || '').slice(0, 7);
    if (!ym) return;
    porMes[ym] = porMes[ym] || { toner: 0, reparo: 0 };
    if (h.kind === 'toner') porMes[ym].toner++;
    else if (h.kind === 'reparo') porMes[ym].reparo++;
  });
  const resumo = [['Mês', 'Trocas de toner', 'Manutenções', 'Total']];
  Object.keys(porMes)
    .sort()
    .reverse()
    .forEach((ym) => {
      const m = porMes[ym];
      resumo.push([ym, m.toner, m.reparo, m.toner + m.reparo]);
    });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, _sheet(resumo), 'Resumo mensal');
  XLSX.utils.book_append_sheet(wb, _sheet(rows), 'Chamados');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/* ──────────────────────────────────────────────
   Impressão — páginas por mês a partir das leituras
   de contador (db.counters, 1 amostra/dia/impressora)
   ────────────────────────────────────────────── */

/**
 * Páginas impressas por impressora por mês.
 * Mês M = (última leitura em M) − (última leitura antes de M).
 * Sem leitura anterior, usa a primeira do próprio mês (parcial).
 * Contador que regrediu (troca de placa/reset) → mês fica sem valor.
 */
function monthlyPages(db, months = 12) {
  const printers = (db.devices || []).filter((d) => d.tipo === 'impressora');
  const byDevice = {};
  (db.counters || []).forEach((c) => {
    if (typeof c.counter !== 'number') return;
    (byDevice[c.deviceId] = byDevice[c.deviceId] || []).push(c);
  });
  Object.values(byDevice).forEach((arr) => arr.sort((a, b) => a.day.localeCompare(b.day)));

  const now = new Date();
  const cols = Array.from({ length: months }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return {
      ym: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: d
        .toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
        .replace('. de ', '/')
    };
  });

  const linhas = printers.map((d) => {
    const arr = byDevice[d.id] || [];
    const byMonth = {};
    let total = 0;
    let hasAny = false;
    cols.forEach(({ ym }) => {
      const inM = arr.filter((c) => c.day.slice(0, 7) === ym);
      const before = arr.filter((c) => c.day.slice(0, 7) < ym);
      let pages = null;
      if (inM.length) {
        const end = inM[inM.length - 1].counter;
        const start = before.length
          ? before[before.length - 1].counter
          : inM.length > 1
            ? inM[0].counter
            : null;
        if (start != null && end >= start) pages = end - start;
      }
      byMonth[ym] = pages;
      if (pages != null) {
        total += pages;
        hasAny = true;
      }
    });
    return {
      id: d.id,
      nome: d.nome,
      setor: d.setor || '',
      byMonth,
      total,
      hasAny,
      lastCounter: arr.length ? arr[arr.length - 1].counter : null,
      lastDay: arr.length ? arr[arr.length - 1].day : null
    };
  });
  return { months: cols, printers: linhas };
}

/* Excel — páginas por mês (franquia/custo) + leituras brutas */
function generateImpressaoXlsx(db, months = 12) {
  const { months: cols, printers } = monthlyPages(db, months);

  const rows = [['Impressora', 'Setor', ...cols.map((c) => c.label), 'Total', 'Contador atual']];
  printers.forEach((p) =>
    rows.push([
      p.nome,
      p.setor,
      ...cols.map((c) => p.byMonth[c.ym] ?? ''),
      p.hasAny ? p.total : '',
      p.lastCounter ?? ''
    ])
  );

  const leituras = [['Data', 'Impressora', 'Setor', 'Contador']];
  (db.counters || [])
    .slice()
    .sort((a, b) => (b.day || '').localeCompare(a.day || ''))
    .forEach((c) => leituras.push([c.day, c.nome || '', c.setor || '', c.counter]));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, _sheet(rows), 'Páginas por mês');
  XLSX.utils.book_append_sheet(wb, _sheet(leituras), 'Leituras');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// Evita injeção de fórmula: célula de texto começando com =, +, -, @ (ou tab/CR)
// é interpretada como fórmula por Excel/Sheets ao abrir o arquivo. Um valor
// desses pode vir de um campo livre (nome, observações) digitado por qualquer
// usuário do inventário, ou de um banco importado (db:import) — não é
// confiável. Prefixar com aspas simples força o Excel a tratar como texto.
function _sanitizeCell(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

function _sheet(rows) {
  const safeRows = rows.map((r) => r.map(_sanitizeCell));
  const ws = XLSX.utils.aoa_to_sheet(safeRows);
  // largura automática: máximo de 40 chars por coluna
  ws['!cols'] = rows[0].map((_, ci) => ({
    wch: Math.min(
      40,
      Math.max(...rows.map((r) => String(r[ci] ?? '').length), String(rows[0][ci]).length) + 2
    )
  }));
  return ws;
}

/* ──────────────────────────────────────────────
   Monitoramento — inventário + telemetria (Excel e CSV)
   Usa o último estado coletado pelo monitor (ping + WMI).
   ────────────────────────────────────────────── */

const MON_HEADERS = [
  'Nome',
  'Setor',
  'Host',
  'Porta',
  'Status',
  'Usuário logado',
  'Windows',
  'Versão',
  'Fabricante',
  'Modelo',
  'Nº de série',
  'IP',
  'MAC',
  'CPU %',
  'RAM %',
  'Disco livre (GB)',
  'Disco total (GB)',
  'Ligada há',
  'Ping (ms)',
  'Última verificação'
];

function _uptime(boot) {
  if (!boot) return '';
  const b = String(boot);
  const dt = new Date(
    `${b.slice(0, 4)}-${b.slice(4, 6)}-${b.slice(6, 8)}T${b.slice(8, 10)}:${b.slice(10, 12)}:${b.slice(12, 14)}`
  );
  const secs = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (!Number.isFinite(secs) || secs < 0) return '';
  const d = Math.floor(secs / 86400),
    h = Math.floor((secs % 86400) / 3600),
    m = Math.floor((secs % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** setor: nome do setor, ou vazio/'TODOS' para todas. Máquinas sem setor = "Sem setor". */
function monitorRows(db, state, setor) {
  const filtro = setor && String(setor).toUpperCase() !== 'TODOS' ? String(setor) : null;
  return (db.devices || [])
    .filter((d) => d.tipo === 'maquina')
    .filter((d) => !filtro || (d.setor || 'Sem setor') === filtro)
    .sort(
      (a, b) =>
        (a.setor || '').localeCompare(b.setor || '', 'pt-BR') ||
        (a.nome || '').localeCompare(b.nome || '', 'pt-BR')
    )
    .map((d) => {
      const e = (state || {})[d.id] || {};
      const status = !d.host
        ? 'SEM HOST'
        : e.lastCheck
          ? e.online
            ? 'ONLINE'
            : 'OFFLINE'
          : 'NÃO VERIFICADA';
      const v = (x) => (x == null ? '' : x);
      return [
        d.nome,
        d.setor || 'Sem setor',
        d.host || '',
        d.vncPorta || '5900',
        status,
        v(e.user) || d.usuario || '',
        v(e.osname),
        v(e.osver),
        v(e.vendor),
        v(e.model),
        v(e.serial),
        v(e.ip) || d.host || '',
        v(e.mac),
        v(e.cpu),
        v(e.ram),
        v(e.diskFree),
        v(e.diskTotal),
        _uptime(e.boot),
        v(e.latency),
        e.lastCheck ? e.lastCheck.replace('T', ' ').slice(0, 19) : ''
      ];
    });
}

function generateMonitorXlsx(db, state, setor) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    _sheet([MON_HEADERS, ...monitorRows(db, state, setor)]),
    'Monitoramento'
  );
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// CSV com ';' e BOM UTF-8: o Excel em pt-BR abre direto, com os acentos corretos.
function generateMonitorCsv(db, state, setor) {
  const cel = (x) => {
    let s = String(x ?? '');
    // célula que começa com = + - @ viraria fórmula no Excel: prefixa com apóstrofo
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const linhas = [MON_HEADERS, ...monitorRows(db, state, setor)].map((r) => r.map(cel).join(';'));
  return '﻿' + linhas.join('\r\n') + '\r\n';
}

/* ──────────────────────────────────────────────
   QR Code — data URL PNG para a etiqueta
   ────────────────────────────────────────────── */

async function generateQr(text, width = 240) {
  return QRCode.toDataURL(String(text), {
    width: Math.max(120, Math.min(600, Number(width) || 240)),
    margin: 1,
    errorCorrectionLevel: 'L', // mais capacidade p/ URLs longas (wa.me com mensagem)
    color: { dark: '#000000', light: '#ffffff' }
  });
}

module.exports = {
  generateInventarioXlsx,
  generateChamadosXlsx,
  generateImpressaoXlsx,
  generateHistoricoXlsx,
  generateMonitorXlsx,
  generateMonitorCsv,
  monitorRows,
  monthlyPages,
  generateQr
};
