import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as view from './views.js';

const ROOT = import.meta.dirname;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const PROD = process.env.NODE_ENV === 'production';
const MAX_BODY = 8 * 1024 * 1024;
const PER_PAGE = 12;
const SESSION_MS = 7 * 864e5;

if (PASSWORD.length < 10) {
  console.error('Itakda ang ADMIN_PASSWORD (10 characters pataas) bago patakbuhin ang app.');
  process.exit(1);
}

const UPLOADS = path.join(DATA, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const db = new DatabaseSync(path.join(DATA, 'kwento.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS stories (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL, region TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, cover TEXT NOT NULL DEFAULT '',
    published INTEGER NOT NULL DEFAULT 0, views INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
`);

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
// Kapag pinalitan ang password, hindi na tatanggapin ang mga lumang session.
const sessionKey = token => crypto.createHmac('sha256', PASSWORD).update(token).digest('hex');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
  res.end(body);
}
const redirect = (res, to, headers = {}) => { res.writeHead(303, { Location: to, ...headers }); res.end(); };

async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Masyadong malaki ang upload. Hanggang 8 MB lang.');
    chunks.push(c);
  }
  try {
    return await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': req.headers['content-type'] || '' },
    }).formData();
  } catch { throw new HttpError(400, 'Hindi mabasa ang form.'); }
}

function getSession(req) {
  const token = /(?:^|;\s*)kb_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
  if (!token) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token = ? AND expires > ?').get(sessionKey(token), Date.now());
  return s || null;
}
const cookie = (value, age) =>
  `kb_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${PROD ? '; Secure' : ''}`;

const attempts = new Map();
function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const last = (req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    if (last) return last;
  }
  return req.socket.remoteAddress;
}
function failures(ip) {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  return attempts.get(ip)?.count || 0;
}

function uniqueSlug(title) {
  const base = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'kuwento';
  let slug = base;
  for (let n = 2; db.prepare('SELECT 1 FROM stories WHERE slug = ?').get(slug); n++) slug = `${base}-${n}`;
  return slug;
}

const field = (form, name, max) => {
  const v = form.get(name);
  return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';
};
function storyFrom(form) {
  const category = field(form, 'category', 40);
  return {
    title: field(form, 'title', 160),
    category: view.CATEGORIES.includes(category) ? category : view.CATEGORIES[0],
    region: field(form, 'region', 80), source: field(form, 'source', 300),
    summary: field(form, 'summary', 300), body: field(form, 'body', 500000),
    published: form.get('published') === '1' ? 1 : 0,
  };
}
async function saveCover(form) {
  const file = form.get('cover');
  if (!file || typeof file === 'string' || !file.size) return null;
  const buf = Buffer.from(await file.arrayBuffer());
  const ext = buf.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg'
    : buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'png'
    : buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
  if (!ext) throw new HttpError(400, 'JPG, PNG, o WebP lang ang puwedeng cover.');
  const name = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  return name;
}
const removeCover = name => { if (name) fs.rmSync(path.join(UPLOADS, name), { force: true }); };

const TYPES = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
function serveFile(res, dir, name) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Hindi nahanap.');
  send(res, 200, fs.readFileSync(file), {
    'Content-Type': TYPES[name.split('.').pop()],
    'Cache-Control': dir === UPLOADS ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
}

function home(res, url) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const cat = view.CATEGORIES.includes(url.searchParams.get('uri')) ? url.searchParams.get('uri') : '';
  const page = Math.min(Math.max(1, parseInt(url.searchParams.get('pahina')) || 1), 100000);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const where = `published = 1 AND (? = '' OR category = ?) AND
    (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR region LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')`;
  const args = [cat, cat, like, like, like, like];
  const total = db.prepare(`SELECT COUNT(*) n FROM stories WHERE ${where}`).get(...args).n;
  const stories = db.prepare(`SELECT * FROM stories WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, PER_PAGE, (page - 1) * PER_PAGE);
  send(res, 200, view.home({ stories, total, q, cat, page, pages: Math.ceil(total / PER_PAGE) }));
}

async function admin(req, res, url) {
  const p = url.pathname;
  const session = getSession(req);

  if (p === '/admin/login') {
    if (req.method === 'GET') return session ? redirect(res, '/admin') : send(res, 200, view.login());
    const ip = clientIp(req);
    if (failures(ip) >= 8) return send(res, 429, view.login('Sobrang daming subok. Bumalik pagkalipas ng 15 minuto.'));
    const form = await readForm(req);
    if (!same(String(form.get('password') || ''), PASSWORD)) {
      attempts.set(ip, { count: failures(ip) + 1, until: Date.now() + 15 * 60e3 });
      return send(res, 401, view.login('Mali ang password.'));
    }
    attempts.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)')
      .run(sessionKey(token), crypto.randomBytes(24).toString('hex'), Date.now() + SESSION_MS);
    return redirect(res, '/admin', { 'Set-Cookie': cookie(token, SESSION_MS / 1000) });
  }

  if (!session) return redirect(res, '/admin/login');
  const csrf = session.csrf;
  const idMatch = /^\/admin\/kuwento\/(\d+)(\/burahin|\/lathala)?$/.exec(p);
  const story = idMatch && db.prepare('SELECT * FROM stories WHERE id = ?').get(Number(idMatch[1]));
  if (idMatch && !story) throw new HttpError(404, 'Wala ang kuwentong ito.');

  if (req.method === 'GET') {
    if (p === '/admin') {
      return send(res, 200, view.dashboard({
        stories: db.prepare('SELECT * FROM stories ORDER BY id DESC').all(), csrf, notice: url.searchParams.get('ok'),
      }));
    }
    if (p === '/admin/bago') return send(res, 200, view.editor({ story: {}, csrf }));
    if (story && !idMatch[2]) return send(res, 200, view.editor({ story, csrf }));
    throw new HttpError(404, 'Hindi nahanap ang pahina.');
  }

  const form = await readForm(req);
  if (!same(String(form.get('csrf') || ''), csrf)) throw new HttpError(403, 'Nag-expire ang form. I-refresh at subukan ulit.');

  if (p === '/admin/logout') {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(session.token);
    return redirect(res, '/', { 'Set-Cookie': cookie('', 0) });
  }
  if (p === '/admin/maramihan') {
    const files = form.getAll('files').filter(f => typeof f !== 'string' && f.size);
    if (!files.length) throw new HttpError(400, 'Pumili muna ng .txt file.');
    const items = [];
    for (const f of files) {
      if (!/\.txt$/i.test(f.name)) throw new HttpError(400, `Hindi .txt ang ${f.name}. Walang na-upload.`);
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer()); }
      catch { throw new HttpError(400, `I-save muna bilang UTF-8 ang ${f.name}. Walang na-upload.`); }
      const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
      const title = lines.shift().trim().slice(0, 160);
      const body = lines.join('\n').trim();
      if (!title || !body) throw new HttpError(400, `Kulang ang ${f.name}: pamagat sa unang linya, kuwento sa ibaba. Walang na-upload.`);
      items.push({ title, body: body.slice(0, 500000) });
    }
    for (const s of items) {
      db.prepare('INSERT INTO stories (title, slug, category, body) VALUES (?, ?, ?, ?)')
        .run(s.title, uniqueSlug(s.title), view.CATEGORIES[0], s.body);
    }
    return redirect(res, '/admin?ok=upload');
  }
  if (story && idMatch[2] === '/burahin') {
    db.prepare('DELETE FROM stories WHERE id = ?').run(story.id);
    removeCover(story.cover);
    return redirect(res, '/admin?ok=bura');
  }
  if (story && idMatch[2] === '/lathala') {
    db.prepare('UPDATE stories SET published = 1 - published WHERE id = ?').run(story.id);
    return redirect(res, '/admin?ok=status');
  }
  if (p === '/admin/bago' || (story && !idMatch[2])) {
    const s = storyFrom(form);
    const retry = error => send(res, 400, view.editor({ story: { ...story, ...s }, csrf, error }));
    if (!s.title || !s.body) return retry('Kailangan ang pamagat at kuwento.');
    let cover;
    try { cover = await saveCover(form); }
    catch (e) { if (e instanceof HttpError) return retry(e.message); throw e; }
    const vals = [s.title, s.category, s.region, s.source, s.summary, s.body, s.published];
    if (story) {
      db.prepare(`UPDATE stories SET title=?, category=?, region=?, source=?, summary=?, body=?, published=?, cover=? WHERE id=?`)
        .run(...vals, cover || story.cover, story.id);
      if (cover) removeCover(story.cover);
    } else {
      db.prepare(`INSERT INTO stories (title, category, region, source, summary, body, published, cover, slug) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(...vals, cover || '', uniqueSlug(s.title));
    }
    return redirect(res, '/admin?ok=save');
  }
  throw new HttpError(404, 'Hindi nahanap ang pahina.');
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) throw new HttpError(405, 'Hindi puwede ang method na ito.');
  if (req.method === 'HEAD') req.method = 'GET';
  if (p === '/admin' || p.startsWith('/admin/')) {
    res.setHeader('Cache-Control', 'no-store');
    return admin(req, res, url);
  }
  if (req.method !== 'GET') throw new HttpError(405, 'Hindi puwede ang method na ito.');
  if (p === '/') return home(res, url);
  if (p === '/style.css' || p === '/app.js') return serveFile(res, path.join(ROOT, 'public'), p.slice(1));
  const up = /^\/uploads\/([0-9a-f-]{36}\.(?:jpg|png|webp))$/.exec(p);
  if (up) return serveFile(res, UPLOADS, up[1]);
  const m = /^\/kuwento\/([a-z0-9-]+)$/.exec(p);
  const story = m && db.prepare('SELECT * FROM stories WHERE slug = ?').get(m[1]);
  const isAdmin = story && !!getSession(req);
  if (!story || (!story.published && !isAdmin)) throw new HttpError(404, 'Wala rito ang hinahanap mong kuwento.');
  if (!isAdmin) db.prepare('UPDATE stories SET views = views + 1 WHERE id = ?').run(story.id);
  const more = db.prepare('SELECT * FROM stories WHERE published = 1 AND id <> ? ORDER BY category = ? DESC, RANDOM() LIMIT 3')
    .all(story.id, story.category);
  send(res, 200, view.story({ story, more }));
}

http.createServer((req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  handle(req, res).catch(e => {
    const known = e instanceof HttpError;
    if (!known) console.error(e);
    if (res.headersSent) return res.end();
    send(res, known ? e.status : 500, view.error(known ? e.message : 'May nangyaring mali. Subukan ulit.'),
      e.status === 413 ? { Connection: 'close' } : {});
  });
}).listen(Number(process.env.PORT ?? 3000), function () {
  console.log(`Kwentong Bayan: http://localhost:${this.address().port}`);
});
