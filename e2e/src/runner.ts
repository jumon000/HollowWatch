/** Runs scenarios/*.yaml, then writes reports/<time>/report.json and index.html. */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { root, startEnv, type Env } from './env.js';
import { launch } from './runner-launch.js';
import { steps } from './steps.js';
import { Violation, World } from './world.js';

export interface Scenario {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  category: string;
  smoke?: boolean;
  needs?: 'video' | 'local';
  steps: Array<string | Record<string, any>>;
}
export interface Result {
  id: string;
  title: string;
  level: number;
  category: string;
  outcome: 'pass' | 'fail' | 'error' | 'skip';
  detail: string;
  ms: number;
  evidence: string[];
}

export function loadScenarios(): Scenario[] {
  const dir = join(root, 'e2e', 'scenarios');
  return readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort().flatMap((f) => parse(readFileSync(join(dir, f), 'utf8')) as Scenario[]);
}

async function runOne(env: Env, browser: Awaited<ReturnType<typeof launch>>, sc: Scenario, out: string): Promise<Result> {
  const base = { id: sc.id, title: sc.title, level: sc.level, category: sc.category, evidence: [] as string[] };
  if (sc.needs === 'video' && !env.hasVideo) return { ...base, outcome: 'skip', detail: 'no video server', ms: 0 };
  if (sc.needs === 'local' && env.remote) return { ...base, outcome: 'skip', detail: 'needs the local record files', ms: 0 };
  const started = Date.now();
  const w = new World(env, browser);
  let current = 'setup';
  try {
    await w.ghost.connect(env);
    for (const step of sc.steps) {
      const [name, args] = typeof step === 'string' ? [step, {}] : Object.entries(step)[0];
      current = `${name} ${JSON.stringify(args)}`;
      if (!steps[name]) throw new Error(`unknown step ${name}`);
      await steps[name](w, args ?? {});
    }
    return { ...base, outcome: 'pass', detail: '', ms: Date.now() - started };
  } catch (e) {
    for (const a of w.actors.values()) {
      const file = `${sc.id}-${a.name}.png`;
      if (await a.page.screenshot({ path: join(out, file) }).then(() => true, () => false)) base.evidence.push(file);
      const probe = await w.probe(a.name).catch(() => null);
      writeFileSync(join(out, `${sc.id}-${a.name}.json`), JSON.stringify({ probe, errors: a.errors }, null, 2));
      base.evidence.push(`${sc.id}-${a.name}.json`);
    }
    // A broken expectation is a finding about the product; anything else means this run cannot judge it.
    const outcome = e instanceof Violation ? 'fail' : 'error';
    return { ...base, outcome, detail: `${(e as Error).message.split('\n')[0]} (at: ${current})`, ms: Date.now() - started };
  } finally {
    await w.cleanup();
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
function html(verdict: string, env: Env, results: Result[]): string {
  const rows = results
    .map((r) => `<tr class="${r.outcome}"><td>${r.id}</td><td>L${r.level}</td><td>${esc(r.title)}</td><td>${r.outcome.toUpperCase()}</td><td>${esc(r.detail)}<br>${r.evidence.map((f) => `<a href="${f}">${f}</a>`).join(' ')}</td><td>${(r.ms / 1000).toFixed(1)}s</td></tr>`)
    .join('');
  return `<!doctype html><meta charset="utf-8"><title>Hollow Watch test report</title><style>body{font:13px system-ui;margin:24px;background:#161616;color:#ececec}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #3a3a3a;padding:6px 8px;text-align:left;vertical-align:top}a{color:#e2592a}.pass td:nth-child(4){color:#3fb37f}.fail td:nth-child(4){color:#e5484d}.error td:nth-child(4){color:#e0a526}</style><h1>${verdict}</h1><p>${esc(env.url)} · ${new Date().toISOString()}</p><table><tr><th>ID</th><th>Level</th><th>Scenario</th><th>Result</th><th>Detail</th><th>Time</th></tr>${rows}</table>`;
}

/** The Test Lab tier: what one public run covers (about ten minutes on a CI runner). */
const LAB_TIER = ['S00', 'S01', 'S02', 'S03', 'S06', 'S07', 'S08', 'S09', 'S10', 'S12', 'S13', 'S14', 'S16', 'S19', 'S20', 'S21', 'S25'];

async function main() {
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
  const lab = process.argv.includes('--lab');
  const runId = process.argv.find((a) => a.startsWith('--run-id='))?.slice(9) || new Date().toISOString().replace(/[:.]/g, '-');
  const scenarios = loadScenarios().filter((s) => (only ? only.includes(s.id) : lab ? LAB_TIER.includes(s.id) : !process.argv.includes('--smoke') || s.smoke));
  const startedAt = Date.now();
  const out = join(root, 'e2e', 'reports', runId);
  mkdirSync(out, { recursive: true });
  let env: Env | undefined;
  const results: Result[] = [];
  let verdict: 'HEALTHY' | 'FAILURES' | 'INCONCLUSIVE' = 'INCONCLUSIVE';
  try {
    env = await startEnv();
    const browser = await launch();
    for (const sc of scenarios) {
      const r = await runOne(env, browser, sc, out);
      results.push(r);
      console.log(`${r.outcome.toUpperCase().padEnd(5)} ${r.id} ${r.title} (${(r.ms / 1000).toFixed(1)}s)${r.detail ? `\n      ${r.detail}` : ''}`);
    }
    await browser.close();
    verdict = results.some((r) => r.outcome === 'fail') ? 'FAILURES' : results.some((r) => r.outcome === 'error') || !results.length ? 'INCONCLUSIVE' : 'HEALTHY';
  } catch (e) {
    console.error(`environment problem: ${(e as Error).message}`);
  } finally {
    await env?.stop();
  }
  const count = (o: string) => results.filter((r) => r.outcome === o).length;
  console.log(`\n${verdict}: ${count('pass')} passed, ${count('fail')} failed, ${count('error')} could not run, ${count('skip')} skipped`);
  writeFileSync(join(out, 'report.json'), JSON.stringify({ runId, verdict, durationS: Math.round((Date.now() - startedAt) / 1000), product: env?.url ?? null, results }, null, 2));
  if (env) writeFileSync(join(out, 'index.html'), html(verdict, env, results));
  console.log(out);
  process.exit(verdict === 'HEALTHY' ? 0 : verdict === 'FAILURES' ? 1 : 2);
}

void main();
