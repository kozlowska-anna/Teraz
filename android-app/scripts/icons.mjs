// Ikony Androida z app/icon.svg (znak T¹): adaptacyjna (znak + tło osobno) i zwykła. Wynik: assets/*.png,
// z których `capacitor-assets generate` robi wszystkie rozmiary. Kolory jak w app/icon.svg.
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = (f) => path.resolve(here, '..', 'assets', f);
const BG = '#1e252d';
const glyph = '<path d="M11 17h28v7H28.5v24h-7V24H11z" fill="#f2f5f6"/>'
  + '<path d="M45 15.5l5.5-3H54v19h-5V18.5l-3.4 1.8z" fill="#f8644c"/>';
const svg = (inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${inner}</svg>`);

// Zwykła ikona: cały kwadrat 64×64 z app/icon.svg przeskalowany na 1024.
const full = `<g transform="scale(16)"><rect width="64" height="64" rx="16" fill="${BG}"/>${glyph}</g>`;
// Adaptacyjna: znak w bezpiecznej strefie (środkowe ~66%), tło osobno — launcher sam przycina kształt.
const fg = `<g transform="translate(172 172) scale(10.625)">${glyph}</g>`;

await sharp(svg(full)).png().toFile(out('icon-only.png'));
await sharp(svg(fg)).png().toFile(out('icon-foreground.png'));
await sharp(svg(`<rect width="1024" height="1024" fill="${BG}"/>`)).png().toFile(out('icon-background.png'));
console.log('assets/icon-*.png gotowe');
