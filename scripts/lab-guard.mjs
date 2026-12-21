#!/usr/bin/env node
// The tester must not be able to know the draw: nothing under e2e/ or in the tester workflow may touch the
// lab secret, the arming endpoint, the bug table, the sealed value or the browser flag codes.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FORBIDDEN = [/LAB_SECRET/, /api\/lab\//, /bugs\.json/, /inputs\.sealed/, /createDecipheriv/, /hkdf/i, /\bBUGS\b/, /uiFlags/, /\bbug\(['"]B\d/];
const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    if (n === 'node_modules' || n === 'reports') continue;
    const p = join(d, n);
    statSync(p).isDirectory() ? walk(p) : /\.(ts|mjs|js|yaml|yml|json)$/.test(n) && files.push(p);
  }
};
walk('e2e');
files.push('.github/workflows/lab-run.yml');
let bad = 0;
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  for (const re of FORBIDDEN) if (re.test(text)) { console.error(`lab-guard: ${f} matches ${re}`); bad++; }
}
if (bad) process.exit(1);
console.log(`lab-guard: ${files.length} files clean`);
