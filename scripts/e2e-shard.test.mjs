import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectDurations } from './e2e-durations.mjs';
import { countTests, plan, specFiles, weigh } from './e2e-shard.mjs';

// Аудит 06.12, Н-74: файлы сквозных тестов — по машинам по длительности, каждый ровно на одной.

test('число тестов в файле — test(…), test.skip(…) и подобные, без describe', () => {
  const src = `
test.describe('Вход', () => {
  test('входит', async () => {});
  test.skip('пропущен', async () => {});
  test(\`шаблон\`, async () => {});
  test.describe.configure({ mode: 'serial' });
  test.beforeEach(async () => {});
});
test.fixme("потом", async () => {});
const step = await test.step('шаг', async () => {});`;
  assert.equal(countTests(src), 4);
});

test('вес: измеренные секунды; новый файл — число тестов × средние секунды на тест', () => {
  const files = [
    { name: 'a.spec.ts', tests: 2 },
    { name: 'b.spec.ts', tests: 4 },
    { name: 'c.spec.ts', tests: 10 },
    { name: 'new.spec.ts', tests: 3 },
  ];
  const w = weigh(files, {
    'a.spec.ts': 40,
    'b.spec.ts': 120,
    'c.spec.ts': 100,
    'gone.spec.ts': 999,
  });
  // Секунды на тест: 20, 30, 10 → средняя (медиана) 20.
  assert.deepEqual(
    w.map((f) => [f.name, f.weight, f.measured]),
    [
      ['a.spec.ts', 40, true],
      ['b.spec.ts', 120, true],
      ['c.spec.ts', 100, true],
      ['new.spec.ts', 60, false],
    ],
  );
  // Измерений нет — вес по числу тестов (файл без тестов — 1).
  assert.deepEqual(
    weigh(
      [
        { name: 'x.spec.ts', tests: 0 },
        { name: 'y.spec.ts', tests: 5 },
      ],
      {},
    ).map((f) => f.weight),
    [1, 5],
  );
});

test('раскладка: каждый файл ровно на одной машине, нагрузка ровная, порядок не важен', () => {
  const weighted = Array.from({ length: 40 }, (_, i) => ({
    name: `f${String(i).padStart(2, '0')}.spec.ts`,
    weight: ((i * 37) % 23) + 1,
  }));
  const machines = plan(weighted, 6);
  const names = machines.flatMap((m) => m.files.map((f) => f.name)).sort();
  assert.deepEqual(names, weighted.map((f) => f.name).sort());
  const loads = machines.map((m) => m.load);
  const biggest = Math.max(...weighted.map((f) => f.weight));
  assert.ok(Math.max(...loads) - Math.min(...loads) <= biggest, loads.join(' '));
  // Все машины считают одно и то же, в каком бы порядке ни пришли файлы.
  const again = plan([...weighted].reverse(), 6);
  assert.deepEqual(
    again.map((m) => m.files.map((f) => f.name)),
    machines.map((m) => m.files.map((f) => f.name)),
  );
});

test('один длинный файл занимает машину целиком, остальные делят прочие', () => {
  const machines = plan(
    [
      { name: 'long.spec.ts', weight: 600 },
      ...Array.from({ length: 10 }, (_, i) => ({ name: `s${i}.spec.ts`, weight: 60 })),
    ],
    3,
  );
  assert.deepEqual(
    machines[0].files.map((f) => f.name),
    ['long.spec.ts'],
  );
  assert.deepEqual(
    machines.map((m) => m.load),
    [600, 300, 300],
  );
});

test('настоящая папка e2e: все файлы разложены по 6 машинам ровно по одному разу', () => {
  const files = specFiles('e2e');
  assert.ok(files.length > 50);
  const durations = JSON.parse(readFileSync('e2e/durations.json', 'utf8'));
  const machines = plan(weigh(files, durations), 6);
  const names = machines.flatMap((m) => m.files.map((f) => f.name));
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(
    [...names].sort(),
    files.map((f) => f.name),
  );
  assert.ok(machines.every((m) => m.files.length > 0));
});

test('длительности из журналов: строки E2E_DURATIONS всех машин, части одного файла складываются', () => {
  const log1 =
    '2026-12-06T10:00:00.1Z ### Сквозные тесты\n2026-12-06T10:00:00.2Z E2E_DURATIONS {"a.spec.ts":120.4,"b.shared.spec.ts":30}';
  const log2 =
    'E2E_DURATIONS {"a.spec.ts":10,"c.spec.ts":5}\nE2E_DURATIONS не json\nE2E_DURATIONS {"../x.ts":1,"d.spec.ts":"-3"}';
  const { durations, machines } = collectDurations([log1, log2]);
  assert.equal(machines, 3);
  assert.deepEqual(durations, { 'a.spec.ts': 130, 'b.shared.spec.ts': 30, 'c.spec.ts': 5 });
  assert.deepEqual(Object.keys(durations), ['a.spec.ts', 'b.shared.spec.ts', 'c.spec.ts']);
  assert.equal(collectDurations(['нет строк']).machines, 0);
});
