import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectDurations } from './e2e-durations.mjs';
import { countTests, lists, parts, plan, specFiles, weigh, writeLists } from './e2e-shard.mjs';
import { durationsLine, summarize } from './e2e-summary.mjs';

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

test('вес: измеренные секунды; новый файл — число тестов × медиана секунд на тест', () => {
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

/** Части всех машин: «проект › файл» (у *.shared проекта нет). */
const allParts = (machines) =>
  machines.flatMap((m) => m.items.map((it) => `${it.project ?? 'shared'} › ${it.name}`)).sort();

test('раскладка: каждая часть ровно на одной машине, нагрузка ровная, порядок не важен', () => {
  const weighted = Array.from({ length: 40 }, (_, i) => ({
    name: `f${String(i).padStart(2, '0')}${i % 7 === 0 ? '.shared' : ''}.spec.ts`,
    weight: ((i * 37) % 23) + 1,
  }));
  const items = parts(weighted, 6);
  const machines = plan(items, 6);
  assert.deepEqual(allParts(machines), allParts([{ items }]));
  const loads = machines.map((m) => m.load);
  const biggest = Math.max(...items.map((it) => it.time));
  assert.ok(Math.max(...loads) - Math.min(...loads) <= biggest, loads.join(' '));
  // Все машины считают одно и то же, в каком бы порядке ни пришли файлы.
  const again = plan(parts([...weighted].reverse(), 6), 6);
  assert.deepEqual(
    again.map((m) => m.items.map((it) => `${it.project} ${it.name}`)),
    machines.map((m) => m.items.map((it) => `${it.project} ${it.name}`)),
  );
});

test('копии ПК — на машинах 1–3, телефона — на 4–6; *.shared — целиком на одной машине', () => {
  const weighted = [
    { name: 'a.spec.ts', weight: 400 },
    { name: 'b.spec.ts', weight: 40 },
    { name: 'org.shared.spec.ts', weight: 60 },
  ];
  const items = parts(weighted, 6);
  // Обычный файл — две части по половине веса, деленные на потоки; *.shared — один поток.
  assert.deepEqual(
    items.map((it) => [it.project, it.name, it.time, it.allowed.join('')]),
    [
      ['desktop', 'a.spec.ts', 100, '012'],
      ['mobile', 'a.spec.ts', 100, '345'],
      ['desktop', 'b.spec.ts', 10, '012'],
      ['mobile', 'b.spec.ts', 10, '345'],
      [null, 'org.shared.spec.ts', 60, '012345'],
    ],
  );
  const machines = plan(items, 6);
  for (const [i, m] of machines.entries())
    for (const it of m.items)
      if (it.project) assert.equal(it.project, i < 3 ? 'desktop' : 'mobile', `${i} ${it.name}`);
  assert.equal(machines.filter((m) => m.items.some((it) => !it.project)).length, 1);
  // Одна машина — все части на ней.
  assert.equal(plan(parts(weighted, 1), 1)[0].items.length, 5);
});

test('списки машины: проект › файл, *.shared отдельно, сверка — все файлы', () => {
  const out = lists({
    items: [
      { name: 'b.spec.ts', project: 'mobile' },
      { name: 'a.spec.ts', project: 'mobile' },
      { name: 'org.shared.spec.ts', project: null },
    ],
  });
  assert.equal(out.main, '[mobile] › b.spec.ts\n[mobile] › a.spec.ts\n');
  assert.equal(out.shared, 'org.shared.spec.ts\n');
  assert.equal(out.expect, 'a.spec.ts\nb.spec.ts\norg.shared.spec.ts\n');
  assert.deepEqual(lists({ items: [] }), { main: '', shared: '', expect: '' });
});

test('настоящая папка e2e: списки шести машин покрывают все файлы ровно по разу', () => {
  const files = specFiles('e2e');
  assert.ok(files.length > 50);
  const out = mkdtempSync(join(tmpdir(), 'e2e-shard-'));
  try {
    const seen = { main: [], shared: [], expect: [] };
    for (let i = 1; i <= 6; i += 1) {
      const line = writeLists(i, 6, join(out, String(i)));
      assert.match(line, new RegExp(`^Машина ${i}/6: `));
      for (const kind of ['main', 'shared', 'expect']) {
        const rows = readFileSync(join(out, String(i), `${kind}.txt`), 'utf8')
          .split('\n')
          .filter(Boolean);
        seen[kind].push(...rows);
      }
      const main = readFileSync(join(out, String(i), 'main.txt'), 'utf8');
      assert.ok(!/shared\.spec/.test(main), 'в main.txt нет *.shared');
      assert.ok(
        main
          .split('\n')
          .filter(Boolean)
          .every((l) => l.startsWith(i <= 3 ? '[desktop] › ' : '[mobile] › ')),
      );
    }
    const regular = files.filter((f) => !f.name.includes('.shared.')).map((f) => f.name);
    const shared = files.filter((f) => f.name.includes('.shared.')).map((f) => f.name);
    assert.deepEqual(
      [...seen.main].sort(),
      [...regular.map((f) => `[desktop] › ${f}`), ...regular.map((f) => `[mobile] › ${f}`)].sort(),
    );
    assert.deepEqual([...seen.shared].sort(), shared);
    assert.deepEqual(
      [...new Set(seen.expect)].sort(),
      files.map((f) => f.name),
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('длительности из журналов: строки E2E_DURATIONS всех машин, части одного файла складываются', () => {
  const log1 =
    '2026-12-06T10:00:00.1Z ### Сквозные тесты\n2026-12-06T10:00:00.2Z E2E_DURATIONS {"a.spec.ts":120.4,"b.shared.spec.ts":30}';
  const log2 =
    'E2E_DURATIONS {"a.spec.ts":10,"c.spec.ts":5,"e.spec.ts":0.3,"f.spec.ts":0}\nE2E_DURATIONS не json\nE2E_DURATIONS {"../x.ts":1,"d.spec.ts":"-3"}';
  const { durations, machines } = collectDurations([log1, log2]);
  assert.equal(machines, 3);
  // Короткий файл — не меньше 1 с (0 раскладка считает «нет измерения»), ноль остаётся нулём.
  assert.deepEqual(durations, {
    'a.spec.ts': 130,
    'b.shared.spec.ts': 30,
    'c.spec.ts': 5,
    'e.spec.ts': 1,
    'f.spec.ts': 0,
  });
  assert.deepEqual(Object.keys(durations), [
    'a.spec.ts',
    'b.shared.spec.ts',
    'c.spec.ts',
    'e.spec.ts',
    'f.spec.ts',
  ]);
  assert.equal(collectDurations(['нет строк']).machines, 0);
  // Журналы двух прогонов — среднее: 130 и 70 → 100; короткий файл и тут не меньше 1 с.
  const run2 = 'E2E_DURATIONS {"a.spec.ts":70,"e.spec.ts":0.2}';
  assert.deepEqual(collectDurations([log1, log2, run2], 2).durations, {
    'a.spec.ts': 100,
    'b.shared.spec.ts': 15,
    'c.spec.ts': 3,
    'e.spec.ts': 1,
    'f.spec.ts': 0,
  });
});

test('строка сводки E2E_DURATIONS читается обратно скриптом длительностей', () => {
  const report = {
    errors: [],
    suites: [
      {
        title: 'a.spec.ts',
        specs: [
          {
            title: 'x',
            file: 'a.spec.ts',
            line: 1,
            tests: [
              {
                projectName: 'desktop',
                status: 'expected',
                results: [{ status: 'passed', duration: 61_400 }],
              },
            ],
          },
        ],
      },
    ],
  };
  const line = durationsLine(summarize('1/6', { main: report }).durations);
  assert.equal(line, 'E2E_DURATIONS {"a.spec.ts":61.4}');
  const log = `2026-12-06T18:00:00.0000000Z ${line}`;
  assert.deepEqual(collectDurations([log]), { durations: { 'a.spec.ts': 61 }, machines: 1 });
  // Файл из коротких тестов API: в строке — десятые, в длительностях — 1 с, а не 0.
  assert.equal(durationsLine({ 'b.spec.ts': 0.34 }), 'E2E_DURATIONS {"b.spec.ts":0.3}');
  assert.deepEqual(collectDurations([durationsLine({ 'b.spec.ts': 0.34 })]).durations, {
    'b.spec.ts': 1,
  });
});
