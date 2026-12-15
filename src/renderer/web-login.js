'use strict';

(function () {
  const f = document.getElementById('f');
  const u = document.getElementById('u');
  const p = document.getElementById('p');
  const err = document.getElementById('err');
  const b = document.getElementById('b');

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    b.disabled = true;
    try {
      const r = await fetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CT': '1' },
        credentials: 'same-origin',
        body: JSON.stringify({ user: u.value, password: p.value })
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) {
        location.href = '/';
        return;
      }
      err.textContent = j.error || 'Não foi possível entrar.';
      p.value = '';
      p.focus();
    } catch (_) {
      err.textContent = 'Sem conexão com o servidor.';
    } finally {
      b.disabled = false;
    }
  });
})();
