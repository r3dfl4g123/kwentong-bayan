import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { titleFrom, categoryFrom } from './title.js';
import * as view from './views.js';

const ROOT = import.meta.dirname;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const PROD = process.env.NODE_ENV === 'production';
const MAX_BODY = 8 * 1024 * 1024;
const PER_PAGE = 12;
const MAX_VIDEO = (Number(process.env.MAX_VIDEO_MB) || 500) * 1024 * 1024;
const RESERVE = 20 * 1024 * 1024; // laging may natitirang puwang para sa database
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
  CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL);
`);
const columns = db.prepare('PRAGMA table_info(stories)').all().map(c => c.name);
if (!columns.includes('video')) db.exec("ALTER TABLE stories ADD COLUMN video TEXT NOT NULL DEFAULT ''");
if (!columns.includes('duration')) db.exec('ALTER TABLE stories ADD COLUMN duration INTEGER NOT NULL DEFAULT 0');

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

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Masyadong malaki ang upload. Hanggang 8 MB lang.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
async function readForm(req) {
  const body = await readBody(req);
  try {
    return await new Response(body, {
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
    summary: field(form, 'summary', 1000),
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
const removeFile = name => { if (name) fs.rmSync(path.join(UPLOADS, name), { force: true }); };

const TYPES = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };
function serveFile(res, dir, name) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Hindi nahanap.');
  send(res, 200, fs.readFileSync(file), {
    'Content-Type': TYPES[name.split('.').pop()],
    'Cache-Control': dir === UPLOADS ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
}

// Kailangan ng Safari at ng seek bar ang HTTP Range.
async function serveVideo(req, res, name) {
  const file = path.join(UPLOADS, name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Hindi nahanap ang video.');
  const size = fs.statSync(file).size;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = size - 1, status = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    else start = Math.max(0, size - Number(m[2]));
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    status = 206;
  }
  res.writeHead(status, {
    'Content-Type': TYPES[name.split('.').pop()], 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=86400', ...(status === 206 && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
  });
  if (res.req.headOnly) return res.end();
  // Normal na isara ng player ang koneksyon kapag lumipat ng bahagi.
  await pipeline(fs.createReadStream(file, { start, end }), res).catch(e => {
    if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw e;
  });
}

const freeSpace = () => { const d = fs.statfsSync(UPLOADS); return Math.max(0, d.bavail * d.bsize - RESERVE); };
const partFile = id => path.join(UPLOADS, `${id}.part`);
const json = (res, status, data) => send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json' });

// Pira-pirasong upload: kapag naputol, itinutuloy mula sa huling natanggap na byte.
async function upload(req, res, url) {
  if (url.pathname === '/admin/upload') {
    const form = await readForm(req);
    const size = Number(form.get('size'));
    const name = field(form, 'name', 300);
    if (!name || !Number.isSafeInteger(size) || size < 12) throw new HttpError(400, 'Hindi mabasa ang video.');
    if (size > MAX_VIDEO) throw new HttpError(413, `Hanggang ${MAX_VIDEO / 1048576} MB lang ang bawat video.`);
    for (const old of db.prepare('SELECT id FROM uploads WHERE created < ?').all(Date.now() - 864e5)) {
      fs.rmSync(partFile(old.id), { force: true });
      db.prepare('DELETE FROM uploads WHERE id = ?').run(old.id);
    }
    if (size > freeSpace()) throw new HttpError(507, 'Kulang na ang storage. Magbura ng video o dagdagan ang Volume sa Railway.');
    const id = crypto.randomUUID();
    fs.writeFileSync(partFile(id), '');
    db.prepare('INSERT INTO uploads VALUES (?, ?, ?, ?)').run(id, name, size, Date.now());
    return json(res, 200, { id });
  }
  const m = /^\/admin\/upload\/([0-9a-f-]{36})(\/tapos)?$/.exec(url.pathname);
  const up = m && db.prepare('SELECT * FROM uploads WHERE id = ?').get(m[1]);
  if (!up || !fs.existsSync(partFile(up.id))) throw new HttpError(404, 'Hindi na maituloy ang upload. Piliin ulit ang video.');
  const part = partFile(up.id);

  if (!m[2]) {
    const body = await readBody(req);
    const have = fs.statSync(part).size;
    if (Number(url.searchParams.get('offset')) === have) {
      if (have + body.length > up.size) throw new HttpError(400, 'Hindi tugma ang laki ng video.');
      fs.appendFileSync(part, body);
    }
    return json(res, 200, { offset: fs.statSync(part).size });
  }

  const form = await readForm(req);
  if (fs.statSync(part).size !== up.size) throw new HttpError(409, 'Kulang pa ang na-upload. Subukan ulit.');
  const head = Buffer.alloc(12);
  const fd = fs.openSync(part, 'r');
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  const ext = head.toString('latin1', 4, 8) === 'ftyp' ? 'mp4' : head.toString('hex', 0, 4) === '1a45dfa3' ? 'webm' : null;
  if (!ext) {
    fs.rmSync(part, { force: true });
    db.prepare('DELETE FROM uploads WHERE id = ?').run(up.id);
    throw new HttpError(400, 'MP4, MOV, o WebM na video lang ang puwede.');
  }
  const cover = await saveCover(form) || '';
  const next = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 n FROM stories').get().n;
  const title = titleFrom(up.name) || `Kwentong Bayan ${next}`;
  const video = `${up.id}.${ext}`;
  fs.renameSync(part, path.join(UPLOADS, video));
  db.prepare(`INSERT INTO stories (title, slug, category, body, cover, video, duration, published) VALUES (?, ?, ?, '', ?, ?, ?, ?)`)
    .run(title, uniqueSlug(title), categoryFrom(title), cover, video,
      Math.min(864e3, Math.max(0, Math.round(Number(form.get('duration')) || 0))), form.get('published') === '1' ? 1 : 0);
  db.prepare('DELETE FROM uploads WHERE id = ?').run(up.id);
  return json(res, 200, { title });
}

function home(res, url) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const cat = view.CATEGORIES.includes(url.searchParams.get('uri')) ? url.searchParams.get('uri') : '';
  const page = Math.min(Math.max(1, parseInt(url.searchParams.get('pahina')) || 1), 100000);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const where = `published = 1 AND video <> '' AND (? = '' OR category = ?) AND
    (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR region LIKE ? ESCAPE '\\')`;
  const args = [cat, cat, like, like, like];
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

  const uploading = p === '/admin/upload' || p.startsWith('/admin/upload/');
  if (!session) {
    if (uploading) throw new HttpError(401, 'Nag-expire ang login. Mag-login ulit.');
    return redirect(res, '/admin/login');
  }
  const csrf = session.csrf;
  if (uploading) {
    if (req.method !== 'POST') throw new HttpError(405, 'Hindi puwede ang method na ito.');
    if (!same(String(req.headers['x-csrf'] || ''), csrf)) throw new HttpError(403, 'I-refresh ang page at subukan ulit.');
    return upload(req, res, url);
  }
  const idMatch = /^\/admin\/kuwento\/(\d+)(\/burahin|\/lathala)?$/.exec(p);
  const story = idMatch && db.prepare('SELECT * FROM stories WHERE id = ?').get(Number(idMatch[1]));
  if (idMatch && !story) throw new HttpError(404, 'Wala ang kuwentong ito.');

  if (req.method === 'GET') {
    if (p === '/admin') {
      return send(res, 200, view.dashboard({
        stories: db.prepare('SELECT * FROM stories ORDER BY id DESC').all(), csrf, notice: url.searchParams.get('ok'),
        free: freeSpace(), max: MAX_VIDEO,
      }));
    }
    if (story && !idMatch[2]) return send(res, 200, view.editor({ story, csrf }));
    throw new HttpError(404, 'Hindi nahanap ang pahina.');
  }

  const form = await readForm(req);
  if (!same(String(form.get('csrf') || ''), csrf)) throw new HttpError(403, 'Nag-expire ang form. I-refresh at subukan ulit.');

  if (p === '/admin/logout') {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(session.token);
    return redirect(res, '/', { 'Set-Cookie': cookie('', 0) });
  }
  if (story && idMatch[2] === '/burahin') {
    db.prepare('DELETE FROM stories WHERE id = ?').run(story.id);
    removeFile(story.cover);
    removeFile(story.video);
    return redirect(res, '/admin?ok=bura');
  }
  if (story && idMatch[2] === '/lathala') {
    if (!story.video) throw new HttpError(400, 'Walang video ang kuwentong ito.');
    db.prepare('UPDATE stories SET published = 1 - published WHERE id = ?').run(story.id);
    return redirect(res, '/admin?ok=status');
  }
  if (story && !idMatch[2]) {
    const s = storyFrom(form);
    const retry = error => send(res, 400, view.editor({ story: { ...story, ...s }, csrf, error }));
    if (!s.title) return retry('Kailangan ang title.');
    let cover;
    try { cover = await saveCover(form); }
    catch (e) { if (e instanceof HttpError) return retry(e.message); throw e; }
    db.prepare('UPDATE stories SET title=?, category=?, region=?, source=?, summary=?, published=?, cover=? WHERE id=?')
      .run(s.title, s.category, s.region, s.source, s.summary, story.video ? s.published : 0, cover || story.cover, story.id);
    if (cover) removeFile(story.cover);
    return redirect(res, '/admin?ok=save');
  }
  throw new HttpError(404, 'Hindi nahanap ang pahina.');
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) throw new HttpError(405, 'Hindi puwede ang method na ito.');
  if (req.method === 'HEAD') { req.method = 'GET'; req.headOnly = true; }
  if (p === '/admin' || p.startsWith('/admin/')) {
    res.setHeader('Cache-Control', 'no-store');
    return admin(req, res, url);
  }
  if (req.method !== 'GET') throw new HttpError(405, 'Hindi puwede ang method na ito.');
  if (p === '/') return home(res, url);
  if (p === '/privacy') return send(res, 200, view.privacy());
  if (p === '/ads.txt') {
    if (!view.ADSENSE) throw new HttpError(404, 'Wala rito ang hinahanap mo.');
    return send(res, 200, `google.com, ${view.ADSENSE.replace('ca-', '')}, DIRECT, f08c47fec0942fa0\n`, { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  if (p === '/style.css' || p === '/app.js' || p === '/admin.js') return serveFile(res, path.join(ROOT, 'public'), p.slice(1));
  const up = /^\/uploads\/([0-9a-f-]{36}\.(?:jpg|png|webp))$/.exec(p);
  if (up) return serveFile(res, UPLOADS, up[1]);
  const vid = /^\/video\/([0-9a-f-]{36}\.(?:mp4|webm))$/.exec(p);
  if (vid) {
    const owner = db.prepare('SELECT published FROM stories WHERE video = ?').get(vid[1]);
    if (!owner || (!owner.published && !getSession(req))) throw new HttpError(404, 'Hindi nahanap ang video.');
    return serveVideo(req, res, vid[1]);
  }
  const m = /^\/kuwento\/([a-z0-9-]+)$/.exec(p);
  const story = m && db.prepare('SELECT * FROM stories WHERE slug = ?').get(m[1]);
  const isAdmin = story && !!getSession(req);
  if (!story?.video || (!story.published && !isAdmin)) throw new HttpError(404, 'Wala rito ang hinahanap mong kuwento.');
  if (!isAdmin) db.prepare('UPDATE stories SET views = views + 1 WHERE id = ?').run(story.id);
  const more = db.prepare("SELECT * FROM stories WHERE published = 1 AND video <> '' AND id <> ? ORDER BY category = ? DESC, RANDOM() LIMIT 3")
    .all(story.id, story.category);
  send(res, 200, view.story({ story, more }));
}

http.createServer((req, res) => {
  // Kailangan ng AdSense ang mga script, frame at larawan mula sa Google; sa pampublikong page lang, hindi sa admin.
  const ads = view.ADSENSE && !req.url.startsWith('/admin');
  res.setHeader('Content-Security-Policy', ads
    ? "default-src 'self'; script-src 'self' 'unsafe-inline' https:; img-src 'self' data: https:; frame-src https:; connect-src 'self' https:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
    : "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  handle(req, res).catch(e => {
    const known = e instanceof HttpError;
    if (!known) console.error(e);
    if (res.headersSent) return res.end();
    if (req.url.startsWith('/admin/upload')) return json(res, known ? e.status : 500, { error: known ? e.message : 'May nangyaring mali.' });
    send(res, known ? e.status : 500, view.error(known ? e.message : 'May nangyaring mali. Subukan ulit.'),
      e.status === 413 ? { Connection: 'close' } : {});
  });
}).listen(Number(process.env.PORT ?? 3000), function () {
  console.log(`Kwentong Bayan: http://localhost:${this.address().port}`);
});
