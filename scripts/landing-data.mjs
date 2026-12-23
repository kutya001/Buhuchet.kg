#!/usr/bin/env node
// Картинки лендинга из spec/ (ТЗ «Лендинг»: картинки — экраны демо-организации, нарисованные из
// демо-данных; прототип modules/landing.js, landDemo): короткая выборка demoDB.json для уменьшенных
// экранов программы и номер версии платформы для подвала (прототип v91: «Версия N» без даты — номер
// версии прототипа, с которым сверена копия spec/, из PROTO_VER в ui/shell.js). Числа полосы цифр и
// коды стран формы — не отсюда, а из действующих справочников платформы при показе страницы
// (`landingDicts`). Вторым файлом — рисунки страницы (landing-art.json, modules/landing-art.js).
// Пишет apps/web/src/landing/landing-data.json;
// тест apps/web (landing.test.ts) сверяет файл с spec/, поэтому после `pnpm spec:sync` —
// `pnpm landing:data`.
//
//   pnpm landing:data            — пересобрать файл
//   pnpm landing:data --check    — только сверить (выход 1, если файл устарел)

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LANDING_DATA_FILE = path.join(ROOT, 'apps/web/src/landing/landing-data.json');
export const LANDING_ART_FILE = path.join(ROOT, 'apps/web/src/landing/landing-art.json');

/** Открытые статусы отчёта — ещё не сдан (прототип core/derive.js, OPEN). */
const OPEN = new Set(['К сдаче', 'В работе', 'Требует исправления']);

const read = (name) => JSON.parse(readFileSync(path.join(ROOT, 'spec/data', name), 'utf8'));

/** Номер версии прототипа в spec/ без «v» и даты: `const PROTO_VER='v91 · 13.11.2026'` → «91». */
export function prototypeVersion(
  shell = readFileSync(path.join(ROOT, 'spec/prototype/src/js/ui/shell.js'), 'utf8'),
) {
  const found = /const PROTO_VER='v(\d+)/.exec(shell);
  if (!found) throw new Error('В spec/prototype/src/js/ui/shell.js нет PROTO_VER');
  return found[1];
}

/** Строки окна «Как это выглядит» из refDB.json и demoDB.json — то, что нужно `demoScreens`. */
export function landingData(
  refDB = read('refDB.json'),
  demoDB = read('demoDB.json'),
  version = prototypeVersion(),
) {
  const types = Object.fromEntries(refDB.reportTypes.map((t) => [t.id, t.short]));
  const payOnly = new Set(refDB.reportTypes.filter((t) => t.payOnly).map((t) => t.id));
  const contractors = Object.fromEntries(demoDB.contractors.map((c) => [c.id, c.name]));
  const archived = new Set(demoDB.contractors.filter((c) => c.archived).map((c) => c.id));
  // Как landDemo прототипа: без «Не требуется», без заменённых версий, только известные контрагент и вид.
  // Признак 'open' — ещё не сдан (OPEN прототипа, core/derive.js), 'done' — «Сдан»; последнее поле —
  // отчёт может остаться просрочкой на картинке (demoCalm, modules/demo.js); null — отчёт архивного
  // контрагента: demoCalm его не трогает.
  const reports = demoDB.reports
    .filter((r) => r.status !== 'Не требуется' && !r.superseded && contractors[r.cp] && types[r.t])
    .map((r) => [
      r.id,
      r.cp,
      r.t,
      r.due,
      r.status,
      r.subDate ?? null,
      OPEN.has(r.status) ? 'open' : r.status === 'Сдан' ? 'done' : '',
      archived.has(r.cp) ? null : !payOnly.has(r.t) && r.status !== 'Требует исправления',
    ]);
  return {
    version,
    demo: {
      contractors,
      types: Object.fromEntries(
        [...new Set(reports.map((r) => r[2]))].sort().map((t) => [t, types[t]]),
      ),
      reports,
    },
  };
}

export function landingDataText() {
  return JSON.stringify(landingData()).replaceAll('],[', '],\n[') + '\n';
}

const readModule = (name) =>
  readFileSync(path.join(ROOT, 'spec/prototype/src/js/modules', name), 'utf8');

/** Значение `const name=…` из скрипта прототипа — до строки `end`. */
function constant(source, name, end) {
  const from = source.indexOf(`const ${name}=`);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`В скриптах лендинга прототипа нет ${name}`);
  return vm.runInNewContext(`(()=>{${source.slice(from, to)};return ${name}})()`);
}

/**
 * Рисунки лендинга — `LAND_ART` прототипа (modules/landing-art.js, решение заказчика 23.12.2026) без
 * изменений, и значки функций `LP_FI` (modules/landing-fx.js): у каждого рисунка — рамка (`viewBox`), классы, подпись и содержимое SVG. Файл — свой, из
 * spec/: внешних данных и скриптов в нём нет (это проверяет тест).
 */
export function landingArt(
  source = readModule('landing-art.js'),
  fx = readModule('landing-fx.js'),
) {
  const art = constant(source, 'LAND_ART', '\nconst landArt=');
  // Значки функций по номеру (`LP_FI`): содержимое SVG 24 × 24.
  const icons = constant(fx, 'LP_FI', '\nconst lpFeatIco=');
  const one = (svg) => {
    const m = /^<svg([^>]*)>([\s\S]*)<\/svg>$/.exec(svg);
    if (!m) throw new Error(`Рисунок лендинга не SVG: ${svg.slice(0, 80)}`);
    const attr = (name) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(m[1])?.[1];
    return {
      box: attr('viewBox'),
      ...(attr('class') ? { cls: attr('class') } : {}),
      ...(attr('id') ? { id: attr('id') } : {}),
      ...(attr('aria-label') ? { label: attr('aria-label') } : {}),
      // Цвета прототипа — под именами продукта.
      body: m[2].replaceAll('var(--muted)', 'var(--bu-muted)'),
    };
  };
  return {
    ...Object.fromEntries(
      Object.entries(art).map(([k, v]) => [k, typeof v === 'string' ? [one(v)] : [...v].map(one)]),
    ),
    icons: [...icons].map((body) => ({ box: '0 0 24 24', body })),
  };
}

export function landingArtText() {
  return JSON.stringify(landingArt(), null, 1) + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [file, text] of [
    [LANDING_DATA_FILE, landingDataText()],
    [LANDING_ART_FILE, landingArtText()],
  ]) {
    const name = path.relative(ROOT, file);
    if (!process.argv.includes('--check')) {
      writeFileSync(file, text);
      console.log(`Данные лендинга: ${name}`);
    } else if (readFileSync(file, 'utf8') !== text) {
      console.error(`${name} устарел: выполните pnpm landing:data`);
      process.exit(1);
    } else {
      console.log(`${name} совпадает с spec/.`);
    }
  }
}
