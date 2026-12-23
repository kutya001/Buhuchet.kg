// Эталон модуля «Производственный календарь» (v215): виды дней, норма, разбор приказов и правка дня из
// прототипа (modules/prod-cal.js, admin/prod-cal-admin.js) на refDB.json и текстах приказов на 2026 и 2027
// годы (фамилии в текстах заменены). Запуск: node packages/domain/scripts/oracle-calendar-year.mjs — пишет
// packages/domain/src/platform-dicts/__fixtures__/calendar-year.json (скилл prototype-oracle).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { format, resolveConfig } from 'prettier';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const FIXTURES = 'packages/domain/src/platform-dicts/__fixtures__/';
const JS = 'spec/prototype/src/js/';
const pick = (file, wanted) =>
  read(JS + file)
    .split('\n')
    .filter((line) => wanted.test(line))
    .join('\n');

const context = vm.createContext({
  REF: JSON.parse(read('spec/data/refDB.json')),
  structuredClone,
});
vm.runInContext(
  [
    `const DB = { ref: REF }, TODAY = '2026-12-23', born = (x) => x, HOL_AUD = {};`,
    pick(
      'core/data.js',
      /^const (D|toIso|addDays|mkDate|diffDays|fmtD|ym|MONTHS|MONTHS_G|DOW|DOW_S)=/,
    ),
    pick(
      'core/reference.js',
      /^(const HOLIDAYS|const WORK_SAT|const holidayName|function isWorking|function shiftWork)\b/,
    ),
    read(JS + 'modules/prod-cal.js'),
    read(JS + 'admin/prod-cal-admin.js'),
    `globalThis.api = { pcalKind, pcalName, pcalMonths, pcalSum, pcalSpecial, pcalParse, pcalDiff, pcalApply, pcalPut, pcalSnap, pcalBack, pcalYearDays: (y) => Array.from({ length: 12 }, (_, i) => pcalDays(y, i + 1)).flat() };`,
  ].join('\n'),
  context,
);
const p = context.api;
const plain = (x) => JSON.parse(JSON.stringify(x));
const start = p.pcalSnap();
const back = () => p.pcalBack(start);

/** Виды дней года одной строкой через пробел — фикстура короче. */
const kinds = (y) => p.pcalYearDays(y).map(p.pcalKind).join(' ');
const years = [2025, 2026, 2027, 2028].map((y) => ({
  year: y,
  kinds: kinds(y),
  order: p.pcalMonths(y, true),
  live: p.pcalMonths(y, false),
  special: p.pcalSpecial(y).map((x) => [x.d, x.k, x.name]),
}));

const orders = [2026, 2027].map((y) => {
  const parsed = p.pcalParse(JSON.parse(read(`${FIXTURES}calendar-orders.json`))[y]);
  // Год без файла: календарь только с праздниками «каждый год», ручными правками и айтами.
  p.pcalPut(`${y}-06-10`, 'off', 'Выходной вручную');
  p.pcalPut(`${y}-05-01`, 'std', '');
  p.pcalPut(y === 2026 ? '2026-10-10' : '2027-10-09', 'work', '');
  const diff = p.pcalDiff(parsed);
  p.pcalApply(parsed, 'приказ.pdf');
  const after = p.pcalSnap();
  back();
  return plain({ year: y, parsed, diff, after });
});

const puts = [
  ['2027-03-08', 'std', ''],
  ['2027-03-09', 'mov', '8 марта'],
  ['2027-02-23', 'hol', 'День защитника Отечества'],
  ['2027-02-23', 'short', 'Сокращённый'],
  ['2027-01-27', 'std', ''],
  ['2027-08-31', 'hol', 'День независимости'],
  ['2027-10-09', 'work', ''],
  ['2028-02-23', 'sth', 'День защитника Отечества'],
  ['2028-05-01', 'off', 'По решению'],
].map(([d, k, n]) => {
  p.pcalPut(d, k, n);
  const after = plain(p.pcalSnap());
  back();
  return { d, k, n, h: after.h, w: after.w, y: after.y };
});

const out = fileURLToPath(new URL(`${FIXTURES}calendar-year.json`, root));
const json = JSON.stringify({
  source: 'spec/prototype/src/js/modules/prod-cal.js',
  years,
  orders,
  puts,
});
writeFileSync(
  out,
  await format(json, { ...(await resolveConfig(out)), filepath: out, printWidth: 400 }),
);
console.log('calendar-year.json записан');
