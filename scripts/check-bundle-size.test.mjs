import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CHUNKS_DIR,
  VERCEL_CHUNKS_DIRS,
  findChunksDir,
  measure,
  missingDirOutcome,
  overLimits,
} from './check-bundle-size.mjs';

test('считает только .js во вложенных папках, крупные первыми', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'chunks-'));
  try {
    mkdirSync(path.join(dir, 'app'));
    writeFileSync(path.join(dir, 'a.js'), 'x'.repeat(10));
    // Случайные байты почти не сжимаются — эта часть заметно крупнее после gzip.
    writeFileSync(
      path.join(dir, 'app', 'b.js'),
      Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 7919) % 251)),
    );
    writeFileSync(path.join(dir, 'c.css'), 'body{}');
    const sizes = measure(dir);
    assert.deepEqual(
      sizes.map((s) => s.file),
      [path.join('app', 'b.js'), 'a.js'],
    );
    assert.equal(sizes[1].bytes, 10);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('порог на одну часть и на все вместе', () => {
  const limits = { chunk: 100, total: 250 };
  assert.deepEqual(overLimits([{ file: 'a.js', bytes: 1, gzip: 100 }], limits), []);
  const one = overLimits([{ file: 'big.js', bytes: 1, gzip: 101 }], limits);
  assert.equal(one.length, 1);
  assert.match(one[0], /^big\.js: /);
  const total = overLimits(
    [
      { file: 'a.js', bytes: 1, gzip: 90 },
      { file: 'b.js', bytes: 1, gzip: 90 },
      { file: 'c.js', bytes: 1, gzip: 90 },
    ],
    limits,
  );
  assert.equal(total.length, 1);
  assert.match(total[0], /^всего /);
});

test('папка частей скрипта: первая из списка, где есть .js, иначе null', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'web-'));
  try {
    const candidates = [CHUNKS_DIR, ...VERCEL_CHUNKS_DIRS];
    assert.equal(findChunksDir(root, candidates), null);
    // На Vercel с Next.js 16.5 части скрипта — в .next/static/immutable/chunks (№ 129);
    // пустую .next/static/chunks проверка пропускает.
    mkdirSync(path.join(root, CHUNKS_DIR), { recursive: true });
    mkdirSync(path.join(root, VERCEL_CHUNKS_DIRS[0]), { recursive: true });
    assert.equal(findChunksDir(root, candidates), null);
    writeFileSync(path.join(root, VERCEL_CHUNKS_DIRS[0], 'a.js'), 'x');
    assert.equal(findChunksDir(root, candidates), path.join(root, VERCEL_CHUNKS_DIRS[0]));
    writeFileSync(path.join(root, CHUNKS_DIR, 'b.js'), 'x');
    assert.equal(findChunksDir(root, candidates), path.join(root, CHUNKS_DIR));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('без папки частей: на Vercel — предупреждение, в CI и Docker и с папкой из аргумента — ошибка', () => {
  assert.equal(missingDirOutcome({ VERCEL: '1' }, undefined), 'warn');
  assert.equal(missingDirOutcome({}, undefined), 'fail');
  assert.equal(missingDirOutcome({ VERCEL: '' }, undefined), 'fail');
  assert.equal(missingDirOutcome({ VERCEL: '1' }, 'some/dir'), 'fail');
});

// Сам запуск после `next build`: копия скрипта во временной папке (корень он берёт от своего места).
// Ошибка № 129 — «CI зелёный, выкладка Vercel красная»: здесь закреплены коды выхода в обоих окружениях.
function runCopy(setup, { vercel, arg } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'bundle-'));
  try {
    mkdirSync(path.join(root, 'scripts'));
    const script = path.join(root, 'scripts', 'check-bundle-size.mjs');
    copyFileSync(fileURLToPath(new URL('./check-bundle-size.mjs', import.meta.url)), script);
    setup(root);
    const env = { ...process.env };
    delete env.VERCEL;
    if (vercel) env.VERCEL = '1';
    const r = spawnSync(process.execPath, arg ? [script, path.join(root, arg)] : [script], {
      env,
      encoding: 'utf8',
    });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const noChunks = () => {};
const vercelChunks = (root) => {
  mkdirSync(path.join(root, VERCEL_CHUNKS_DIRS[0]), { recursive: true });
  writeFileSync(path.join(root, VERCEL_CHUNKS_DIRS[0], 'a.js'), 'x'.repeat(100));
};

test('запуск: на Vercel без частей скрипта — предупреждение и код 0', () => {
  const r = runCopy(noChunks, { vercel: true });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /на Vercel частей скрипта нет/);
});

test('запуск: в CI и Docker без частей скрипта и с пустой папкой из аргумента — код 1', () => {
  assert.equal(runCopy(noChunks).code, 1);
  const arg = runCopy((root) => mkdirSync(path.join(root, 'empty')), {
    vercel: true,
    arg: 'empty',
  });
  assert.equal(arg.code, 1, arg.out);
});

test('запуск: на Vercel части в .next/static/immutable/chunks меряются, порог действует', () => {
  const ok = runCopy(vercelChunks, { vercel: true });
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /1 частей/);
  const big = runCopy(
    (root) => {
      mkdirSync(path.join(root, VERCEL_CHUNKS_DIRS[0]), { recursive: true });
      // Случайные байты не сжимаются: часть больше порога в 200 КБ и после gzip.
      writeFileSync(path.join(root, VERCEL_CHUNKS_DIRS[0], 'big.js'), randomBytes(260_000));
    },
    { vercel: true },
  );
  assert.equal(big.code, 1, big.out);
  assert.match(big.out, /больше порога/);
});
