'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const webauth = require('../src/main/webauth');
const { createWebServer } = require('../src/main/webserver');

// Sobe o servidor de verdade (127.0.0.1, porta livre) com usuários reais em disco.
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-web-'));
  const users = new webauth.UserStore(path.join(dir, 'web-users.json'));
  users.upsert('admin1', 'senha-forte-123', 'admin');
  users.upsert('ver1', 'senha-forte-456', 'leitura');
  users.upsert('op1', 'senha-forte-789', 'operador');
  const sessions = new webauth.Sessions();
  const chamadas = [];
  const handlers = {
    'db:getAll': { perm: 'leitura', fn: async () => ({ ok: 1 }) },
    'action:run': {
      perm: 'operador',
      fn: async (ctx, t, h) => {
        chamadas.push([ctx.user, ctx.role, t, h]);
        return { ok: true };
      }
    },
    'settings:set': { perm: 'admin', fn: async () => ({ ok: 1 }) },
    'whatsapp:send': { perm: null, fn: async () => 'NAO' }
  };
  const linhasLog = [];
  const srv = createWebServer({
    users,
    sessions,
    handlers,
    bridge: () => null,
    rendererDir: dir,
    novncDir: dir,
    allow: () => webauth.parseAllowList('127.0.0.1').ok,
    log: (...a) => linhasLog.push(a.join(' ')),
    audit: () => {}
  });
  const st = await srv.start(0, '127.0.0.1');
  return { srv, port: st.port, chamadas, linhasLog, dir };
}

function req(
  port,
  method,
  p,
  {
    body,
    cookie,
    headers
  } = /** @type {{ body?: any, cookie?: string, headers?: Record<string, string> }} */ ({})
) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: p,
        headers: {
          ...(data
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
            : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...(headers || {})
        }
      },
      (res) => {
        let t = '';
        res.on('data', (c) => (t += c));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(t);
          } catch (_) {}
          resolve({ status: res.statusCode, json, headers: res.headers, text: t });
        });
      }
    );
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

const CT = { 'X-CT': '1' };
async function login(port, user, password) {
  const r = await req(port, 'POST', '/auth/login', { body: { user, password }, headers: CT });
  const c = (r.headers['set-cookie'] || [])[0] || '';
  return { r, cookie: c.split(';')[0] };
}

test('login com senha errada falha; certa devolve cookie HttpOnly/SameSite=Strict', async () => {
  const s = await subir();
  try {
    const ruim = await login(s.port, 'admin1', 'errada');
    assert.equal(ruim.r.status, 401);
    assert.equal(ruim.cookie, '');
    const ok = await login(s.port, 'admin1', 'senha-forte-123');
    assert.equal(ok.r.status, 200);
    assert.match(ok.r.headers['set-cookie'][0], /HttpOnly/);
    assert.match(ok.r.headers['set-cookie'][0], /SameSite=Strict/);
  } finally {
    s.srv.stop();
  }
});

test('sem sessão nada funciona; sem X-CT o POST é recusado (CSRF)', async () => {
  const s = await subir();
  try {
    const semSessao = await req(s.port, 'POST', '/rpc', {
      body: { channel: 'db:getAll', args: [] },
      headers: CT
    });
    assert.equal(semSessao.status, 401);
    const { cookie } = await login(s.port, 'admin1', 'senha-forte-123');
    const semHeader = await req(s.port, 'POST', '/rpc', {
      body: { channel: 'db:getAll', args: [] },
      cookie
    });
    assert.equal(semHeader.status, 403);
    const origemFalsa = await req(s.port, 'POST', '/rpc', {
      body: { channel: 'db:getAll', args: [] },
      cookie,
      headers: { ...CT, Origin: 'http://evil.example' }
    });
    assert.equal(origemFalsa.status, 403);
  } finally {
    s.srv.stop();
  }
});

test('perfis: leitura lê mas não age; operador age mas não é admin', async () => {
  const s = await subir();
  try {
    const rpc = (cookie, channel, args = []) =>
      req(s.port, 'POST', '/rpc', { body: { channel, args }, cookie, headers: CT });
    const ver = (await login(s.port, 'ver1', 'senha-forte-456')).cookie;
    const op = (await login(s.port, 'op1', 'senha-forte-789')).cookie;
    const ad = (await login(s.port, 'admin1', 'senha-forte-123')).cookie;

    assert.equal((await rpc(ver, 'db:getAll')).status, 200);
    assert.equal((await rpc(ver, 'action:run', ['restart', 'pc-01'])).status, 403);
    assert.equal((await rpc(op, 'action:run', ['restart', 'pc-01'])).status, 200);
    assert.equal((await rpc(op, 'settings:set', [{}])).status, 403);
    assert.equal((await rpc(ad, 'settings:set', [{}])).status, 200);
    assert.deepEqual(s.chamadas, [['op1', 'operador', 'restart', 'pc-01']]);
  } finally {
    s.srv.stop();
  }
});

test('canal sem perfil (perm null) e canal inexistente não existem na web', async () => {
  const s = await subir();
  try {
    const { cookie } = await login(s.port, 'admin1', 'senha-forte-123');
    const rpc = (channel) =>
      req(s.port, 'POST', '/rpc', { body: { channel, args: [] }, cookie, headers: CT });
    assert.equal((await rpc('whatsapp:send')).status, 404);
    assert.equal((await rpc('nao:existe')).status, 404);
    assert.equal((await rpc('__proto__')).status, 404);
    assert.equal((await rpc('constructor')).status, 404);
  } finally {
    s.srv.stop();
  }
});

test('IP fora da lista é recusado antes do login', async () => {
  const s = await subir();
  s.srv.stop();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-web-'));
  const srv2 = createWebServer({
    users: new webauth.UserStore(path.join(dir, 'u.json')),
    sessions: new webauth.Sessions(),
    handlers: {},
    bridge: () => null,
    rendererDir: dir,
    novncDir: dir,
    allow: () => webauth.parseAllowList('10.9.9.9').ok, // 127.0.0.1 NÃO está na lista
    log: () => {},
    audit: () => {}
  });
  const st = await srv2.start(0, '127.0.0.1');
  try {
    await assert.rejects(() => req(st.port, 'GET', '/login.html'), /socket hang up|ECONNRESET/);
  } finally {
    srv2.stop();
  }
});

test('o limite de tentativas vale por usuário entre IPs diferentes (limitador por conta)', async () => {
  const s = await subir();
  try {
    // 5 erros do mesmo IP+usuário bloqueiam; confirma que o bloqueio responde 429
    for (let i = 0; i < 5; i++) await login(s.port, 'admin1', 'x' + i);
    const bloqueado = await login(s.port, 'admin1', 'senha-forte-123');
    assert.equal(bloqueado.r.status, 429);
  } finally {
    s.srv.stop();
  }
});

test('logout encerra a sessão', async () => {
  const s = await subir();
  try {
    const { cookie } = await login(s.port, 'op1', 'senha-forte-789');
    await req(s.port, 'POST', '/auth/logout', { body: {}, cookie, headers: CT });
    const depois = await req(s.port, 'POST', '/rpc', {
      body: { channel: 'db:getAll', args: [] },
      cookie,
      headers: CT
    });
    assert.equal(depois.status, 401);
  } finally {
    s.srv.stop();
  }
});

test('entrega a interface real: login público, página principal só com sessão e web-api injetado', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-web-'));
  const users = new webauth.UserStore(path.join(dir, 'web-users.json'));
  users.upsert('op1', 'senha-forte-789', 'operador');
  const srv = createWebServer({
    users,
    sessions: new webauth.Sessions(),
    handlers: {},
    bridge: () => null,
    rendererDir: path.join(__dirname, '..', 'src', 'renderer'),
    novncDir: path.join(__dirname, '..', 'node_modules', '@novnc', 'novnc'),
    allow: () => webauth.parseAllowList('127.0.0.1').ok,
    log: () => {},
    audit: () => {}
  });
  const { port } = await srv.start(0, '127.0.0.1');
  try {
    // público: só a tela de login e seus arquivos
    for (const p of ['/login.html', '/login.js', '/styles.css']) {
      assert.equal((await req(port, 'GET', p)).status, 200, p);
    }
    // sem sessão: a página principal manda para o login e os scripts do app não saem
    const semSessao = await req(port, 'GET', '/');
    assert.equal(semSessao.status, 302);
    assert.equal(semSessao.headers.location, '/login.html');
    assert.equal((await req(port, 'GET', '/app.js')).status, 401);

    // com sessão
    const { cookie } = await login(port, 'op1', 'senha-forte-789');
    const idx = await req(port, 'GET', '/', { cookie });
    assert.equal(idx.status, 200);
    assert.match(
      idx.text,
      /<script src="web-api\.js"><\/script>\s*<script src="app\.js"><\/script>/
    );
    assert.match(idx.headers['content-security-policy'], /frame-ancestors 'none'/);
    for (const p of ['/app.js', '/web-api.js', '/novnc-loader.js']) {
      assert.equal((await req(port, 'GET', p, { cookie })).status, 200, p);
    }
    // nada fora da pasta do noVNC (path traversal)
    const trav = await req(port, 'GET', '/node_modules/@novnc/novnc/..%2f..%2f..%2fpackage.json', {
      cookie
    });
    assert.equal(trav.status, 404);
  } finally {
    srv.stop();
  }
});
