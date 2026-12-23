import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-'));
let base, proc;
test.before(async () => {
  proc = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, NODE_ENV: '', TRUST_PROXY: '', PORT: '0', DATA_DIR: dir, ADMIN_PASSWORD: 'test-password-123' } });
  base = await new Promise((ok, no) => {
    proc.stdout.on('data', d => { const m = /http:\S+/.exec(d); if (m) ok(m[0]); });
    proc.on('exit', no);
  });
});
test.after(async () => { const done = new Promise(r => proc.once('exit', r)); proc.kill(); await done; fs.rmSync(dir, { recursive: true }); });

const go = (p, o = {}) => fetch(base + p, { redirect: 'manual', ...o });
const form = o => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };

test('buong daloy ng admin at mambabasa', async () => {
  assert.equal((await go('/admin')).headers.get('location'), '/admin/login');
  assert.equal((await go('/admin/bago', { method: 'POST', body: form({ title: 'x', body: 'y' }) })).headers.get('location'), '/admin/login');
  assert.equal((await go('/admin/login', { method: 'POST', body: form({ password: 'mali' }) })).status, 401);
  const r = await go('/admin/login', { method: 'POST', body: form({ password: 'test-password-123' }) });
  const headers = { cookie: r.headers.get('set-cookie').split(';')[0] };
  const csrf = /name="csrf" value="(\w+)"/.exec(await (await go('/admin', { headers })).text())[1];
  const post = (p, o) => go(p, { method: 'POST', headers, body: form(o) });

  assert.equal((await post('/admin/bago', { title: 'x', body: 'y' })).status, 403);

  const sample = fs.readFileSync(path.join(root, 'samples/ang-pagong-at-ang-matsing.txt'));
  assert.equal((await post('/admin/maramihan', { csrf, files: new File([sample], 'a.txt') })).status, 303);
  const url = '/kuwento/ang-pagong-at-ang-matsing';
  assert.equal((await go(url)).status, 404, 'draft ay hindi public');
  assert.equal((await go(url, { headers })).status, 200);
  await post('/admin/kuwento/1/lathala', { csrf });
  assert.equal((await go(url)).status, 200);
  assert.match(await (await go('/?q=lusong')).text(), /Ang Pagong/);
  assert.doesNotMatch(await (await go('/?q=%25')).text(), /Ang Pagong/);

  const png = Buffer.from('89504e470d0a1a0a00', 'hex');
  await post('/admin/bago', { csrf, title: '<script>x</script>', body: '<img src=x>', category: 'Alamat', published: '1', cover: new File([png], 'c.png') });
  const html = await (await go('/kuwento/script-x-script')).text();
  assert.ok(html.includes('&lt;img src=x&gt;') && !html.includes('<script>x'));
  assert.equal((await go(/\/uploads\/[\w.-]+/.exec(html)[0])).headers.get('content-type'), 'image/png');
  assert.equal((await post('/admin/bago', { csrf, title: 'a', body: 'b', cover: new File(['<svg>'], 'c.png') })).status, 400);

  await post('/admin/kuwento/2/burahin', { csrf });
  assert.equal((await go('/kuwento/script-x-script')).status, 404);
  assert.equal(fs.readdirSync(path.join(dir, 'uploads')).length, 0);
  await post('/admin/logout', { csrf });
  assert.equal((await go('/admin', { headers })).status, 303);
});

test('hinaharang ang paulit-ulit na maling password', async () => {
  let s;
  for (let i = 0; i < 9; i++) s = (await go('/admin/login', { method: 'POST', body: form({ password: 'mali' }) })).status;
  assert.equal(s, 429);
});
