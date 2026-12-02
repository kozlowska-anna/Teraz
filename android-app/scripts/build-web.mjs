// Buduje www/ dla Capacitora: dokładna kopia app/ (źródło prawdy). Nic nie zmienia w app/.
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const www = path.join(root, 'www');
await rm(www, { recursive: true, force: true });
await cp(path.resolve(root, '..', 'app'), www, { recursive: true });
console.log(`www/ gotowe (kopia app/): ${www}`);
