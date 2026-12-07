import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { measure, overLimits } from './check-bundle-size.mjs';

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
