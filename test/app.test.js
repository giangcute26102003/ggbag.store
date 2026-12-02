// Integration tests: run the real app against a throwaway data directory.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-test-'));
process.env.DATA_DIR = tmp;
process.env.TRUST_PROXY = '1'; // exercise X-Forwarded-For handling like behind nginx

const { createApp } = await import('../src/app.js');
const { setAdminPassword } = await import('../src/auth.js');
const { db } = await import('../src/db.js');
const sharp = (await import('sharp')).default;

const PASSWORD = 'correct-horse-battery';
let server; let base;

before(async () => {
  await setAdminPassword(PASSWORD);
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const get = (p, opts = {}) => fetch(base + p, { redirect: 'manual', ...opts });
const post = (p, body, opts = {}) => fetch(base + p, { method: 'POST', redirect: 'manual', body, ...opts });

async function login() {
  const res = await post('/admin/login', new URLSearchParams({ password: PASSWORD }));
  assert.equal(res.status, 303);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const page = await (await get('/admin', { headers: { cookie } })).text();
  const csrf = page.match(/name="_csrf" value="([^"]+)"/)[1];
  return { cookie, csrf };
}

async function png() {
  return sharp({ create: { width: 400, height: 500, channels: 3, background: '#c8a27a' } }).png().toBuffer();
}

test('admin pages require login', async () => {
  assert.equal((await get('/admin')).status, 303);
  assert.equal((await get('/admin/settings')).status, 303);
  assert.equal((await post('/admin/settings', new URLSearchParams({ shop_name: 'x' }))).status, 401);
});

test('wrong password is rejected, session cookie is hardened', async () => {
  const bad = await post('/admin/login', new URLSearchParams({ password: 'nope' }));
  assert.equal(bad.status, 401);
  const ok = await post('/admin/login', new URLSearchParams({ password: PASSWORD }));
  const sc = ok.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Strict/i);
});

test('state-changing requests need a valid CSRF token', async () => {
  const { cookie } = await login();
  const noToken = await post('/admin/settings', new URLSearchParams({ shop_name: 'Hacked' }), { headers: { cookie } });
  assert.equal(noToken.status, 403);
  const wrong = await post('/admin/settings', new URLSearchParams({ shop_name: 'Hacked', _csrf: 'x'.repeat(43) }), { headers: { cookie } });
  assert.equal(wrong.status, 403);
  const crossOrigin = await post('/admin/settings', new URLSearchParams({ shop_name: 'Hacked' }), {
    headers: { cookie, origin: 'https://evil.example' },
  });
  assert.equal(crossOrigin.status, 403);
});

test('quick add creates a product with a re-encoded image; output is escaped', async () => {
  const { cookie, csrf } = await login();
  const fd = new FormData();
  fd.set('_csrf', csrf);
  fd.set('mode', 'quick');
  fd.set('name', '<script>alert(1)</script> Túi test');
  fd.set('price', '850k');
  fd.set('kind', 'order');
  fd.set('lead_time', '7 ngày');
  fd.append('images', new Blob([await png()], { type: 'image/png' }), 'a.png');
  const res = await post('/admin/products', fd, { headers: { cookie } });
  assert.equal(res.status, 303);

  const home = await (await get('/')).text();
  assert.ok(!home.includes('<script>alert(1)</script>'), 'raw script tag must not appear');
  assert.ok(home.includes('&lt;script&gt;alert(1)&lt;/script&gt; Túi test'));
  assert.ok(home.includes('850.000₫'));
  const img = home.match(/\/uploads\/([a-f0-9]{24})-sm\.webp/);
  assert.ok(img, 'image rendered as webp');
  const imgRes = await get(`/uploads/${img[1]}.webp`);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('content-type'), 'image/webp');
});

test('non-image upload disguised as PNG is rejected', async () => {
  const { cookie, csrf } = await login();
  const fd = new FormData();
  fd.set('_csrf', csrf); fd.set('mode', 'quick'); fd.set('name', 'Bad'); fd.set('price', '100000'); fd.set('kind', 'instock');
  fd.append('images', new Blob(['<?php system($_GET[1]); ?>'], { type: 'image/png' }), 'evil.png');
  const res = await post('/admin/products', fd, { headers: { cookie } });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /Ảnh bị lỗi/);
});

test('validation errors are reported per field', async () => {
  const { cookie, csrf } = await login();
  const fd = new FormData();
  fd.set('_csrf', csrf); fd.set('mode', 'quick'); fd.set('name', ''); fd.set('price', 'abc');
  const res = await post('/admin/products', fd, { headers: { cookie } });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /Nhập tên sản phẩm/);
  assert.match(html, /Giá không hợp lệ/);
  assert.match(html, /Chọn loại/);
});

test('social links only accept their own platform over https', async () => {
  const { cookie, csrf } = await login();
  const bad = await post('/admin/settings', new URLSearchParams({
    _csrf: csrf, shop_name: 'Shop', facebook_url: 'javascript:alert(1)', instagram_url: 'https://evil.com/x', tiktok_url: '',
  }), { headers: { cookie } });
  assert.equal(bad.status, 400);
  const good = await post('/admin/settings', new URLSearchParams({
    _csrf: csrf, shop_name: 'Shop', facebook_url: 'm.me/myshop', instagram_url: 'https://ig.me/m/myshop', tiktok_url: 'https://www.tiktok.com/@myshop',
  }), { headers: { cookie } });
  assert.equal(good.status, 303);
  const home = await (await get('/')).text();
  assert.ok(home.includes('href="https://m.me/myshop"'));
  assert.ok(home.includes('href="https://ig.me/m/myshop"'));
});

test('theme schedule: active window wins, expired falls back to default', async () => {
  const { cookie, csrf } = await login();
  const mk = (name, start, end) => {
    const fd = new FormData();
    Object.entries({ _csrf: csrf, name, preset: 'tet', title: name, accent: '#B42318', accent2: '#D4A017', effect: 'petals', enabled: 'on', start_at: start, end_at: end })
      .forEach(([k, v]) => fd.set(k, v));
    return post('/admin/themes', fd, { headers: { cookie } });
  };
  const fmt = (d) => new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 16);
  const now = new Date();
  assert.equal((await mk('Tết đang chạy', fmt(new Date(now - 864e5)), fmt(new Date(+now + 864e5)))).status, 303);
  let home = await (await get('/')).text();
  assert.match(home, /Tết đang chạy/);
  assert.match(home, /data-effect="petals"/);

  const bad = await mk('Sai lịch', fmt(new Date(+now + 864e5)), fmt(new Date(now - 864e5)));
  assert.equal(bad.status, 400);
});

test('countdown + low-contrast accent still yields readable button text', async () => {
  const { themeTokens, contrast } = await import('../src/themes.js');
  for (const accent of ['#FACC15', '#FFFFFF', '#000000', '#DC2626', '#0E7490']) {
    const t = themeTokens({ accent, accent2: '#000000' });
    assert.ok(contrast(t['--accent'], t['--on-accent']) >= 4.5, `${accent} → button text contrast`);
    assert.ok(contrast(t['--accent-ink'], '#FAFAF9') >= 4.5, `${accent} → accent text contrast`);
  }
});

test('uploads folder never serves unexpected files', async () => {
  fs.writeFileSync(path.join(tmp, 'uploads', 'x.html'), '<script>1</script>');
  assert.equal((await get('/uploads/x.html')).status, 404);
  assert.equal((await get('/uploads/..%2fshop.db')).status, 404);
});

test('logout invalidates the session server-side', async () => {
  const { cookie, csrf } = await login();
  const out = await post('/admin/logout', new URLSearchParams({ _csrf: csrf }), { headers: { cookie } });
  assert.equal(out.status, 303);
  assert.equal((await get('/admin', { headers: { cookie } })).status, 303);
});

test('login limiter groups rotating IPv6 addresses of one network', async () => {
  const codes = [];
  for (let i = 1; i <= 10; i++) {
    const res = await post('/admin/login', new URLSearchParams({ password: 'wrong' }), {
      headers: { 'x-forwarded-for': `2001:db8:0:1::${i.toString(16)}` },
    });
    codes.push(res.status);
  }
  assert.ok(codes.includes(429), `expected a 429, got ${codes.join(',')}`);
});

test('SVG disguised as PNG never reaches the SVG decoder', async () => {
  const { cookie, csrf } = await login();
  const fd = new FormData();
  fd.set('_csrf', csrf); fd.set('mode', 'quick'); fd.set('name', 'Svg'); fd.set('price', '100000'); fd.set('kind', 'instock');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/></svg>';
  fd.append('images', new Blob([svg], { type: 'image/png' }), 'x.png');
  const res = await post('/admin/products', fd, { headers: { cookie } });
  assert.equal(res.status, 400);
});

test('fake remove_image ids cannot bypass the 10-image cap', async () => {
  const { cookie, csrf } = await login();
  const img = await png();
  const fd = new FormData();
  fd.set('_csrf', csrf); fd.set('name', 'Cap test'); fd.set('price', '100000'); fd.set('kind', 'instock');
  for (let i = 0; i < 10; i++) fd.append('images', new Blob([img], { type: 'image/png' }), `${i}.png`);
  const created = await post('/admin/products', fd, { headers: { cookie } });
  assert.equal(created.status, 303);
  const id = created.headers.get('location').match(/products\/(\d+)/)[1];

  const edit = new FormData();
  edit.set('_csrf', csrf); edit.set('name', 'Cap test'); edit.set('price', '100000'); edit.set('kind', 'instock');
  for (const fake of [999991, 999991, 999992]) edit.append('remove_image', String(fake));
  edit.append('images', new Blob([img], { type: 'image/png' }), 'extra.png');
  const res = await post(`/admin/products/${id}`, edit, { headers: { cookie } });
  assert.equal(res.status, 400);
});

test('prototype keys in query strings are ignored', async () => {
  const { cookie } = await login();
  const html = await (await get('/admin?ok=constructor', { headers: { cookie } })).text();
  assert.ok(!html.includes('native code'));
  assert.equal((await get('/admin/themes/new?preset=__proto__', { headers: { cookie } })).status, 200);
});

test('favicons are served and linked from shop and admin pages', async () => {
  const ico = await get('/favicon.ico');
  assert.equal(ico.status, 200);
  assert.match(ico.headers.get('content-type'), /icon/);
  const bytes = new Uint8Array(await ico.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0, 0, 1, 0]); // ICO header
  assert.equal((await get('/apple-touch-icon.png')).headers.get('content-type'), 'image/png');
  assert.equal((await get('/static/icons/icon-192.png')).status, 200);
  for (const p of ['/', '/admin/login']) {
    const html = await (await get(p)).text();
    assert.match(html, /<link rel="icon" href="\/favicon\.ico\?v=/);
    assert.match(html, /<link rel="apple-touch-icon"/);
  }
});
