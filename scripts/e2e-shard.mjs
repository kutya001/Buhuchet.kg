#!/usr/bin/env node
// Раскладка сквозных тестов по машинам CI по длительности файлов (аудит 06.12, Н-74; docs/decisions.md
// п. О-85). Раньше `--shard` Playwright делил тесты поровну по числу, и машины шли от 10 до 13,5 минуты:
// весь прогон ждёт самую долгую. Теперь каждый файл целиком попадает на одну машину: длинные файлы —
// первыми, каждый — на машину, где сейчас меньше всего (жадная раскладка). Все машины считают одно и то
// же по одним и тем же файлам, поэтому каждый файл идёт ровно на одной машине.
//
// Как при `--shard`, копии ПК идут на первой половине машин, копии телефона — на второй: две копии
// одного теста не идут одновременно на одной базе и с одной подделкой Telegram. Файлы *.shared (меняют
// общую запись демо-организации) — на любой машине, после остальных, оба проекта по очереди и по одному
// тесту (`--workers=1` в ci.yml): какие файлы *.shared окажутся вместе, зависит от длительностей.
//
// Длительность файла — `e2e/durations.json` (секунды всех тестов файла на ПК и телефоне по прошлому
// прогону CI; обновляет scripts/e2e-durations.mjs). Нового файла там нет — его вес по числу тестов в нём
// и медиане секунд на тест остальных файлов.
//
// Запуск: node scripts/e2e-shard.mjs <машина> <всего машин> <папка>
// Пишет в папку списки для `playwright test --test-list`: main.txt (обычные файлы своего проекта:
// «[desktop] › файл»), shared.txt (*.shared.spec.ts) и expect.txt (все файлы машины — для сверки сводкой).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHARED = /\.shared\.spec\.ts$/;

/** Сколько тестов объявлено в файле: `test('…'`, `test.skip('…'` и подобные (без `describe`). */
export function countTests(source) {
  return [...String(source).matchAll(/^\s*test(?:\.(?:only|skip|fixme|fail|slow))?\(\s*['"`]/gm)]
    .length;
}

/**
 * Вес каждого файла: измеренные секунды, а у нового — число тестов × медиана секунд на тест по
 * измеренным файлам (нет измерений — 1 на тест: тогда раскладка просто по числу тестов).
 */
export function weigh(files, durations) {
  const rates = files
    .filter((f) => durations[f.name] > 0 && f.tests > 0)
    .map((f) => durations[f.name] / f.tests)
    .sort((a, b) => a - b);
  const rate = rates.length ? rates[Math.floor(rates.length / 2)] : 1;
  return files.map((f) => ({
    ...f,
    weight: durations[f.name] > 0 ? durations[f.name] : Math.max(1, f.tests) * rate,
    measured: durations[f.name] > 0,
  }));
}

/** Потоков Playwright на машине CI (половина из 4 ядер): обычные файлы идут в два потока, *.shared — в один. */
export const WORKERS = 2;

/**
 * Что раскладывать: обычный файл — две части (копии ПК и телефона, каждая на своей половине машин),
 * файл *.shared — целиком на любую машину. `time` — оценка времени машины с учётом потоков.
 */
export function parts(weighted, total) {
  const all = Array.from({ length: total }, (_, i) => i);
  const half = Math.floor(total / 2);
  const desktop = total > 1 ? all.slice(0, half) : all;
  const mobile = total > 1 ? all.slice(half) : all;
  return weighted.flatMap((f) =>
    SHARED.test(f.name)
      ? [{ name: f.name, project: null, time: f.weight, allowed: all }]
      : [
          { name: f.name, project: 'desktop', time: f.weight / 2 / WORKERS, allowed: desktop },
          { name: f.name, project: 'mobile', time: f.weight / 2 / WORKERS, allowed: mobile },
        ],
  );
}

/** Жадная раскладка: длинные первыми, каждая часть — на самую свободную из своих машин (при равенстве — с меньшим номером). */
export function plan(items, total) {
  const machines = Array.from({ length: total }, () => ({ items: [], load: 0 }));
  const key = (it) => `${it.name}\u0000${it.project ?? ''}`;
  const order = [...items].sort((a, b) => b.time - a.time || (key(a) < key(b) ? -1 : 1));
  for (const item of order) {
    let target = item.allowed[0];
    for (const i of item.allowed) if (machines[i].load < machines[target].load) target = i;
    machines[target].items.push(item);
    machines[target].load += item.time;
  }
  for (const m of machines) m.items.sort((a, b) => (key(a) < key(b) ? -1 : 1));
  return machines;
}

/** Списки машины для `--test-list` и сверки сводкой. */
export function lists(machine) {
  const main = machine.items.filter((it) => it.project);
  const shared = machine.items.filter((it) => !it.project);
  const text = (rows) => (rows.length ? `${rows.join('\n')}\n` : '');
  return {
    main: text(main.map((it) => `[${it.project}] › ${it.name}`)),
    shared: text(shared.map((it) => it.name)),
    expect: text([...new Set(machine.items.map((it) => it.name))].sort()),
  };
}

/** Файлы сквозных тестов папки e2e/ с числом тестов. */
export function specFiles(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.spec.ts'))
    .sort()
    .map((name) => ({ name, tests: countTests(readFileSync(join(dir, name), 'utf8')) }));
}

/** Списки машины `machine` из `total` в папку `outDir`; возвращает строку для журнала. */
export function writeLists(machine, total, outDir, e2eDir = join(ROOT, 'e2e')) {
  let durations = {};
  try {
    durations = JSON.parse(readFileSync(join(e2eDir, 'durations.json'), 'utf8'));
  } catch {
    // нет файла — раскладка по числу тестов
  }
  const weighted = weigh(specFiles(e2eDir), durations);
  const machines = plan(parts(weighted, total), total);
  const mine = machines[machine - 1];
  const out = lists(mine);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'main.txt'), out.main);
  writeFileSync(join(outDir, 'shared.txt'), out.shared);
  writeFileSync(join(outDir, 'expect.txt'), out.expect);
  const measured = weighted.some((f) => f.measured);
  const show = (load) => (measured ? `${(load / 60).toFixed(1)}` : String(Math.round(load)));
  const unit = measured
    ? 'мин (оценка времени машины)'
    : 'условных единиц (длительностей нет — по числу тестов)';
  const fresh = weighted.filter((f) => !f.measured).map((f) => f.name);
  return (
    `Машина ${machine}/${total}: ${out.main.split('\n').filter(Boolean).length} частей обычных файлов, ` +
    `${out.shared.split('\n').filter(Boolean).length} файлов *.shared; ${show(mine.load)}; ` +
    `все машины: ${machines.map((m) => show(m.load)).join(' / ')} ${unit}.` +
    (measured && fresh.length ? `\nБез измерений (вес по числу тестов): ${fresh.join(', ')}.` : '')
  );
}

function main() {
  const [machineArg, totalArg, outDir] = process.argv.slice(2);
  const machine = Number(machineArg);
  const total = Number(totalArg);
  if (
    !Number.isInteger(machine) ||
    !Number.isInteger(total) ||
    machine < 1 ||
    machine > total ||
    !outDir
  ) {
    console.error('Запуск: node scripts/e2e-shard.mjs <машина> <всего машин> <папка>');
    process.exit(1);
  }
  console.log(writeLists(machine, total, outDir));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
