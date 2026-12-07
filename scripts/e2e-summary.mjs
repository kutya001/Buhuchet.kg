// Сводка сквозных тестов машины CI по json-отчётам Playwright (playwright-report/<запуск>.json):
// что упало, что прошло только со второй попытки, что не запускалось и какой запуск оборван без отчёта.
// Пишется в журнал задания и в сводку прогона GitHub ($GITHUB_STEP_SUMMARY) (docs/typical-mistakes.md
// № 10, 18). Тест со второй попытки — не зелёный (п. О-56): ошибка на странице PR и код выхода 1, машина
// и проверка docker-e2e красные, автослияния нет (аудит 06.12, Н-65; п. О-85). Так же красная машина, у
// которой файл из её списка (--expect, scripts/e2e-shard.mjs) не попал в отчёты: список не сработал, и
// тесты молча не шли. Ещё печатает строку E2E_DURATIONS — секунды каждого файла для e2e/durations.json
// (scripts/e2e-durations.mjs, Н-74).
// Запуск: node scripts/e2e-summary.mjs [--expect=<список файлов>]... <папка отчётов> <машина> <запуск>...
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Цвета терминала в тексте ошибки (ESC [ … m). */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** Начало ошибки (до трёх строк) без цветов, одной строкой не длиннее 240 знаков. */
function firstLine(text) {
  const line = String(text ?? '')
    .replace(ANSI, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' · ');
  return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

/** Все тесты отчёта: файл:строка, название с describe, проект, итог и попытки. */
function collect(report) {
  const out = [];
  // Верхний уровень — файлы (их название — имя файла), ниже — describe.
  const walk = (suite, path, top) => {
    const here = !top && suite.title ? [...path, suite.title] : path;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const results = test.results ?? [];
        const failed = results.filter((r) => r.status !== 'passed' && r.status !== 'skipped');
        // Шёл, когда шаг оборвали по пределу времени, — скорее всего, он и завис.
        const interrupted = results.some((r) => r.status === 'interrupted');
        // Не запускался: очередь не дошла (результатов нет) или тест последовательной группы после
        // упавшего соседа (результат «skipped», хотя тест не помечен пропущенным нарочно).
        const notRun =
          !interrupted &&
          test.status === 'skipped' &&
          (test.expectedStatus ? test.expectedStatus !== 'skipped' : results.length === 0);
        out.push({
          file: spec.file,
          ms: results.reduce((sum, r) => sum + (Number(r.duration) || 0), 0),
          where: `${spec.file}:${spec.line}`,
          title: [...here, spec.title].join(' › '),
          project: test.projectName,
          status: test.status,
          notRun,
          interrupted,
          error: firstLine(failed[0]?.error?.message ?? failed[0]?.errors?.[0]?.message),
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here, false);
  };
  for (const suite of report.suites ?? []) walk(suite, [], true);
  return out;
}

/**
 * Сводка машины. `reports` — { запуск: отчёт | null } (null — отчёта нет: запуск оборван); `expected` —
 * файлы из списков машины. Возвращает markdown, команды GitHub, секунды по файлам и причины красной машины.
 */
export function summarize(machine, reports, { expected = [] } = {}) {
  const lines = [`### Сквозные тесты, машина ${machine}`, ''];
  const annotations = [];
  const failed = [];
  const flaky = [];
  const notRun = [];
  const interrupted = [];
  let total = 0;
  const durations = {};
  const seen = new Set();
  for (const [run, report] of Object.entries(reports)) {
    if (!report) {
      lines.push(
        `- Запуск \`${run}\`: отчёта нет — запуск оборван (предел времени шага или машины) или не начинался.`,
      );
      continue;
    }
    for (const error of report.errors ?? []) {
      failed.push({
        run,
        where: '—',
        title: 'ошибка загрузки или прогона',
        project: run,
        error: firstLine(error.message),
      });
    }
    for (const t of collect(report)) {
      total += 1;
      seen.add(t.file);
      durations[t.file] = (durations[t.file] ?? 0) + t.ms / 1000;
      const row = { run, ...t };
      if (t.interrupted) interrupted.push(row);
      else if (t.notRun) notRun.push(row);
      else if (t.status === 'unexpected') failed.push(row);
      else if (t.status === 'flaky') flaky.push(row);
    }
  }
  lines.push(
    `- Всего тестов в отчётах: ${total}; упало: ${failed.length}; со второй попытки: ${flaky.length}; не запускалось: ${notRun.length}${interrupted.length ? `; оборвано на ходу: ${interrupted.length}` : ''}.`,
    '',
  );
  const table = (title, rows, withError) => {
    if (rows.length === 0) return;
    lines.push(
      `**${title}**`,
      '',
      withError ? '| Тест | Проект | Ошибка |' : '| Тест | Проект |',
      withError ? '| --- | --- | --- |' : '| --- | --- |',
    );
    for (const r of rows) {
      const cell = (v) =>
        String(v)
          .replace(/[\r\n]+/g, ' ')
          .replace(/\|/g, '\\|');
      lines.push(
        withError
          ? `| ${cell(r.where)} ${cell(r.title)} | ${cell(r.project)} | ${cell(r.error)} |`
          : `| ${cell(r.where)} ${cell(r.title)} | ${cell(r.project)} |`,
      );
    }
    lines.push('');
  };
  table('Упало', failed, true);
  table(
    'Оборвано на ходу — шёл, когда шаг оборвали по пределу времени (вероятно, завис)',
    interrupted,
    false,
  );
  table('Прошло только со второй попытки — причину найти в этом же PR', flaky, true);
  table('Не запускалось — может упасть в следующем прогоне', notRun, false);
  for (const r of flaky) {
    // Команды GitHub: перевод строки и «%» в тексте — экранировать, иначе название теста станет новой командой.
    const escaped = `${r.where} [${r.project}] ${r.title} — ${r.error}`
      .replace(/%/g, '%25')
      .replace(/\r/g, '%0D')
      .replace(/\n/g, '%0A');
    annotations.push(`::error title=Тест прошёл только со второй попытки::${escaped}`);
  }
  const red = [];
  if (flaky.length)
    red.push(
      `со второй попытки: ${flaky.length} — не зелёный (п. О-56): свой или задетый правкой — причину найти в этом PR, ` +
        'старый чужой — отдельным коротким PR (docs/typical-mistakes.md № 48)',
    );
  // Запуск без отчёта (оборван или не начинался) — красный сам по себе, не только по коду шага тестов;
  // Playwright пишет отчёт и при пустом списке файлов. Без всех отчётов сверять файлы не с чем.
  const lost = Object.keys(reports).filter((run) => !reports[run]);
  if (lost.length) red.push(`нет отчёта запуска: ${lost.join(', ')}`);
  const missing = lost.length ? [] : expected.filter((f) => !seen.has(f));
  if (missing.length)
    red.push(
      `файлы из списка машины не попали в отчёты (список не сработал?): ${missing.join(', ')}`,
    );
  for (const reason of red) annotations.push(`::error title=Машина ${machine} красная::${reason}`);
  if (red.length) lines.push(`**Машина красная:** ${red.join('; ')}.`, '');
  return { markdown: lines.join('\n'), annotations, durations, red };
}

/** Строка журнала с секундами файлов — её читает scripts/e2e-durations.mjs. */
export function durationsLine(durations) {
  // Десятые доли: файл из коротких тестов API (меньше полсекунды) не должен стать «0 с» — такой файл
  // scripts/e2e-shard.mjs считает неизмеренным.
  const rounded = Object.fromEntries(
    Object.entries(durations).map(([file, sec]) => [file, Math.round(sec * 10) / 10]),
  );
  return `E2E_DURATIONS ${JSON.stringify(rounded)}`;
}

function main() {
  const args = process.argv.slice(2);
  const lists = args
    .filter((a) => a.startsWith('--expect='))
    .map((a) => a.slice('--expect='.length));
  const [dir, machine, ...runs] = args.filter((a) => !a.startsWith('--expect='));
  if (!dir || !machine || runs.length === 0) {
    console.error(
      'Запуск: node scripts/e2e-summary.mjs [--expect=<список файлов>]... <папка отчётов> <машина> <запуск>...',
    );
    process.exitCode = 1;
    return;
  }
  const reports = {};
  for (const run of runs) {
    const file = join(dir, `${run}.json`);
    try {
      reports[run] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    } catch {
      reports[run] = null;
    }
  }
  const expected = lists.flatMap((list) =>
    readFileSync(list, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#')),
  );
  const { markdown, annotations, durations, red } = summarize(machine, reports, { expected });
  console.log(markdown);
  for (const a of annotations) console.log(a);
  console.log(durationsLine(durations));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  if (red.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
