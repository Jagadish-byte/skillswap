// SkillSwap Campus API: zero dependencies, Node 18+.
// Serves /api/* and the frontend in ./public.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- storage (JSON file; swap for Postgres when you need durability) ----------
let db = { users: [], sessions: {}, messages: [], ratings: [] };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; } catch { /* first run */ }
function persist() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DATA_FILE);
}

// ---------- helpers ----------
const hash = pw => {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
};
const checkPw = (pw, stored) => {
  const [salt, key] = stored.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(pw, salt, 64), Buffer.from(key, 'hex'));
};
const clean = (v, max = 40) => String(v ?? '').trim().slice(0, max);
const skillList = v => [...new Set((Array.isArray(v) ? v : []).map(s => clean(s)).filter(Boolean))].slice(0, 12);
const norm = s => s.toLowerCase();
const pub = u => ({ id: u.id, name: u.name, college: u.college, bio: u.bio, teach: u.teach, learn: u.learn });
const chatId = (a, b) => [a, b].sort().join('|');
const newToken = () => crypto.randomBytes(32).toString('hex');

function ratingOf(id) {
  const r = db.ratings.filter(x => x.to === id);
  return r.length ? { avg: +(r.reduce((s, x) => s + x.stars, 0) / r.length).toFixed(2), count: r.length } : null;
}
function matchOf(me, o) {
  const give = me.teach.filter(s => o.learn.some(l => norm(l) === norm(s)));
  const get = o.teach.filter(s => me.learn.some(l => norm(l) === norm(s)));
  return { give, get, score: (give.length && get.length ? 100 : 0) + give.length + get.length };
}
function authUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const uid = db.sessions[token];
  return uid ? db.users.find(u => u.id === uid) : null;
}
function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > 100_000) { reject(new Error('too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); }
    });
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const m = req.method, p = url.pathname;
  const body = ['POST', 'PUT'].includes(m) ? await readBody(req) : {};
  const me = authUser(req);
  const need = () => { if (!me) send(res, 401, { error: 'Sign in required' }); return me; };

  if (m === 'POST' && p === '/api/auth/register') {
    const email = clean(body.email, 120).toLowerCase();
    const password = String(body.password || '');
    const name = clean(body.name, 60);
    const teach = skillList(body.teach), learn = skillList(body.learn);
    if (!/^\S+@\S+\.\S+$/.test(email)) return send(res, 400, { error: 'Valid email required' });
    if (password.length < 8) return send(res, 400, { error: 'Password must be at least 8 characters' });
    if (!name || !teach.length || !learn.length) return send(res, 400, { error: 'Name and at least one teach and learn skill are required' });
    if (db.users.some(u => u.email === email)) return send(res, 409, { error: 'Email already registered' });
    const user = { id: crypto.randomUUID(), email, password: hash(password), name, college: clean(body.college, 80), bio: clean(body.bio, 280), teach, learn };
    db.users.push(user);
    const token = newToken();
    db.sessions[token] = user.id;
    persist();
    return send(res, 201, { token, user: pub(user) });
  }

  if (m === 'POST' && p === '/api/auth/login') {
    const u = db.users.find(x => x.email === clean(body.email, 120).toLowerCase());
    if (!u || !checkPw(String(body.password || ''), u.password)) return send(res, 401, { error: 'Wrong email or password' });
    const token = newToken();
    db.sessions[token] = u.id;
    persist();
    return send(res, 200, { token, user: pub(u) });
  }

  if (m === 'POST' && p === '/api/auth/logout') {
    delete db.sessions[(req.headers.authorization || '').replace(/^Bearer /, '')];
    persist();
    return send(res, 200, { ok: true });
  }

  if (m === 'GET' && p === '/api/me') {
    if (!need()) return;
    return send(res, 200, { user: pub(me), rating: ratingOf(me.id) });
  }

  if (m === 'PUT' && p === '/api/me') {
    if (!need()) return;
    Object.assign(me, {
      name: clean(body.name, 60) || me.name,
      college: clean(body.college, 80),
      bio: clean(body.bio, 280),
      teach: body.teach ? skillList(body.teach) : me.teach,
      learn: body.learn ? skillList(body.learn) : me.learn,
    });
    persist();
    return send(res, 200, { user: pub(me) });
  }

  if (m === 'GET' && p === '/api/users') {
    if (!need()) return;
    const users = db.users.filter(u => u.id !== me.id)
      .map(u => ({ ...pub(u), match: matchOf(me, u), rating: ratingOf(u.id) }))
      .sort((a, b) => b.match.score - a.match.score);
    return send(res, 200, { users });
  }

  const feedback = p.match(/^\/api\/users\/([^/]+)\/ratings$/);
  if (m === 'GET' && feedback) {
    if (!need()) return;
    const reviews = db.ratings.filter(r => r.to === feedback[1]).map(r => ({
      stars: r.stars, at: r.at, from: db.users.find(u => u.id === r.from)?.name || 'Student',
    }));
    return send(res, 200, { rating: ratingOf(feedback[1]), reviews });
  }

  if (m === 'GET' && p === '/api/messages') {
    if (!need()) return;
    const key = chatId(me.id, url.searchParams.get('with') || '');
    return send(res, 200, { messages: db.messages.filter(x => x.key === key).slice(-200) });
  }

  if (m === 'POST' && p === '/api/messages') {
    if (!need()) return;
    const to = clean(body.to, 64);
    const text = clean(body.text, 1000);
    if (!db.users.some(u => u.id === to) || to === me.id) return send(res, 400, { error: 'Unknown recipient' });
    if (!text) return send(res, 400, { error: 'Message is empty' });
    const msg = { id: crypto.randomUUID(), key: chatId(me.id, to), from: me.id, to, kind: body.kind === 'session' ? 'session' : 'text', text, at: Date.now() };
    db.messages.push(msg);
    persist();
    return send(res, 201, { message: msg });
  }

  if (m === 'POST' && p === '/api/ratings') {
    if (!need()) return;
    const to = clean(body.to, 64);
    const stars = Math.round(Number(body.stars));
    if (to === me.id || !db.users.some(u => u.id === to)) return send(res, 400, { error: 'Unknown user' });
    if (!(stars >= 1 && stars <= 5)) return send(res, 400, { error: 'Stars must be 1 to 5' });
    if (!db.messages.some(x => x.key === chatId(me.id, to))) return send(res, 403, { error: 'Chat with this student before rating them' });
    db.ratings = db.ratings.filter(r => !(r.from === me.id && r.to === to));
    db.ratings.push({ from: me.id, to, stars, at: Date.now() });
    persist();
    return send(res, 200, { rating: ratingOf(to) });
  }

  return send(res, 404, { error: 'Not found' });
}

// ---------- static frontend ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
function serveStatic(res, pathname) {
  const file = path.normalize(path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    serveStatic(res, url.pathname);
  } catch (e) {
    if (res.headersSent) return;
    const code = e.message === 'bad json' ? 400 : e.message === 'too large' ? 413 : 500;
    send(res, code, { error: code === 500 ? 'Server error' : e.message });
  }
}).listen(PORT, () => console.log(`SkillSwap Campus running on port ${PORT}`));