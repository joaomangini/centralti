'use strict';

const $ = (id) => document.getElementById(id);

function showState(lic) {
  const box = $('state');
  box.className = 'state';
  if (!lic) {
    box.textContent = 'Informe a chave de licença para ativar.';
    return;
  }
  switch (lic.status) {
    case 'unlicensed':
      box.textContent = 'Este computador ainda não tem uma licença ativa.';
      break;
    case 'invalid':
      box.classList.add('bad');
      box.textContent = lic.reason || 'Licença inválida.';
      break;
    case 'revoked':
      box.classList.add('bad');
      box.textContent = lic.reason || 'Licença bloqueada pelo fornecedor.';
      break;
    case 'unreachable':
      box.classList.add('bad');
      box.textContent = lic.reason || 'Não foi possível confirmar a licença on-line.';
      break;
    case 'ok':
      box.classList.add('ok');
      box.textContent = 'Licença ativa.';
      break;
    default:
      box.textContent = 'Informe a chave de licença para ativar.';
  }
}

async function init() {
  const mid = await window.api.license.machineId();
  $('mid').textContent = mid;

  // Estado inicial enviado pelo processo principal (ou consultado).
  window.api.license.onState((lic) => showState(lic));
  try {
    showState(await window.api.license.get());
  } catch (_) {}

  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(mid);
      $('copy').textContent = 'Copiado!';
      setTimeout(() => ($('copy').textContent = 'Copiar'), 1500);
    } catch (_) {}
  });

  $('activate').addEventListener('click', activate);
}

async function activate() {
  const key = $('key').value.trim();
  const msg = $('msg');
  msg.className = 'msg';
  if (!key) {
    msg.classList.add('err');
    msg.textContent = 'Cole a chave de licença.';
    return;
  }

  $('activate').disabled = true;
  msg.textContent = 'Validando…';
  try {
    const res = await window.api.license.activate(key);
    if (res && res.ok) {
      msg.classList.add('ok');
      const ate = res.payload && res.payload.exp ? ' (válida até ' + res.payload.exp + ')' : '';
      msg.textContent = 'Licença ativada' + ate + '. Reiniciando…';
      setTimeout(() => window.api.license.restart(), 1200);
    } else {
      msg.classList.add('err');
      msg.textContent = (res && res.error) || 'Não foi possível ativar.';
      $('activate').disabled = false;
    }
  } catch (e) {
    msg.classList.add('err');
    msg.textContent = 'Erro: ' + e.message;
    $('activate').disabled = false;
  }
}

window.addEventListener('DOMContentLoaded', init);
