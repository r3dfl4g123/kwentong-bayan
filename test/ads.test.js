import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
async function start(extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-ads-'));
  const proc = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, NODE_ENV: '', TRUST_PROXY: '', PORT: '0', DATA_DIR: dir, ADMIN_PASSWORD: 'test-password-123', ADSENSE_CLIENT: '', ...extra } });
  const base = await new Promise((ok, no) => { proc.stdout.on('data', d => { const m = /http:\S+/.exec(d); if (m) ok(m[0]); }); proc.on('exit', no); });
  return { base, stop: async () => { const done = new Promise(r => proc.once('exit', r)); proc.kill(); await done; fs.rmSync(dir, { recursive: true }); } };
}

test('walang ads kapag walang ADSENSE_CLIENT', async () => {
  const s = await start({});
  try {
    const home = await fetch(s.base + '/');
    assert.doesNotMatch(await home.text(), /adsbygoogle/);
    assert.match(home.headers.get('content-security-policy'), /^default-src 'self'; media-src/);
    assert.equal((await fetch(s.base + '/ads.txt')).status, 404);
    const priv = await fetch(s.base + '/privacy');
    assert.equal(priv.status, 200);
    assert.doesNotMatch(await priv.text(), /AdSense/);
  } finally { await s.stop(); }
});

test('may ads sa pampublikong page, wala sa admin', async () => {
  const s = await start({ ADSENSE_CLIENT: 'ca-pub-1234567890123456' });
  try {
    const home = await fetch(s.base + '/');
    const html = await home.text();
    assert.match(html, /adsbygoogle\.js\?client=ca-pub-1234567890123456/);
    assert.match(html, /google-adsense-account" content="ca-pub-1234567890123456"/);
    assert.match(home.headers.get('content-security-policy'), /script-src 'self' 'unsafe-inline' https:/);
    const ads = await fetch(s.base + '/ads.txt');
    assert.equal(await ads.text(), 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n');
    assert.match(await (await fetch(s.base + '/privacy')).text(), /Google AdSense/);
    const adm = await fetch(s.base + '/admin/login');
    assert.doesNotMatch(await adm.text(), /adsbygoogle/);
    assert.doesNotMatch(adm.headers.get('content-security-policy'), /https:/);
  } finally { await s.stop(); }
});

test('hindi tinatanggap ang maling ADSENSE_CLIENT', async () => {
  const s = await start({ ADSENSE_CLIENT: '"><script>alert(1)</script>' });
  try {
    assert.doesNotMatch(await (await fetch(s.base + '/')).text(), /adsbygoogle|alert/);
    assert.equal((await fetch(s.base + '/ads.txt')).status, 404);
  } finally { await s.stop(); }
});
