/* global require, module, process */
'use strict';

/**
 * Dados FICTÍCIOS para a demo em Docker.
 *
 * Nada aqui vem de um banco real: nomes, setores, patrimônios e usuários são
 * inventados. Os endereços usam as faixas reservadas para documentação
 * (RFC 5737: 192.0.2.0/24 e 198.51.100.0/24), que nunca existem numa rede de
 * verdade — então mesmo um clique errado não encosta em equipamento real.
 *
 * Só roda se o centralti-data.json ainda NÃO existir no diretório de dados.
 * Reiniciar o container não recria nem sobrescreve nada.
 */

const fs = require('fs');
const path = require('path');
const { defaultDb } = require('../src/main/store');

const ARQUIVO = 'centralti-data.json';

/** Máquinas que a demo mostra como desligadas (o monitor simulado lê isto). */
const OFFLINE_DEMO = ['m10'];

// PRNG determinístico: a demo gera sempre os mesmos números, em qualquer máquina.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MAQUINAS = [
  ['Recepção', 'PC-RECEPCAO-01', 'ana.demo'],
  ['Recepção', 'PC-RECEPCAO-02', 'bruno.demo'],
  ['Farmácia', 'PC-FARMACIA-01', 'carla.demo'],
  ['Farmácia', 'PC-FARMACIA-02', 'diego.demo'],
  ['UTI', 'PC-UTI-01', 'enf.elisa'],
  ['UTI', 'PC-UTI-02', 'enf.fabio'],
  ['Enfermagem', 'PC-ENFERMAGEM-01', 'enf.gabi'],
  ['Laboratório', 'PC-LAB-01', 'hugo.demo'],
  ['Administração', 'PC-ADM-01', 'iris.demo'],
  ['Administração', 'PC-ADM-02', 'joana.demo'],
  ['Almoxarifado', 'PC-ALMOX-01', 'luis.demo'],
  ['TI', 'PC-TI-NOTE', 'suporte.demo']
];

const IMPRESSORAS = [
  ['Recepção', 'IMP-RECEPCAO', 'HP LaserJet M428', 'HP CF259A'],
  ['Farmácia', 'IMP-FARMACIA', 'Brother HL-L2360', 'Brother TN-2370'],
  ['Administração', 'IMP-ADM', 'Samsung M2020', 'Samsung MLT-D111S'],
  ['Laboratório', 'IMP-LAB', 'HP LaserJet M428', 'HP CF259A']
];

const pad = (n) => String(n).padStart(2, '0');
const dia = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Monta o banco de demonstração completo. */
function gerar(agora = new Date()) {
  const rnd = mulberry32(20260101);
  const mesesAtras = (m, d = 10) => new Date(agora.getFullYear(), agora.getMonth() - m, d, 9, 0, 0);
  const iso = (m, d) => mesesAtras(m, d).toISOString();

  const db = defaultDb();

  db.devices = [
    ...MAQUINAS.map(([setor, nome, usuario], i) => ({
      id: `m${i + 1}`,
      tipo: 'maquina',
      nome,
      setor,
      host: `192.0.2.${10 + i}`,
      usuario,
      patrimonio: `DEMO-${1001 + i}`,
      vncPorta: '5900',
      criadoEm: iso(6 - (i % 6))
    })),
    ...IMPRESSORAS.map(([setor, nome, modelo, tonerModelo], i) => ({
      id: `p${i + 1}`,
      tipo: 'impressora',
      nome,
      setor,
      modelo,
      ip: `198.51.100.${30 + i}`,
      tonerModelo,
      patrimonio: `DEMO-${2001 + i}`,
      criadoEm: iso(8 - i)
    }))
  ];

  db.toners = [
    ['HP', 'CF259A', 'Em estoque', 'Almoxarifado', 5],
    ['HP', 'CF259A', 'Em estoque', 'Almoxarifado', 3],
    ['HP', 'CF259A', 'Em uso', 'Recepção', 1, 'IMP-RECEPCAO'],
    ['Brother', 'TN-2370', 'Em estoque', 'Almoxarifado', 2],
    ['Brother', 'TN-2370', 'Em uso', 'Farmácia', 1, 'IMP-FARMACIA'],
    ['Samsung', 'MLT-D111S', 'Em estoque', 'TI', 0]
  ].map(([marca, modelo, status, setor, m, impressora], i) => ({
    id: `t${i + 1}`,
    marca,
    modelo,
    status,
    setor,
    ...(impressora ? { impressora } : {}),
    criadoEm: iso(m)
  }));

  // Uma leitura de contador por mês e impressora, sempre crescente.
  db.counters = [];
  IMPRESSORAS.forEach(([setor, nome], i) => {
    let contador = 12000 + i * 7000;
    for (let m = 12; m >= 0; m--) {
      contador += Math.round(900 + rnd() * 1500);
      const d = mesesAtras(m);
      db.counters.push({
        id: `c-p${i + 1}-${m}`,
        deviceId: `p${i + 1}`,
        nome,
        setor,
        day: dia(d),
        ts: d.toISOString(),
        counter: contador
      });
    }
  });

  db.history = [
    { id: 'h1', ts: iso(5), tipo: 'Cadastro', alvo: 'Toner HP CF259A' },
    { id: 'h2', ts: iso(4), tipo: 'Cadastro', alvo: 'Toner Brother TN-2370' },
    { id: 'h3', ts: iso(3), tipo: 'Remoção', alvo: 'Toner HP CF259A' },
    { id: 'h4', ts: iso(2), tipo: 'Cadastro', alvo: 'Toner Samsung MLT-D111S' },
    { id: 'h5', ts: iso(1), tipo: 'Remoção', alvo: 'Toner Brother TN-2370' },
    {
      id: 'k1',
      ts: iso(1),
      tipo: 'Chamado',
      kind: 'reparo',
      alvo: 'IMP-ADM',
      setor: 'Administração',
      titulo: 'Solicitar reparo'
    },
    {
      id: 'k2',
      ts: iso(0, 2),
      tipo: 'Chamado',
      kind: 'toner',
      alvo: 'IMP-RECEPCAO',
      setor: 'Recepção',
      titulo: 'Pedir troca de toner'
    },
    {
      id: 'k3',
      ts: iso(0, 3),
      tipo: 'Chamado',
      kind: 'toner',
      alvo: 'IMP-LAB',
      setor: 'Laboratório',
      titulo: 'Pedir troca de toner'
    }
  ];

  // Sem telefone, sem nome de fornecedor real.
  db.settings.fornecedorNome = 'Fornecedor Demo';
  db.settings.fornecedorWhats = '';
  return db;
}

/**
 * Cria o centralti-data.json de demonstração se ele ainda não existir.
 * @param {string} dataDir diretório de dados (CENTRALTI_DATA)
 * @returns {boolean} true se criou agora; false se já havia dados e nada foi tocado
 */
function seedIfMissing(dataDir) {
  const arquivo = path.join(dataDir, ARQUIVO);
  if (fs.existsSync(arquivo)) return false;
  fs.mkdirSync(dataDir, { recursive: true });
  const db = gerar();
  db.meta.savedAt = new Date().toISOString();
  const tmp = `${arquivo}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, arquivo);
  return true;
}

module.exports = { gerar, seedIfMissing, OFFLINE_DEMO, ARQUIVO };
