#!/usr/bin/env node
/**
 * Fails if the JavaScript a first visit downloads (the entry script plus every
 * <link rel="modulepreload"> in dist/index.html) is over the budget, gzipped.
 * Run after `npm run build`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const BUDGET_KB = Number(process.env.BUNDLE_BUDGET_KB ?? 250);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const files = new Set([
  ...[...html.matchAll(/<script[^>]+src="\/?([^"]+\.js)"/g)].map((m) => m[1]),
  ...[...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\/?([^"]+\.js)"/g)].map((m) => m[1]),
]);

let total = 0;
for (const file of files) {
  const size = gzipSync(readFileSync(join(dist, file))).length;
  total += size;
  console.log(`${(size / 1024).toFixed(1).padStart(8)} KB  ${file}`);
}
const kb = total / 1024;
console.log(`${kb.toFixed(1).padStart(8)} KB  initial JS (gzip), budget ${BUDGET_KB} KB`);
if (kb > BUDGET_KB) {
  console.error(`Initial JS is over budget by ${(kb - BUDGET_KB).toFixed(1)} KB.`);
  process.exit(1);
}
