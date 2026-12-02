// Minimalny zestaw testowy bez zależności: test(), assert*, run().
// Wyniki trafiają na stronę oraz do window.__testResults (do odczytu automatycznego).

const tests = [];

export function test(name, fn) { tests.push({ name, fn }); }

export function assert(cond, msg = 'warunek niespełniony') {
  if (!cond) throw new Error(msg);
}

export function assertEqual(actual, expected, msg = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} oczekiwano ${e}, otrzymano ${a}`.trim());
}

export async function assertRejects(fn, pattern, msg = '') {
  try { await fn(); } catch (err) {
    if (pattern && !pattern.test(String(err?.message))) throw new Error(`${msg} zły komunikat błędu: ${err?.message}`);
    return;
  }
  throw new Error(`${msg} oczekiwano błędu`.trim());
}

export async function run(outEl) {
  const results = [];
  for (const t of tests) {
    window.__currentTest = t.name; // podgląd, który test trwa (diagnoza zawieszenia)
    const t0 = performance.now();
    try { await t.fn(); results.push({ name: t.name, ok: true, ms: Math.round(performance.now() - t0) }); }
    catch (err) { results.push({ name: t.name, ok: false, error: String(err?.message ?? err), ms: Math.round(performance.now() - t0) }); }
  }
  const passed = results.filter((r) => r.ok).length;
  const summary = { passed, failed: results.length - passed, total: results.length, results };
  window.__testResults = summary;
  document.title = summary.failed ? `FAIL ${passed}/${results.length}` : `PASS ${passed}/${results.length}`;

  if (outEl) {
    const head = document.createElement('p');
    head.className = summary.failed ? 'fail' : 'pass';
    head.textContent = `${summary.failed ? 'BŁĘDY' : 'OK'}: ${passed}/${results.length} testów zaliczonych`;
    const ul = document.createElement('ul');
    for (const r of results) {
      const li = document.createElement('li');
      li.className = r.ok ? 'pass' : 'fail';
      li.textContent = `${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : ' — ' + r.error}`;
      ul.append(li);
    }
    outEl.replaceChildren(head, ul);
  }
  return summary;
}
