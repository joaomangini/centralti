'use strict';

/**
 * Servidor web do CentralTI: serve a MESMA interface do app para outros PCs, no
 * navegador, atrás de login e senha.
 *
 *   /login.html            página de login (única coisa pública, além do CSS)
 *   POST /auth/login       usuário+senha -> cookie de sessão (HttpOnly, SameSite=Strict)
 *   POST /rpc              {channel,args}: as mesmas funções do app, com permissão por perfil
 *   GET  /events           tempo real (Server-Sent Events): atualizações do monitor
 *   GET  /export/<nome>    relatórios para baixar
 *   WS   /vnc?token=       tela VNC (só perfil operador ou admin; token de uso único)
 *
 * Segurança: tudo exige sessão; POST exige cabeçalho X-CT e Origin igual ao Host
 * (barra CSRF); WebSocket confere o Origin; caminhos de arquivo só dentro de pastas
 * permitidas; limite de tentativas de login; corpo das requisições limitado.
 * ATENÇÃO: é HTTP puro. Em rede não confiável, a senha trafega sem criptografia.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { rank, RateLimiter, ipAllowed, DEFAULT_ALLOW } = require('./webauth');

const COOKIE = 'ct_sess';
const MAX_BODY = 20 * 1024 * 1024;
const MAX_LOGIN_BODY = 4 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8'
};

const WEB_CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self' ws: wss:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// frame-ancestors só vale como cabeçalho HTTP (no <meta> o navegador ignora e avisa).
const WEB_CSP_META = WEB_CSP.replace(" frame-ancestors 'none';", '');

function parseCookies(h) {
  const out = {};
  String(h || '')
    .split(';')
    .forEach((p) => {
      const i = p.indexOf('=');
      if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
    });
  return out;
}

const clientIp = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');

// Resolve `rel` dentro de `base`; null se tentar sair da pasta (.., \0, caminho absoluto).
function safeJoin(base, rel) {
  let r;
  try {
    r = decodeURIComponent(rel);
  } catch (_) {
    return null;
  }
  if (r.includes('\0')) return null;
  const root = path.resolve(base);
  const full = path.resolve(root, r);
  return full.startsWith(root + path.sep) ? full : null;
}

function createWebServer(opts) {
  const {
    users,
    sessions,
    handlers,
    bridge,
    rendererDir,
    novncDir,
    exporters = {},
    log = () => {},
    audit = () => {}
  } = opts;
  // Quem pode sequer falar com o servidor (antes do login). Pode mudar em tempo real.
  const permitidos = () => (typeof opts.allow === 'function' ? opts.allow() : DEFAULT_ALLOW);
  const avisados = new Map(); // ip recusado -> última vez que foi registrado no log (evita encher o log)
  const perUser = new RateLimiter({ maxFails: 5, windowMs: 10 * 60 * 1000, lockMs: 5 * 60 * 1000 });
  const perIp = new RateLimiter({ maxFails: 20, windowMs: 10 * 60 * 1000, lockMs: 10 * 60 * 1000 });
  // Por usuário, valendo entre IPs: quem usa vários PCs da rede para tentar senhas contra a mesma conta.
  // Limite mais alto que o por-IP para não trancar o administrador legítimo à toa.
  const perAccount = new RateLimiter({
    maxFails: 30,
    windowMs: 10 * 60 * 1000,
    lockMs: 5 * 60 * 1000
  });

  let server = null,
    wss = null,
    keepAlive = null;
  const sse = new Map(); // token -> Set<res>

  /* ----------------------------- utilidades ----------------------------- */

  function secHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  }

  function sendJson(res, code, obj, extra) {
    const body = JSON.stringify(obj);
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extra || {})
    });
    res.end(body);
  }

  function sendFile(res, file, extraHeaders) {
    fs.readFile(file, (err, buf) => {
      if (err) {
        sendJson(res, 404, { ok: false, error: 'não encontrado' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        ...(extraHeaders || {})
      });
      res.end(buf);
    });
  }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let n = 0;
      req.on('data', (c) => {
        n += c.length;
        if (n > limit) {
          reject(Object.assign(new Error('corpo grande demais'), { status: 413 }));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  async function readJson(req, limit) {
    const txt = await readBody(req, limit);
    try {
      return JSON.parse(txt || '{}');
    } catch (_) {
      throw Object.assign(new Error('JSON inválido'), { status: 400 });
    }
  }

  const getToken = (req) => parseCookies(req.headers.cookie)[COOKIE];
  const getSession = (req) => sessions.get(getToken(req));

  // O navegador manda Origin nos POST e nos WebSocket: tem de ser o mesmo endereço do servidor.
  function sameOrigin(req, exigir) {
    const o = req.headers.origin;
    if (!o) return !exigir;
    try {
      return new URL(o).host === req.headers.host;
    } catch (_) {
      return false;
    }
  }

  // POST: cabeçalho próprio (dispara preflight em outro site) + Origin conferido.
  const csrfOk = (req) =>
    req.headers['x-ct'] === '1' &&
    sameOrigin(req, false) &&
    /^application\/json/i.test(req.headers['content-type'] || '');

  function webIndex() {
    let html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
    html = html.replace(
      /<meta http-equiv="Content-Security-Policy"[\s\S]*?\/>/,
      `<meta http-equiv="Content-Security-Policy" content="${WEB_CSP_META}" />`
    );
    html = html.replace(
      '<script src="app.js"></script>',
      '<script src="web-api.js"></script>\n  <script src="app.js"></script>'
    );
    return html;
  }

  /* ------------------------------- login ------------------------------- */

  async function login(req, res) {
    if (!csrfOk(req)) return sendJson(res, 403, { ok: false, error: 'requisição recusada' });
    const body = await readJson(req, MAX_LOGIN_BODY);
    const ip = clientIp(req);
    const user = String(body.user || '')
      .trim()
      .toLowerCase()
      .slice(0, 64);
    const kUser = `${ip}|${user}`,
      kIp = `ip|${ip}`;

    const kAcc = `acc|${user}`;
    const wait = Math.max(
      perUser.blockedFor(kUser),
      perIp.blockedFor(kIp),
      user ? perAccount.blockedFor(kAcc) : 0
    );
    if (wait) {
      log('[WEB] login bloqueado', ip, user || '-');
      return sendJson(res, 429, {
        ok: false,
        error: `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60000)} min.`
      });
    }
    const u = users.verify(user, body.password);
    if (!u) {
      perUser.fail(kUser);
      perIp.fail(kIp);
      if (user) perAccount.fail(kAcc);
      log('[WEB] login FALHOU', ip, user || '-');
      await delay(400); // freia tentativas em série
      return sendJson(res, 401, { ok: false, error: 'Usuário ou senha inválidos.' });
    }
    perUser.ok(kUser);
    perAccount.ok(kAcc);
    const token = sessions.create(u.user, u.role, ip);
    log('[WEB] login ok', ip, u.user, u.role);
    sendJson(
      res,
      200,
      { ok: true, role: u.role, user: u.user },
      {
        'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${8 * 60 * 60}`
      }
    );
  }

  function logout(req, res) {
    const token = getToken(req);
    if (token) {
      sessions.destroy(token);
      (sse.get(token) || new Set()).forEach((r) => {
        try {
          r.end();
        } catch (_) {}
      });
      sse.delete(token);
    }
    sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` }
    );
  }

  /* -------------------------------- RPC -------------------------------- */

  async function rpc(req, res, sess) {
    if (!csrfOk(req)) return sendJson(res, 403, { ok: false, error: 'requisição recusada' });
    const body = await readJson(req, MAX_BODY);
    const channel = body && body.channel;
    const args = body && body.args === undefined ? [] : body.args;
    if (typeof channel !== 'string' || !Array.isArray(args))
      return sendJson(res, 400, { ok: false, error: 'requisição inválida' });
    const h = Object.prototype.hasOwnProperty.call(handlers, channel) ? handlers[channel] : null;
    if (!h || !h.perm) return sendJson(res, 404, { ok: false, error: 'indisponível pela web' });
    if (rank(sess.role) < rank(h.perm))
      return sendJson(res, 403, { ok: false, error: 'sem permissão para esta ação' });
    const ctx = { web: true, user: sess.user, role: sess.role, ip: clientIp(req) };
    try {
      audit(ctx, channel, args);
      const result = await h.fn(ctx, ...args);
      sendJson(res, 200, { ok: true, result: result === undefined ? null : result });
    } catch (e) {
      sendJson(res, 400, { ok: false, error: (e && e.message) || 'erro' });
    }
  }

  /* ------------------------------- eventos ------------------------------- */

  function events(req, res, token) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    if (!sse.has(token)) sse.set(token, new Set());
    sse.get(token).add(res);
    req.on('close', () => {
      const s = sse.get(token);
      if (s) {
        s.delete(res);
        if (!s.size) sse.delete(token);
      }
    });
  }

  function broadcast(channel, data) {
    if (!sse.size) return;
    const payload = `event: ${channel}\ndata: ${JSON.stringify(data)}\n\n`;
    sse.forEach((set) =>
      set.forEach((r) => {
        try {
          r.write(payload);
        } catch (_) {}
      })
    );
  }

  /* -------------------------------- rotas -------------------------------- */

  // Endereço fora da lista: encerra sem resposta útil (não revela que há um servidor).
  function foraDaLista(req) {
    const ip = clientIp(req);
    if (ipAllowed(ip, permitidos())) return false;
    const agora = Date.now();
    if (!avisados.get(ip) || agora - avisados.get(ip) > 10 * 60 * 1000) {
      avisados.set(ip, agora);
      log('[WEB] acesso RECUSADO (IP fora da lista)', ip);
    }
    return true;
  }

  async function route(req, res) {
    if (foraDaLista(req)) {
      res.socket && res.socket.destroy();
      return;
    }
    secHeaders(res);
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (req.method !== 'GET' && req.method !== 'POST')
      return sendJson(res, 405, { ok: false, error: 'método não permitido' });

    // --- públicos ---
    if (req.method === 'GET' && p === '/login.html')
      return sendFile(res, path.join(rendererDir, 'web-login.html'), {
        'Content-Security-Policy': WEB_CSP
      });
    if (req.method === 'GET' && p === '/login.js')
      return sendFile(res, path.join(rendererDir, 'web-login.js'));
    if (req.method === 'GET' && p === '/styles.css')
      return sendFile(res, path.join(rendererDir, 'styles.css'));
    if (req.method === 'POST' && p === '/auth/login') return login(req, res);

    // --- daqui em diante, só com sessão ---
    const token = getToken(req);
    const sess = sessions.get(token);
    if (!sess) {
      if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
        res.writeHead(302, { Location: '/login.html' });
        return res.end();
      }
      return sendJson(res, 401, { ok: false, error: 'sessão expirada' });
    }

    if (req.method === 'POST' && p === '/auth/logout') return logout(req, res);
    if (req.method === 'POST' && p === '/rpc') return rpc(req, res, sess);

    if (req.method === 'GET') {
      if (p === '/' || p === '/index.html') {
        res.writeHead(200, {
          'Content-Type': MIME['.html'],
          'Cache-Control': 'no-store',
          'Content-Security-Policy': WEB_CSP
        });
        return res.end(webIndex());
      }
      if (p === '/app.js' || p === '/web-api.js' || p === '/novnc-loader.js')
        return sendFile(res, path.join(rendererDir, p.slice(1)));
      if (p === '/events') return events(req, res, token);

      const NV = '/node_modules/@novnc/novnc/';
      if (p.startsWith(NV)) {
        const f = safeJoin(novncDir, p.slice(NV.length));
        if (!f || path.extname(f) !== '.js')
          return sendJson(res, 404, { ok: false, error: 'não encontrado' });
        return sendFile(res, f);
      }

      if (p.startsWith('/export/')) {
        const nome = p.slice('/export/'.length);
        const ex = Object.prototype.hasOwnProperty.call(exporters, nome) ? exporters[nome] : null;
        if (!ex) return sendJson(res, 404, { ok: false, error: 'relatório inexistente' });
        try {
          const r = await ex(Object.fromEntries(url.searchParams));
          audit(
            { web: true, user: sess.user, role: sess.role, ip: clientIp(req) },
            'export:' + nome,
            []
          );
          res.writeHead(200, {
            'Content-Type': r.mime,
            'Content-Disposition': `attachment; filename="${String(r.filename).replace(/[^\w.-]/g, '_')}"`,
            'Cache-Control': 'no-store'
          });
          return res.end(r.body);
        } catch (e) {
          return sendJson(res, 500, { ok: false, error: e.message });
        }
      }
    }
    return sendJson(res, 404, { ok: false, error: 'não encontrado' });
  }

  /* ----------------------------- ciclo de vida ----------------------------- */

  function start(port, host) {
    if (server) return Promise.resolve(status());
    return new Promise((resolve, reject) => {
      server = http.createServer((req, res) => {
        route(req, res).catch((e) => {
          if (!res.headersSent)
            sendJson(res, e && e.status ? e.status : 500, {
              ok: false,
              error: e && e.status ? e.message : 'erro interno'
            });
          else
            try {
              res.end();
            } catch (_) {}
        });
      });
      server.headersTimeout = 15000;
      server.requestTimeout = 60000;

      wss = new WebSocketServer({
        noServer: true,
        maxPayload: 16 * 1024 * 1024,
        perMessageDeflate: false
      });
      server.on('upgrade', (req, socket, head) => {
        if (foraDaLista(req)) {
          socket.destroy();
          return;
        }
        const recusa = (code, msg) => {
          try {
            socket.write(`HTTP/1.1 ${code} ${msg}\r\nConnection: close\r\n\r\n`);
          } catch (_) {}
          socket.destroy();
        };
        const url = new URL(req.url, 'http://x');
        if (url.pathname !== '/vnc') return recusa(404, 'Not Found');
        const sess = getSession(req);
        if (!sess) return recusa(401, 'Unauthorized');
        if (!sameOrigin(req, true)) return recusa(403, 'Forbidden'); // navegador sempre manda Origin
        if (rank(sess.role) < rank('operador')) return recusa(403, 'Forbidden');
        wss.handleUpgrade(req, socket, head, (ws) => {
          const b = bridge();
          if (b) b.attach(ws, url.searchParams.get('token'));
          else ws.close();
        });
      });

      server.once('error', (e) => {
        server = null;
        wss = null;
        reject(e);
      });
      server.listen(port, host, () => {
        server.removeAllListeners('error');
        server.on('error', (e) => log('[WEB] erro do servidor', e.message));
        keepAlive = setInterval(() => {
          // sessão que expirou, foi removida ou teve a senha trocada: derruba o fluxo de eventos também
          sse.forEach((set, tk) => {
            if (!sessions.peek(tk)) {
              set.forEach((r) => {
                try {
                  r.end();
                } catch (_) {}
              });
              sse.delete(tk);
              return;
            }
            set.forEach((r) => {
              try {
                r.write(': ka\n\n');
              } catch (_) {}
            });
          });
        }, 25000);
        resolve(status());
      });
    });
  }

  function stop() {
    if (keepAlive) {
      clearInterval(keepAlive);
      keepAlive = null;
    }
    sse.forEach((set) =>
      set.forEach((r) => {
        try {
          r.end();
        } catch (_) {}
      })
    );
    sse.clear();
    if (wss) {
      try {
        wss.clients.forEach((c) => c.terminate());
        wss.close();
      } catch (_) {}
      wss = null;
    }
    if (server) {
      try {
        server.close();
        server.closeAllConnections && server.closeAllConnections();
      } catch (_) {}
      server = null;
    }
  }

  function status() {
    if (!server) return { running: false };
    const a = server.address();
    return { running: true, port: a && a.port, host: a && a.address };
  }

  return { start, stop, status, broadcast, sse };
}

module.exports = { createWebServer, safeJoin, parseCookies };
