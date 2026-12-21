#!/usr/bin/env node
// Blind bug injection. `pick` chooses one bug (or none) without saying which; `reveal` shows it.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const IDS = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11', 'B12', 'B13'];
const env = existsSync('.env') ? readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => l && !/^(BUGS|BUGS_SALT)=/.test(l)) : [];
const cmd = process.argv[2];
if (cmd === 'pick') {
  const n = randomInt(IDS.length + 1);
  const id = n === IDS.length ? '' : IDS[n];
  const salt = randomBytes(8).toString('hex');
  writeFileSync('.env', [...env, `BUGS=${id}`, `BUGS_SALT=${salt}`, ''].join('\n'));
  console.log(`picked. commitment: ${createHash('sha256').update(id + salt).digest('hex')}`);
  console.log('restart the stack, then run: npm run e2e:full');
} else if (cmd === 'reveal' || cmd === 'clear') {
  const all = readFileSync('.env', 'utf8');
  const id = /^BUGS=(.*)$/m.exec(all)?.[1] ?? '';
  const salt = /^BUGS_SALT=(.*)$/m.exec(all)?.[1] ?? '';
  if (cmd === 'reveal') console.log(`bug: ${id || 'none'}  salt: ${salt}  sha256: ${createHash('sha256').update(id + salt).digest('hex')}`);
  else writeFileSync('.env', [...env, ''].join('\n'));
} else console.log('usage: node scripts/bugs.mjs pick | reveal | clear');
