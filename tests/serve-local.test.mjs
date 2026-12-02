// Testy lokalnego serwera aplikacji (scripts/serve-local.mjs). Uruchamiane w Node: node tests/serve-local.test.mjs
// (to jedyny test w Node — serwer działa poza przeglądarką; reszta testów jest w tests/index.html).
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { handle, start } from '../scripts/serve-local.mjs';

const ok = (r) => assert.equal(r.status, 200, JSON.stringify({ ...r, body: undefined }));
const cases = [];
const t = (name, fn) => cases.push([name, fn]);

t('aplikacja i testy pod localhost, 127.0.0.1 i [::1]', async () => {
  for (const host of ['localhost:8173', '127.0.0.1:8173', '[::1]:8173', 'LOCALHOST:8173']) {
    ok(await handle('GET', host, '/app/'));
    ok(await handle('GET', host, '/tests/index.html'));
  }
});
t('obca nazwa (DNS rebinding, proxy) i zły port → 403', async () => {
  for (const host of ['evil.example:8173', 'komputer.tail0000.ts.net', 'localhost:9999', '', undefined]) {
    assert.equal((await handle('GET', host, '/app/')).status, 403, String(host));
  }
});
t('tylko app/ i tests/; poza nimi, ukryte i „..” → 404', async () => {
  for (const p of ['/docs/plan.md', '/README.md', '/scripts/serve-local.mjs', '/android-app/package.json',
    '/.git/config', '/app/../docs/plan.md', '/app/%2e%2e/docs/plan.md', '/app/.hidden', '/sync-probe/index.html']) {
    assert.equal((await handle('GET', 'localhost:8173', p)).status, 404, p);
  }
});
t('tylko GET/HEAD', async () => {
  assert.equal((await handle('POST', 'localhost:8173', '/app/')).status, 405);
  ok(await handle('HEAD', 'localhost:8173', '/app/'));
});
t('przekierowania: / → /app/, katalog bez ukośnika → z ukośnikiem', async () => {
  assert.deepEqual(await handle('GET', 'localhost:8173', '/'), { status: 302, location: '/app/' });
  assert.deepEqual(await handle('GET', 'localhost:8173', '/app'), { status: 302, location: '/app/' });
});
t('typy plików', async () => {
  assert.match((await handle('GET', 'localhost:8173', '/app/src/main.js')).type, /^text\/javascript/);
  assert.match((await handle('GET', 'localhost:8173', '/app/icon.svg')).type, /^image\/svg/);
});

t('dowiązanie / połączenie katalogu w app/ prowadzące poza app/ → 404', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'teraz-serwer-'));
  try {
    await mkdir(path.join(base, 'app'));
    await mkdir(path.join(base, 'poza'));
    await writeFile(path.join(base, 'poza', 'tajne.html'), 'tajne');
    await writeFile(path.join(base, 'app', 'index.html'), 'ok');
    await symlink(path.join(base, 'poza'), path.join(base, 'app', 'link'), 'junction'); // bez uprawnień administratora
    ok(await handle('GET', 'localhost:8173', '/app/', { rootDir: base }));
    assert.equal((await handle('GET', 'localhost:8173', '/app/link/tajne.html', { rootDir: base })).status, 404);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
t('nasłuch wszystko-albo-nic: zajęty port na jednym adresie → błąd i nic nie nasłuchuje', async () => {
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const busy = blocker.address().port;
  try {
    let err = null;
    try { await start(busy, { addresses: ['::1', '127.0.0.1'] }); } catch (e) { err = e; }
    assert.equal(err?.code, 'EADDRINUSE');
    assert.equal(err.address, '127.0.0.1');
    // ::1 (jeśli było dostępne) musi być już zamknięte — da się na nim nasłuchiwać ponownie.
    const probe = net.createServer();
    const res = await new Promise((r) => {
      probe.once('error', (e) => r(e.code));
      probe.listen(busy, '::1', () => r('wolny'));
    });
    assert.ok(res === 'wolny' || res === 'EADDRNOTAVAIL' || res === 'EAFNOSUPPORT', `::1: ${res}`);
    await new Promise((r) => probe.close(() => r()));
  } finally {
    await new Promise((r) => blocker.close(() => r()));
  }
});
t('nasłuch na wolnym porcie: serwer startuje', async () => {
  const servers = await start(0, { addresses: ['127.0.0.1'] });
  try {
    assert.equal(servers.length, 1);
  } finally {
    await Promise.all(servers.map((s) => new Promise((r) => s.close(() => r()))));
  }
});

let failed = 0;
for (const [name, fn] of cases) {
  try { await fn(); console.log(`✓ ${name}`); } catch (err) { failed++; console.log(`✗ ${name}\n  ${err.message}`); }
}
console.log(failed ? `BŁĘDY: ${cases.length - failed}/${cases.length}` : `OK: ${cases.length}/${cases.length}`);
process.exitCode = failed ? 1 : 0;
