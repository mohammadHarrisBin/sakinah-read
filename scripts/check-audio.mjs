#!/usr/bin/env node
// Checks that every audio URL used by the app resolves to real audio (HTTP 200, audio/*).
//
//   npm run check:audio                      every reciter, every verse (7 x 571 URLs)
//   npm run check:audio -- --reciter=alafasy one reciter
//   npm run check:audio -- --limit=20        quick smoke test
//
// Exits with code 1 when any URL fails.

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audioUrl, buildQuran } from '../js/quran.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = { reciters: null, concurrency: 6, limit: Infinity, timeout: 20_000 };
  for (const arg of argv) {
    const m = /^--([a-z]+)=(.*)$/.exec(arg);
    if (!m) continue;
    const [, key, value] = m;
    if (key === 'reciter') args.reciters = value.split(',').map((s) => s.trim()).filter(Boolean);
    if (key === 'concurrency') args.concurrency = Math.max(1, Math.min(32, Number(value) || 6));
    if (key === 'limit') args.limit = Math.max(1, Number(value) || Infinity);
    if (key === 'timeout') args.timeout = Math.max(1000, Number(value) || 20_000);
  }
  return args;
}

async function probe(url, timeout) {
  let last = { ok: false, status: 0, type: '' };
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(timeout) });
      const type = res.headers.get('content-type') ?? '';
      last = { ok: res.status === 200 && type.startsWith('audio/'), status: res.status, type };
      if (last.ok || (res.status !== 429 && res.status < 500)) return last;
    } catch (error) {
      last = { ok: false, status: 0, type: String(error?.name ?? error) };
    }
    await new Promise((r) => setTimeout(r, 400 * attempt));
  }
  return last;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const raw = JSON.parse(await readFile(resolve(ROOT, 'data/quran.json'), 'utf8'));
  const quran = buildQuran(raw);

  let reciters = quran.reciters;
  if (args.reciters) {
    reciters = reciters.filter((r) => args.reciters.includes(r.id));
    const unknown = args.reciters.filter((id) => !reciters.some((r) => r.id === id));
    if (unknown.length) throw new Error(`Unknown reciter: ${unknown.join(', ')}`);
  }

  const jobs = [];
  for (const reciter of reciters) {
    for (const surah of quran.surahs) {
      for (const verse of surah.verses) {
        jobs.push({ reciter, surah: surah.id, verse: verse.n, url: audioUrl(reciter, surah.id, verse.n) });
      }
    }
  }
  const selected = jobs.slice(0, args.limit);
  console.log(`Checking ${selected.length} audio URLs (${reciters.length} reciter(s), concurrency ${args.concurrency}) ...`);

  const failures = [];
  let done = 0;
  let next = 0;
  const started = Date.now();

  async function worker() {
    while (next < selected.length) {
      const job = selected[next];
      next += 1;
      const result = await probe(job.url, args.timeout);
      if (!result.ok) failures.push({ ...job, ...result });
      done += 1;
      if (done % 250 === 0 || done === selected.length) {
        const secs = ((Date.now() - started) / 1000).toFixed(0);
        console.log(`  ${done}/${selected.length} checked, ${failures.length} failed (${secs}s)`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(args.concurrency, selected.length) }, worker));

  if (failures.length) {
    console.error(`\n${failures.length} URL(s) failed:`);
    for (const f of failures.slice(0, 50)) {
      console.error(`  ${f.reciter.id} ${f.surah}:${f.verse} -> ${f.status} ${f.type} ${f.url}`);
    }
    process.exit(1);
  }
  console.log(`All ${selected.length} audio URLs returned HTTP 200 with an audio content type.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
