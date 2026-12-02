// Proste ikony SVG budowane w kodzie (bez plików i bibliotek ikon).
// Ikony są dekoracyjne (aria-hidden) — opis niesie przycisk, w którym są.

const NS = 'http://www.w3.org/2000/svg';

function svg(children, size = 20) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  for (const [tag, attrs] of children) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    s.append(node);
  }
  return s;
}

const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round' };

/** Kółko „oznacz jako wykonane”; znaczek ✓ widać po najechaniu / fokusie (CSS: .check-mark). */
export function checkIcon(size = 24) {
  const s = svg([
    ['circle', { cx: '12', cy: '12', r: '8.5', ...stroke }],
    ['path', { d: 'M8.3 12.3l2.5 2.5 4.9-5.3', ...stroke, 'stroke-linecap': 'round', class: 'check-mark' }],
  ], size);
  return s;
}

/** Pinezka — „Na teraz”. Wypełniona, gdy przypomnienie jest na liście. */
export function pinIcon(filled = false, size) {
  const fill = filled ? 'currentColor' : 'none';
  return svg([
    ['path', { d: 'M9 3.5h6l-.9 5.6 3.4 3.4H6.5l3.4-3.4z', ...stroke, fill }],
    ['path', { d: 'M12 12.5v8', ...stroke, 'stroke-linecap': 'round' }],
  ], size);
}

/** Dwie nakładające się karteczki — „kopiuj”. */
export function copyIcon(size) {
  return svg([
    ['rect', { x: '8.5', y: '8.5', width: '11', height: '12', rx: '2.2', ...stroke }],
    ['path', { d: 'M15.5 8.5V6a2.2 2.2 0 0 0-2.2-2.2H6.7A2.2 2.2 0 0 0 4.5 6v9.3a2.2 2.2 0 0 0 2.2 2.2h1.8', ...stroke }],
  ], size);
}

/** Oko — „pokaż wpisane hasło”; przekreślone, gdy hasło jest widoczne (przycisk „Ukryj”). */
export function eyeIcon(crossed = false, size = 20) {
  const parts = [
    ['path', { d: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z', ...stroke }],
    ['circle', { cx: '12', cy: '12', r: '2.8', ...stroke }],
  ];
  if (crossed) parts.push(['path', { d: 'M4.5 19.5l15-15', ...stroke, 'stroke-linecap': 'round' }]);
  return svg(parts, size);
}

/** Ołówek — „edytuj”. */
export function pencilIcon(size) {
  return svg([
    ['path', { d: 'M4.5 19.5l1-4.2L15.8 5a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.7 18.5z', ...stroke }],
    ['path', { d: 'M13.8 7l3.2 3.2', ...stroke, 'stroke-linecap': 'round' }],
  ], size);
}

/** Kosz — „usuń”. */
export function trashIcon(size) {
  return svg([
    ['path', { d: 'M4.5 6.5h15', ...stroke, 'stroke-linecap': 'round' }],
    ['path', { d: 'M9.5 6.5V4.8a1.3 1.3 0 0 1 1.3-1.3h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7', ...stroke }],
    ['path', { d: 'M6.5 6.5l.9 12.2a1.8 1.8 0 0 0 1.8 1.8h5.6a1.8 1.8 0 0 0 1.8-1.8l.9-12.2', ...stroke }],
    ['path', { d: 'M10.3 10.5v6M13.7 10.5v6', ...stroke, 'stroke-linecap': 'round' }],
  ], size);
}

/** Trybik — „ustawienia”. */
export function gearIcon(size = 22) {
  return svg([
    ['circle', { cx: '12', cy: '12', r: '3', ...stroke }],
    ['path', { d: 'M12 2.8l1.6 2.3 2.7-.8.6 2.7 2.7.6-.8 2.7 2.3 1.7-2.3 1.6.8 2.7-2.7.6-.6 2.7-2.7-.8L12 21.2l-1.6-2.4-2.7.8-.6-2.7-2.7-.6.8-2.7L2.8 12l2.4-1.6-.8-2.7 2.7-.6.6-2.7 2.7.8z', ...stroke }],
  ], size);
}
