#!/usr/bin/env node
// Обновить e2e/durations.json — секунды каждого файла сквозных тестов, по которым scripts/e2e-shard.mjs
// раскладывает файлы по машинам CI (аудит 06.12, Н-74; docs/decisions.md п. О-85). Источник — строки
// «E2E_DURATIONS {…}» сводки каждой машины (scripts/e2e-summary.mjs) в журналах заданий e2e N/6 зелёного
// прогона, например:
//   for j in $(gh api repos/<владелец>/<репозиторий>/actions/runs/<прогон>/jobs --jq '.jobs[] | select(.name | startswith("e2e ")) | .id'); do
//     gh api repos/<владелец>/<репозиторий>/actions/jobs/$j/logs > e2e-$j.log; done
//   node scripts/e2e-durations.mjs --runs=2 e2e-*.log   # журналы двух прогонов
// Секунды одного файла от прогона к прогону гуляют на треть (соседние тесты на той же машине), поэтому
// берутся журналы этого и прошлого зелёного прогона: `--runs=2` (вообще `--runs=<сколько прогонов>`) делит сумму
// на их число.
// Обновлять, когда по факту самая долгая машина дольше самой быстрой больше чем на 2 минуты (строка
// «Сквозные тесты машины N/6: X мин из 30» — время самих тестов, без подготовки машины) или в шаге
// «Файлы этой машины» есть строка «Без измерений». Строка «все машины» того шага — оценка по старым
// числам, по ней не решают. Старые числа не ломают прогон, только хуже делят.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MARK = 'E2E_DURATIONS ';

/**
 * Секунды по файлам из текстов журналов: файл, разделённый между машинами, — сумма его частей; журналы
 * `runs` прогонов — среднее по прогонам.
 */
export function collectDurations(texts, runs = 1) {
  const out = {};
  let machines = 0;
  for (const text of texts) {
    for (const line of String(text).split('\n')) {
      const at = line.indexOf(MARK);
      if (at === -1) continue;
      let part;
      try {
        part = JSON.parse(line.slice(at + MARK.length).trim());
      } catch {
        continue;
      }
      if (!part || typeof part !== 'object' || Array.isArray(part)) continue;
      machines += 1;
      for (const [file, sec] of Object.entries(part)) {
        if (!/^[\w.-]+\.spec\.ts$/.test(file) || !(Number(sec) >= 0)) continue;
        out[file] = (out[file] ?? 0) + Number(sec);
      }
    }
  }
  const sorted = Object.fromEntries(
    Object.keys(out)
      .sort()
      // Измеренный файл — не меньше 1 с: 0 раскладка считает «нет измерения».
      .map((file) => [file, out[file] > 0 ? Math.max(1, Math.round(out[file] / runs)) : 0]),
  );
  return { durations: sorted, machines };
}

function main() {
  const args = process.argv.slice(2);
  const runsArg = args.find((a) => a.startsWith('--runs='));
  const runs = runsArg ? Number(runsArg.slice('--runs='.length)) : 1;
  const logs = args.filter((a) => !a.startsWith('--runs='));
  if (logs.length === 0 || !Number.isInteger(runs) || runs < 1) {
    console.error(
      'Запуск: node scripts/e2e-durations.mjs [--runs=<сколько прогонов>] <журнал задания e2e>...',
    );
    process.exit(1);
  }
  const { durations, machines } = collectDurations(
    logs.map((f) => readFileSync(f, 'utf8')),
    runs,
  );
  if (machines === 0) {
    console.error(
      'В журналах нет строк E2E_DURATIONS — нужен журнал заданий «e2e N/6» после Н-74.',
    );
    process.exit(1);
  }
  writeFileSync(join(ROOT, 'e2e', 'durations.json'), `${JSON.stringify(durations, null, 2)}\n`);
  const total = Object.values(durations).reduce((a, b) => a + b, 0);
  console.log(
    `e2e/durations.json: ${Object.keys(durations).length} файлов с ${machines} машин (прогонов: ${runs}), всего ${(total / 60).toFixed(1)} мин.`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
