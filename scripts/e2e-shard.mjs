#!/usr/bin/env node
// Раскладка сквозных тестов по машинам CI по длительности файлов (аудит 06.12, Н-74; docs/decisions.md
// п. О-85). Раньше `--shard` Playwright делил тесты поровну по числу, и машины шли от 10 до 13,5 минуты:
// весь прогон ждёт самую долгую. Теперь каждый файл целиком попадает на одну машину: длинные файлы —
// первыми, каждый — на машину, где сейчас меньше всего (жадная раскладка). Все машины считают одно и то
// же по одним и тем же файлам, поэтому каждый файл идёт ровно на одной машине.
//
// Длительность файла — `e2e/durations.json` (секунды всех тестов файла на ПК и телефоне по прошлому
// прогону CI; обновляет scripts/e2e-durations.mjs). Нового файла там нет — его вес по числу тестов в нём
// и средней длительности теста остальных файлов.
//
// Запуск: node scripts/e2e-shard.mjs <машина> <всего машин> <папка>
// Пишет в папку списки для `playwright test --test-list`: main.txt (обычные файлы) и shared.txt
// (*.shared.spec.ts — они идут после остальных, e2e/playwright.config.ts).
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
 * Вес каждого файла: измеренные секунды, а у нового — число тестов × средние секунды на тест по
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

/** Жадная раскладка: длинные первыми, каждый — на самую свободную машину (при равенстве — с меньшим номером). */
export function plan(weighted, total) {
  const machines = Array.from({ length: total }, () => ({ files: [], load: 0 }));
  const order = [...weighted].sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
  for (const file of order) {
    let target = machines[0];
    for (const m of machines) if (m.load < target.load) target = m;
    target.files.push(file);
    target.load += file.weight;
  }
  for (const m of machines) m.files.sort((a, b) => a.name.localeCompare(b.name));
  return machines;
}

/** Файлы сквозных тестов папки e2e/ с числом тестов. */
export function specFiles(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.spec.ts'))
    .sort()
    .map((name) => ({ name, tests: countTests(readFileSync(join(dir, name), 'utf8')) }));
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
  const e2e = join(ROOT, 'e2e');
  let durations = {};
  try {
    durations = JSON.parse(readFileSync(join(e2e, 'durations.json'), 'utf8'));
  } catch {
    console.log('e2e/durations.json не прочитан — раскладка по числу тестов.');
  }
  const weighted = weigh(specFiles(e2e), durations);
  const machines = plan(weighted, total);
  const mine = machines[machine - 1].files;
  mkdirSync(outDir, { recursive: true });
  const list = (files) => `${files.map((f) => f.name).join('\n')}\n`;
  writeFileSync(join(outDir, 'main.txt'), list(mine.filter((f) => !SHARED.test(f.name))));
  writeFileSync(join(outDir, 'shared.txt'), list(mine.filter((f) => SHARED.test(f.name))));
  const unit = weighted.some((f) => f.measured) ? 'мин' : 'тестов';
  const show = (load) => (unit === 'мин' ? (load / 60).toFixed(1) : String(Math.round(load)));
  const shared = mine.filter((f) => SHARED.test(f.name)).length;
  console.log(
    `Машина ${machine}/${total}: ${mine.length} файлов (из них общих *.shared — ${shared}), ` +
      `оценка ${show(machines[machine - 1].load)} ${unit}; все машины: ${machines.map((m) => show(m.load)).join(' / ')} ${unit}.`,
  );
  const fresh = weighted.filter((f) => !f.measured).map((f) => f.name);
  if (fresh.length && unit === 'мин')
    console.log(`Без измерений (вес по числу тестов): ${fresh.join(', ')}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
