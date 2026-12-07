import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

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

test('папка частей скрипта: первая существующая из списка, иначе null', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'web-'));
  try {
    const candidates = [CHUNKS_DIR, ...VERCEL_CHUNKS_DIRS];
    assert.equal(findChunksDir(root, candidates), null);
    // На Vercel с Next.js 16.5 части скрипта — в .next/static/immutable/chunks, а .next/static/chunks нет (№ 129).
    mkdirSync(path.join(root, VERCEL_CHUNKS_DIRS[0]), { recursive: true });
    assert.equal(findChunksDir(root, candidates), path.join(root, VERCEL_CHUNKS_DIRS[0]));
    mkdirSync(path.join(root, CHUNKS_DIR), { recursive: true });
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
