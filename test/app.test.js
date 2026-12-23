import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { titleFrom, categoryFrom } from '../title.js';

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

test('title at uri mula sa filename', () => {
  assert.equal(titleFrom('ang_alamat_ng_pinya.mp4'), 'Ang Alamat ng Pinya');
  assert.equal(titleFrom('SI-PAGONG-AT-SI-MATSING part 2 (1).MOV'), 'Si Pagong at si Matsing Part 2');
  for (const n of ['VID_20261223_101500.mp4', 'IMG_0042.MOV', 'WhatsApp Video 2026-12-23 at 10.15.00.mp4', '12345.mp4']) assert.equal(titleFrom(n), '', n);
  assert.equal(categoryFrom('Ang Alamat ng Pinya'), 'Alamat');
});

test('buong daloy ng admin at manonood', async () => {
  assert.equal((await go('/admin')).headers.get('location'), '/admin/login');
  assert.equal((await go('/admin/upload', { method: 'POST', body: form({ name: 'a.mp4', size: 20 }) })).status, 401);
  assert.equal((await go('/admin/login', { method: 'POST', body: form({ password: 'mali' }) })).status, 401);
  const r = await go('/admin/login', { method: 'POST', body: form({ password: 'test-password-123' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const csrf = /name="csrf" value="(\w+)"/.exec(await (await go('/admin', { headers: { cookie } })).text())[1];
  const headers = { cookie, 'x-csrf': csrf };
  const post = (p, body) => go(p, { method: 'POST', headers, body });
  const start = async (name, size) => (await (await post('/admin/upload', form({ name, size }))).json()).id;

  assert.equal((await go('/admin/upload', { method: 'POST', headers: { cookie }, body: form({ name: 'a.mp4', size: 20 }) })).status, 403);
  assert.equal((await post('/admin/upload', form({ name: 'a.mp4', size: 9e9 }))).status, 413);

  const video = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypisom'), Buffer.alloc(1000, 7)]);
  const id = await start('ang_alamat_ng_pinya.mp4', video.length);
  await post(`/admin/upload/${id}?offset=0`, video.subarray(0, 500));
  assert.equal((await (await post(`/admin/upload/${id}?offset=0`, video.subarray(0, 500))).json()).offset, 500, 'hindi nadodoble ang inulit na piraso');
  assert.equal((await post(`/admin/upload/${id}/tapos`, form({}))).status, 409);
  await post(`/admin/upload/${id}?offset=500`, video.subarray(500));
  assert.equal((await (await post(`/admin/upload/${id}/tapos`, form({ duration: 65.4, published: '0' }))).json()).title, 'Ang Alamat ng Pinya');

  const page = '/kuwento/ang-alamat-ng-pinya', src = `/video/${id}.mp4`;
  assert.equal((await go(page)).status, 404, 'draft ay hindi public');
  assert.equal((await go(src)).status, 404, 'video ng draft ay hindi public');
  await post('/admin/kuwento/1/lathala', form({ csrf }));
  assert.match(await (await go(page)).text(), new RegExp(src));
  assert.match(await (await go('/?q=pinya&uri=Alamat')).text(), /Ang Alamat ng Pinya[\s\S]*1:05/);
  assert.deepEqual(Buffer.from(await (await go(src)).arrayBuffer()), video);
  const part = await go(src, { headers: { range: 'bytes=4-7' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 4-7/${video.length}`);
  assert.equal(await part.text(), 'ftyp');
  assert.equal(Buffer.from(await (await go(src, { headers: { range: 'bytes=-3' } })).arrayBuffer()).length, 3);
  assert.equal((await go(src, { headers: { range: 'bytes=99999-' } })).status, 416);
  assert.equal((await go(src, { method: 'HEAD' })).headers.get('content-length'), String(video.length));

  await post('/admin/kuwento/1', form({ csrf, title: '<script>x</script>', category: 'Alamat', published: '1' }));
  const html = await (await go(page)).text();
  assert.ok(html.includes('&lt;script&gt;x') && !html.includes('<script>x'));

  const bad = await start('hindi video.mp4', 20);
  await post(`/admin/upload/${bad}?offset=0`, Buffer.alloc(20, 65));
  assert.equal((await post(`/admin/upload/${bad}/tapos`, form({}))).status, 400);
  await post('/admin/kuwento/1/burahin', form({ csrf }));
  assert.equal((await go(src)).status, 404);
  assert.equal(fs.readdirSync(path.join(dir, 'uploads')).length, 0);
  await post('/admin/logout', form({ csrf }));
  assert.equal((await go('/admin', { headers })).status, 303);
});

test('hinaharang ang paulit-ulit na maling password', async () => {
  let s;
  for (let i = 0; i < 9; i++) s = (await go('/admin/login', { method: 'POST', body: form({ password: 'mali' }) })).status;
  assert.equal(s, 429);
});
