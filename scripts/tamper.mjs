#!/usr/bin/env node
// Edits one entry in the middle of an incident record, to show that verification notices.
//   node scripts/tamper.mjs data/incidents/<id>.jsonl
import { readFileSync, writeFileSync } from 'node:fs';
const file = process.argv[2];
if (!file) throw new Error('usage: node scripts/tamper.mjs <record.jsonl>');
const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
const i = Math.floor((lines.length - 1) / 2);
const entry = JSON.parse(lines[i]);
entry.actorName = `${entry.actorName} (edited)`;
lines[i] = JSON.stringify(entry);
writeFileSync(file, lines.join('\n') + '\n');
console.log(`edited entry ${entry.seq} of ${lines.length}`);
