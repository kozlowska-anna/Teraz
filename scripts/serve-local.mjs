// Teraz — lokalny serwer aplikacji do codziennego użycia na komputerze (autostart po zalogowaniu).
//
// W odróżnieniu od scripts/serve.ps1 (HttpListener/HTTP.sys nasłuchuje na wszystkich interfejsach, a przed siecią
// chroni go tylko zapora i sprawdzanie nazwy):
// - nasłuchuje WYŁĄCZNIE na pętli zwrotnej (127.0.0.1 i ::1) — nieosiągalny z Wi-Fi ani z sieci Tailscale,
//   niezależnie od reguł zapory;
// - przyjmuje tylko nazwy localhost / 127.0.0.1 / [::1] z tym portem (ochrona przed podstawieniem nazwy domeny,
//   tzw. DNS rebinding);
// - podaje tylko foldery app/ i tests/, tylko GET/HEAD, tylko znane typy plików, bez ścieżek z „..” i ukrytych.
// Ten sam adres co dotąd (http://localhost:8173) — dane w przeglądarce są przypisane do adresu, więc zostają.
//
// Uruchomienie: node scripts/serve-local.mjs [port]   (domyślnie 8173)
// Autostart na Windows: scripts/teraz-autostart.vbs (skrót w folderze Autostart).
import http from 'node:http';
import { readFile, stat, realpath, mkdir, appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] ?? 8173);
const ALLOWED_TOP = new Set(['app', 'tests']);
const HOSTS = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

/** Odpowiedź na jedno zapytanie (czysta logika, testowalna bez sieci). */
export async function handle(method, host, urlPath, { rootDir = root } = {}) {
  if (!HOSTS.has(String(host).toLowerCase())) return { status: 403 };
  if (method !== 'GET' && method !== 'HEAD') return { status: 405 };
  let rel;
  try {
    rel = decodeURIComponent(new URL(urlPath, 'http://x').pathname);
  } catch {
    return { status: 400 };
  }
  if (rel === '/') return { status: 302, location: '/app/' };
  const segments = rel.split(/[\\/]+/).filter(Boolean);
  if (!segments.length || !ALLOWED_TOP.has(segments[0]) || segments.some((s) => s === '..' || s.startsWith('.'))) {
    return { status: 404 };
  }
  let file = path.resolve(rootDir, ...segments);
  if (!file.startsWith(rootDir + path.sep)) return { status: 404 };
  try {
    if ((await stat(file)).isDirectory()) {
      if (!rel.endsWith('/')) return { status: 302, location: `${rel}/` };
      file = path.join(file, 'index.html');
    }
    const type = TYPES[path.extname(file).toLowerCase()];
    if (!type) return { status: 404 };
    // Dowiązania symboliczne i połączenia katalogów: liczy się miejsce docelowe — musi leżeć w app/ albo tests/
    // (Codex 6B, uwaga 7: dowiązanie w app/ nie może wystawić pliku spoza tych folderów).
    const real = await realpath(file);
    const top = await realpath(path.join(rootDir, segments[0]));
    if (!real.startsWith(top + path.sep)) return { status: 404 };
    return { status: 200, type, body: await readFile(real) };
  } catch {
    return { status: 404 };
  }
}

/** Adresy, których brak na tym komputerze nie jest błędem (wyłączone IPv6) — wtedy wystarczy 127.0.0.1. */
const OPTIONAL = { '::1': new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT']) };

/**
 * Uruchomienie nasłuchu na 127.0.0.1 i ::1 — WSZYSTKO ALBO NIC (Codex 6B, uwaga 7): jeśli któryś adres się nie uda
 * (np. port zajęty przez inny program tylko na jednym z nich), zamykane są oba i wynik to błąd. Inaczej przeglądarka
 * mogłaby trafić pod localhost do obcego programu na drugim adresie.
 * @returns {Promise<http.Server[]>}
 */
export async function start(listenPort = port, { addresses = ['127.0.0.1', '::1'] } = {}) {
  const servers = [];
  try {
    for (const address of addresses) {
      const srv = http.createServer(async (req, res) => {
        let out;
        try {
          out = await handle(req.method, req.headers.host, req.url);
        } catch {
          out = { status: 500 };
        }
        const headers = { ...BASE_HEADERS };
        if (out.location) headers.Location = out.location;
        if (out.type) headers['Content-Type'] = out.type;
        res.writeHead(out.status, headers);
        res.end(req.method === 'HEAD' ? undefined : out.body);
      });
      try {
        await new Promise((resolve, reject) => {
          srv.once('error', reject);
          srv.listen(listenPort, address, () => { srv.off('error', reject); resolve(); });
        });
        servers.push(srv);
      } catch (err) {
        if (OPTIONAL[address]?.has(err.code)) continue;
        err.address = address;
        throw err;
      }
    }
    if (!servers.length) throw new Error('Brak dostępnego adresu pętli zwrotnej.');
    return servers;
  } catch (err) {
    await Promise.all(servers.map((s) => new Promise((r) => s.close(() => r()))));
    throw err;
  }
}

/** Dziennik błędów uruchomienia (autostart nie ma okna konsoli): %LOCALAPPDATA%\Teraz\serwer.log. */
async function logFailure(message) {
  console.error(message);
  const dir = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Teraz') : null;
  if (!dir) return;
  try {
    await mkdir(dir, { recursive: true });
    await appendFile(path.join(dir, 'serwer.log'), `${new Date().toISOString()} ${message}\n`);
  } catch { /* brak dziennika nie zmienia wyniku */ }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await start();
    console.log(`Teraz: http://localhost:${port}/app/  (tylko ten komputer)`);
  } catch (err) {
    await logFailure(`Teraz: nie udało się uruchomić serwera na ${err.address ?? '?'}:${port} (${err.code ?? err.message}). `
      + 'Nic nie nasłuchuje — sprawdź, czy port nie jest zajęty przez inny program.');
    process.exit(1);
  }
}
