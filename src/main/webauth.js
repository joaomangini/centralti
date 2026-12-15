'use strict';

/**
 * Autenticação do acesso web: usuários (senha com scrypt), sessões em memória e
 * limite de tentativas de login. Sem dependências do Electron: testável com Node puro.
 *
 * Perfis (do menor para o maior): leitura < operador < admin.
 */

const crypto = require('crypto');
const fs = require('fs');

const ROLES = ['leitura', 'operador', 'admin'];
const rank = (role) => ROLES.indexOf(role);
const USER_RE = /^[a-z0-9._-]{3,32}$/;
const MIN_PASS = 8;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p
  });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

/* ------------------------------- usuários ------------------------------- */

class UserStore {
  constructor(file) {
    this.file = file;
    this.users = [];
    this._load();
  }

  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.users = (Array.isArray(raw.users) ? raw.users : []).filter(
        (u) => u && USER_RE.test(u.user) && ROLES.includes(u.role) && u.salt && u.hash
      );
    } catch (_) {
      this.users = [];
    }
  }

  _save() {
    const data = JSON.stringify({ users: this.users }, null, 2);
    const tmp = this.file + '.tmp';
    try {
      fs.writeFileSync(tmp, data, 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (_) {
      fs.writeFileSync(this.file, data, 'utf8');
    } // rename bloqueado (antivírus): grava direto
  }

  list() {
    return this.users.map((u) => ({ user: u.user, role: u.role, criadoEm: u.criadoEm }));
  }
  hasAdmin() {
    return this.users.some((u) => u.role === 'admin');
  }
  _adminCount() {
    return this.users.filter((u) => u.role === 'admin').length;
  }

  /** Cria ou altera. `password` vazio ao editar = mantém a senha. Lança Error com mensagem em pt-BR. */
  upsert(userRaw, password, role) {
    const user = String(userRaw || '')
      .trim()
      .toLowerCase();
    if (!USER_RE.test(user))
      throw new Error('usuário inválido: use 3 a 32 letras minúsculas, números, ponto, hífen ou _');
    if (!ROLES.includes(role)) throw new Error('perfil inválido');
    const cur = this.users.find((u) => u.user === user);
    if (!cur && !password) throw new Error('informe a senha do novo usuário');
    if (password && String(password).length < MIN_PASS)
      throw new Error(`a senha precisa ter pelo menos ${MIN_PASS} caracteres`);
    if (cur && cur.role === 'admin' && role !== 'admin' && this._adminCount() === 1) {
      throw new Error('não dá para rebaixar o único administrador');
    }
    if (cur) {
      cur.role = role;
      if (password) Object.assign(cur, hashPassword(password));
    } else {
      this.users.push({
        user,
        role,
        criadoEm: new Date().toISOString(),
        ...hashPassword(password)
      });
    }
    this._save();
    return user;
  }

  remove(userRaw) {
    const user = String(userRaw || '')
      .trim()
      .toLowerCase();
    const cur = this.users.find((u) => u.user === user);
    if (!cur) throw new Error('usuário não encontrado');
    if (cur.role === 'admin' && this._adminCount() === 1)
      throw new Error('não dá para remover o único administrador');
    this.users = this.users.filter((u) => u !== cur);
    this._save();
  }

  /** Confere usuário e senha. Gasta o mesmo tempo com usuário inexistente (não revela quais existem). */
  verify(userRaw, password) {
    const user = String(userRaw || '')
      .trim()
      .toLowerCase();
    const cur = this.users.find((u) => u.user === user);
    const h = hashPassword(String(password || ''), cur ? cur.salt : '00'.repeat(16));
    if (!cur) return null;
    const a = Buffer.from(h.hash, 'hex'),
      b = Buffer.from(cur.hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b)
      ? { user: cur.user, role: cur.role }
      : null;
  }
}

/* -------------------------------- sessões -------------------------------- */

class Sessions {
  constructor(ttlMs = 8 * 60 * 60 * 1000) {
    this.ttl = ttlMs;
    this.map = new Map(); // token -> { user, role, ip, last }
  }
  create(user, role, ip) {
    const token = crypto.randomBytes(32).toString('hex');
    this.map.set(token, { user, role, ip, last: Date.now() });
    return token;
  }
  get(token) {
    const s = token && this.map.get(token);
    if (!s) return null;
    if (Date.now() - s.last > this.ttl) {
      this.map.delete(token);
      return null;
    }
    s.last = Date.now(); // sessão inativa por TTL expira; em uso, renova
    return s;
  }
  /** Como get(), mas SEM renovar a sessão (para verificações de fundo, como o keep-alive). */
  peek(token) {
    const s = token && this.map.get(token);
    if (!s) return null;
    if (Date.now() - s.last > this.ttl) {
      this.map.delete(token);
      return null;
    }
    return s;
  }
  destroy(token) {
    this.map.delete(token);
  }
  destroyUser(user) {
    for (const [t, s] of this.map) if (s.user === user) this.map.delete(t);
  }
  /** Atualiza o perfil das sessões abertas de um usuário (mudança de perfil vale na hora). */
  setRole(user, role) {
    for (const s of this.map.values()) if (s.user === user) s.role = role;
  }
  count() {
    return this.map.size;
  }
}

/* ------------------------- limite de tentativas ------------------------- */

class RateLimiter {
  constructor({ maxFails = 5, windowMs = 10 * 60 * 1000, lockMs = 5 * 60 * 1000 } = {}) {
    this.maxFails = maxFails;
    this.windowMs = windowMs;
    this.lockMs = lockMs;
    this.map = new Map(); // chave -> { fails: [timestamps], until }
  }
  /** Milissegundos de bloqueio restantes (0 = liberado). */
  blockedFor(key) {
    const e = this.map.get(key);
    if (!e || !e.until) return 0;
    const left = e.until - Date.now();
    if (left <= 0) {
      this.map.delete(key);
      return 0;
    }
    return left;
  }
  fail(key) {
    const now = Date.now();
    const e = this.map.get(key) || { fails: [], until: 0 };
    e.fails = e.fails.filter((t) => now - t < this.windowMs);
    e.fails.push(now);
    if (e.fails.length >= this.maxFails) {
      e.until = now + this.lockMs;
      e.fails = [];
    }
    this.map.set(key, e);
  }
  ok(key) {
    this.map.delete(key);
  }
}

/* --------------------- lista de IPs permitidos (rede do hospital) --------------------- */

// Só rede interna por padrão: o servidor nunca atende endereço de internet.
// (100.64.0.0/10 = Tailscale/CGNAT: dá acesso de fora do hospital, então fica de fora.)
const DEFAULT_ALLOW = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];

function ipToInt(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
  if (!m) return null;
  const o = m.slice(1).map(Number);
  if (o.some((n) => n > 255)) return null;
  return ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
}

/** "192.168.0.50" ou "192.168.0.0/24" -> { net, mask } (null se inválido). */
function parseRule(rule) {
  const [ip, bitsRaw] = String(rule || '')
    .trim()
    .split('/');
  const base = ipToInt(ip);
  if (base === null) return null;
  const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return null;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { net: (base & mask) >>> 0, mask };
}

/** Lê uma lista digitada ("192.168.0.0/24, 10.1.1.5") e separa regras válidas e inválidas. */
function parseAllowList(text) {
  const itens = String(text || '')
    .split(/[\s,;]+/)
    .filter(Boolean);
  const ok = [],
    invalidas = [];
  itens.forEach((i) => (parseRule(i) ? ok : invalidas).push(i));
  return { ok, invalidas };
}

/** `ip` (IPv4, já sem o prefixo ::ffff:) está em alguma regra? IPv6 e lixo são recusados. */
function ipAllowed(ip, rules) {
  const v = ipToInt(ip);
  if (v === null) return false;
  return (rules || DEFAULT_ALLOW).some((r) => {
    const p = parseRule(r);
    return p && (v & p.mask) >>> 0 === p.net;
  });
}

module.exports = {
  UserStore,
  Sessions,
  RateLimiter,
  ROLES,
  rank,
  MIN_PASS,
  USER_RE,
  DEFAULT_ALLOW,
  parseAllowList,
  ipAllowed
};
