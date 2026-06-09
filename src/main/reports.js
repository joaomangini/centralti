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

/* Excel — chamados (toner / manutenção) com resumo mensal */
function generateChamadosXlsx(history) {
  const chamados = (history || []).filter((h) => h.tipo === 'Chamado');
  const tipoTxt = (k) =>
    k === 'toner' ? 'Troca de toner' : k === 'reparo' ? 'Manutenção' : 'Chamado';

  const rows = [['Data', 'Hora', 'Tipo', 'Impressora', 'Setor', 'Descrição']];
  chamados
    .slice()
    .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''))
    .forEach((h) => {
      const d = h.ts ? new Date(h.ts) : null;
      rows.push([
        d ? d.toLocaleDateString('pt-BR') : '',
        d ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '',
        tipoTxt(h.kind),
        h.alvo || '',
        h.setor || '',
        h.descricao || ''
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

function _sheet(rows) {
  const ws = XLSX.utils.aoa_to_sheet(rows);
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

module.exports = { generateInventarioXlsx, generateChamadosXlsx, generateQr };
