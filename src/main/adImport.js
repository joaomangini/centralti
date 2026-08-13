'use strict';

/**
 * Importação de máquinas a partir do Active Directory.
 *
 * Problema que resolve: hoje cada PC do hospital é cadastrado à mão. Num
 * domínio, essa lista já existe — e já está correta e atualizada.
 *
 * Como: consulta o AD pelo PowerShell usando DirectorySearcher (ADSI/LDAP do
 * .NET). Preferido a Get-ADComputer de propósito: o cmdlet exige as RSAT
 * instaladas, que num PC comum do hospital normalmente não estão — o ADSI
 * funciona em qualquer máquina ligada ao domínio, sem instalar nada.
 *
 * Só LÊ o AD. Não escreve nada, não move objeto, não mexe em conta nenhuma.
 */

const { execFile } = require('child_process');
const logger = require('./logger');

const TIMEOUT_MS = 30000;

function runPowerShell(script, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const proc = execFile(
      'powershell',
      ['-NonInteractive', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || '').trim() || err.message));
        resolve(String(stdout || '').trim());
      }
    );
    proc.on('error', reject);
  });
}

/**
 * ADSI puro: funciona em qualquer máquina ligada ao domínio, sem RSAT.
 * `(objectCategory=computer)` + filtro de contas desativadas
 * (userAccountControl bit 2 = ACCOUNTDISABLE).
 */
function scriptAdsi(limite) {
  return [
    `$ErrorActionPreference='Stop';`,
    `$root=New-Object System.DirectoryServices.DirectoryEntry;`,
    `$s=New-Object System.DirectoryServices.DirectorySearcher($root);`,
    `$s.Filter='(&(objectCategory=computer)(!userAccountControl:1.2.840.113556.1.4.803:=2))';`,
    `$s.PageSize=200;`,
    `$s.SizeLimit=${limite};`,
    `[void]$s.PropertiesToLoad.Add('name');`,
    `[void]$s.PropertiesToLoad.Add('dnshostname');`,
    `[void]$s.PropertiesToLoad.Add('description');`,
    `[void]$s.PropertiesToLoad.Add('operatingsystem');`,
    `[void]$s.PropertiesToLoad.Add('distinguishedname');`,
    `$r=$s.FindAll()|ForEach-Object{`,
    `  $p=$_.Properties;`,
    `  [pscustomobject]@{`,
    `    nome=[string]$p['name'][0];`,
    `    host=[string]$p['dnshostname'][0];`,
    `    descricao=[string]$p['description'][0];`,
    `    so=[string]$p['operatingsystem'][0];`,
    `    dn=[string]$p['distinguishedname'][0]`,
    `  }};`,
    `if($r -eq $null){'[]'}else{,@($r)|ConvertTo-Json -Compress -Depth 3}`
  ].join('');
}

/** Deduz o setor pela OU do distinguishedName (OU=Farmacia,OU=Setores,DC=...). */
function setorDoDn(dn) {
  const m = /(?:^|,)OU=([^,]+)/i.exec(String(dn || ''));
  return m ? m[1].trim() : '';
}

/**
 * Lê as máquinas do domínio.
 * @param {{ limite?: number }} [opts]
 * @returns {Promise<{ok: boolean, computers?: object[], error?: string, via?: string}>}
 */
async function listarComputadores(opts = {}) {
  const limite = Math.max(1, Math.min(5000, Number(opts.limite) || 2000));
  try {
    const saida = await runPowerShell(scriptAdsi(limite));
    if (!saida) return { ok: true, computers: [], via: 'adsi' };

    let dados;
    try {
      dados = JSON.parse(saida);
    } catch (_) {
      return { ok: false, error: 'Resposta do Active Directory ilegível.' };
    }
    const lista = Array.isArray(dados) ? dados : [dados];

    const computers = lista
      .filter((c) => c && c.nome)
      .map((c) => ({
        nome: String(c.nome).trim(),
        host: String(c.host || c.nome).trim(),
        setor: setorDoDn(c.dn),
        obs: [c.so, c.descricao].filter(Boolean).join(' — ')
      }));

    return { ok: true, computers, via: 'adsi' };
  } catch (e) {
    const msg = String(e.message || e);
    // Mensagem útil em vez do erro cru do .NET: quase sempre é máquina fora
    // do domínio, que é uma situação legítima (hospital sem AD).
    if (/server is not operational|servidor não está operacional|domain/i.test(msg)) {
      return {
        ok: false,
        error:
          'Não foi possível falar com o Active Directory. Esta máquina está num domínio? ' +
          'A importação por AD só funciona em rede com domínio Windows.'
      };
    }
    logger.warn('[ad] falha ao consultar o AD:', msg);
    return { ok: false, error: msg };
  }
}

/**
 * Cruza o que veio do AD com o inventário atual.
 * Nunca sobrescreve: separa em "novas" e "já cadastradas" para que a decisão
 * seja de quem está a olhar — uma importação que apaga o trabalho manual de
 * alguém seria pior do que não ter importação nenhuma.
 */
function diffComInventario(computers, devices) {
  const norm = (s) =>
    String(s || '')
      .trim()
      .toLowerCase();
  const existentes = new Set();
  (devices || []).forEach((d) => {
    if (d.tipo !== 'maquina') return;
    if (d.nome) existentes.add(norm(d.nome));
    if (d.host) existentes.add(norm(d.host));
  });

  const novas = [];
  const jaExistem = [];
  (computers || []).forEach((c) => {
    if (existentes.has(norm(c.nome)) || existentes.has(norm(c.host))) jaExistem.push(c);
    else novas.push(c);
  });
  return { novas, jaExistem };
}

module.exports = { listarComputadores, diffComInventario, setorDoDn, scriptAdsi };
