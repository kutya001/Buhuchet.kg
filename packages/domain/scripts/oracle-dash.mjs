// Эталон расчёта дашборда: ddRows, ddGroup, ddA, ddKey и ddAxis из прототипа
// (spec/prototype/src/js/modules/vitrina-dash.js) на придуманных строках шаблона. Запуск:
// node packages/domain/scripts/oracle-dash.mjs — пишет packages/domain/src/datamart/__fixtures__/dash.json
// (скилл prototype-oracle). Подписи (ddLbl, ddVn) эталон не сверяет: их собирает экран из словаря.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { format, resolveConfig } from 'prettier';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

// Из vitrina-dash.js — только расчёт: остальной файл рисует окна и тянет данные всего прототипа.
const wanted =
  /^(const DD_KINDS| {2}\['col'| {2}\['pie'| {2}\['wf'|const DD_KN|const DD_AGG|const ddF|const ddC|const ddIsM|const ddIsT|const ddCap|function ddKey|function ddLbl|const ddTy|function ddVn|function ddA|const ddVs|const ddPg|function ddPass|function ddSlPass|function ddRows|const ddTop|function ddGroup|function ddNice|function ddAxis)/;
const lines = read('spec/prototype/src/js/modules/vitrina-dash.js').split('\n');
const picked = [];
for (let i = 0; i < lines.length; i++) {
  if (!wanted.test(lines[i])) continue;
  // Функция или список на нескольких строках: до следующей строки без отступа.
  picked.push(lines[i]);
  while (i + 1 < lines.length && /^\s/.test(lines[i + 1])) picked.push(lines[++i]);
}
const source = picked.join('\n');

const context = vm.createContext({});
vm.runInContext(
  `'use strict';
  const MONTHS = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
  const fmtD = (d) => d;
  const fmtM = (v) => String(v);
  ${source}
  globalThis.oracle = { ddKey, ddA, ddRows, ddGroup, ddAxis, ddNice, ddPass, ddSlPass };`,
  context,
);
const { ddA, ddRows, ddGroup, ddAxis, ddNice } = context.oracle;

// Столбцы шаблона: как у «Должников» и «К сдаче», плюс галочка и месяц.
const cols = [
  { k: 'cpid', label: 'Контрагент (для области)', type: 'cp' },
  { k: 'cp', label: 'Контрагент', type: 'text' },
  { k: 'resp', label: 'Ответственный', type: 'text' },
  { k: 'regime', label: 'Режим', type: 'text' },
  { k: 'sum', label: 'Сумма', type: 'money' },
  { k: 'n', label: 'Отчётов', type: 'num' },
  { k: 'd', label: 'Срок', type: 'date' },
  { k: 'at', label: 'Создано', type: 'datetime' },
  { k: 'm', label: 'Месяц', type: 'month' },
  { k: 'ok', label: 'Сдан', type: 'bool' },
];
// Строки без случайности: линейный генератор с постоянным началом.
let seed = 7;
const rnd = (n) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor(seed / 65536) % n;
};
const resp = ['Айбек', 'Нургуль', 'Бакыт', 'Жаныл'];
const regime = ['ОНР', 'ЕН', 'Патент'];
const rows = [];
for (let i = 0; i < 48; i++) {
  const day = 1 + rnd(28);
  const mon = 1 + rnd(12);
  const year = 2025 + rnd(2);
  const d = `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  rows.push({
    cpid: `c${i % 15}`,
    cp: `Контрагент ${i % 15}`,
    resp: rnd(9) === 0 ? '' : resp[rnd(resp.length)],
    regime: regime[rnd(regime.length)],
    sum: rnd(7) === 0 ? null : (1 + rnd(5000)) * 10,
    n: rnd(6),
    d: rnd(11) === 0 ? null : d,
    at: `${d} ${String(rnd(24)).padStart(2, '0')}:15`,
    m: d.slice(0, 7),
    ok: rnd(2) === 0,
  });
}
const t = { cols };

const items = [
  { id: 'a1', k: 'card', v: [{ f: '', a: 'count' }] },
  {
    id: 'a2',
    k: 'multi',
    v: [
      { f: 'cp', a: 'dcount' },
      { f: 'sum', a: 'avg' },
      { f: 'sum', a: 'min' },
      { f: 'n', a: 'max' },
    ],
  },
  { id: 'a3', k: 'col', ax: 'resp', v: [{ f: 'sum', a: 'sum' }] },
  { id: 'a4', k: 'col', ax: 'resp', lg: 'regime', mode: 'stack', v: [{ f: 'sum', a: 'sum' }] },
  {
    id: 'a5',
    k: 'line',
    ax: 'd',
    lv: 'm',
    v: [
      { f: '', a: 'count' },
      { f: 'n', a: 'sum' },
    ],
  },
  { id: 'a6', k: 'line', ax: 'd', lv: 'q', v: [{ f: 'sum', a: 'sum' }] },
  { id: 'a7', k: 'area', ax: 'at', lv: 'y', v: [{ f: 'sum', a: 'sum' }] },
  { id: 'a8', k: 'col', ax: 'd', lv: 'd', v: [{ f: '', a: 'count' }] },
  { id: 'a9', k: 'pie', ax: 'regime', v: [{ f: 'sum', a: 'share' }] },
  { id: 'b1', k: 'bar', ax: 'cp', sort: 'n', v: [{ f: 'n', a: 'sum' }] },
  { id: 'b2', k: 'bar', ax: 'cp', sort: 'va', v: [{ f: 'sum', a: 'sum' }] },
  { id: 'b3', k: 'bar', ax: 'cp', v: [{ f: 'sum', a: 'sum' }] },
  { id: 'b4', k: 'donut', ax: 'ok', v: [{ f: '', a: 'count' }] },
  { id: 'b5', k: 'col', ax: 'm', v: [{ f: 'sum', a: 'sum' }] },
  {
    id: 'b6',
    k: 'scatter',
    ax: 'cp',
    lg: 'regime',
    v: [
      { f: 'sum', a: 'sum' },
      { f: 'n', a: 'sum' },
    ],
  },
  { id: 'b7', k: 'col', ax: 'resp', lg: 'ok', v: [{ f: '', a: 'count' }] },
  {
    id: 'b8',
    k: 'col',
    v: [
      { f: 'nope', a: 'sum' },
      { f: '', a: 'count' },
    ],
  },
  { id: 's1', k: 'sl', f: 'resp', st: 'list' },
  { id: 's2', k: 'sl', f: 'd', st: 'date' },
  { id: 's3', k: 'sl', f: 'sum', st: 'num' },
  { id: 's4', k: 'sl', f: 'cp', st: 'search' },
];
const dash = (flt = []) => ({
  pages: [
    { id: 'p1', n: 'Страница 1', items },
    {
      id: 'p2',
      n: 'Страница 2',
      items: [{ id: 'c1', k: 'col', ax: 'resp', v: [{ f: 'sum', a: 'sum' }] }],
    },
  ],
  flt,
});
const states = [
  { name: 'без срезов', flt: [], sl: {}, sel: null, srt: {}, pg: 0 },
  {
    name: 'срез по ответственным',
    flt: [],
    sl: { s1: { in: ['Айбек', 'Бакыт', ''] } },
    sel: null,
    srt: {},
    pg: 0,
  },
  {
    name: 'срез по датам',
    flt: [],
    sl: { s2: { from: '2025-06-01', to: '2026-03-31' } },
    sel: null,
    srt: {},
    pg: 0,
  },
  {
    name: 'срез по сумме и поиск',
    flt: [],
    sl: { s3: { min: 1000, max: '30000' }, s4: { q: 'КОНТРАГЕНТ 1' } },
    sel: null,
    srt: {},
    pg: 0,
  },
  {
    name: 'срез по дню',
    flt: [],
    sl: { s2: { in: ['2025-03-14', '2026-07-02'] } },
    sel: null,
    srt: {},
    pg: 0,
  },
  {
    name: 'нажатие на столбец',
    flt: [],
    sl: {},
    sel: { it: 'a3', f: 'resp', lv: null, k: 'Нургуль' },
    srt: {},
    pg: 0,
  },
  {
    name: 'нажатие на месяц',
    flt: [],
    sl: {},
    sel: { it: 'a5', f: 'd', lv: 'm', k: '2025-05' },
    srt: { b3: 'n' },
    pg: 0,
  },
  {
    name: 'фильтры дашборда, страницы и элемента',
    flt: [
      { lv: 'd', f: 'regime', op: 'in', v: ['ОНР', 'ЕН'] },
      { lv: 'p', pg: 'p1', f: 'd', op: 'ge', v: '2025-04-01' },
      { lv: 'p', pg: 'p2', f: 'd', op: 'le', v: '2025-01-01' },
      { lv: 'i', it: 'a3', f: 'sum', op: 'gt', v: 2000 },
      { lv: 'i', it: 'b3', f: 'n', op: 'lt', v: '4' },
      { lv: 'i', it: 'b3', f: null, op: 'top', v: '5' },
      { lv: 'i', it: 'b1', f: null, op: 'top', v: '3' },
      { lv: 'd', f: 'nope', op: 'in', v: ['x'] },
    ],
    sl: { s1: { in: [] } },
    sel: null,
    srt: {},
    pg: 0,
  },
  {
    name: 'вторая страница',
    flt: [{ lv: 'p', pg: 'p2', f: 'd', op: 'le', v: '2025-08-01' }],
    sl: { s1: { in: ['Айбек'] } },
    sel: null,
    srt: {},
    pg: 1,
  },
  {
    name: 'фильтр по дате в списке',
    flt: [{ lv: 'd', f: 'd', op: 'in', v: ['2025-03-14', '2026-07-02', ''] }],
    sl: {},
    sel: null,
    srt: {},
    pg: 5,
  },
];

const cases = [];
for (const st of states) {
  const V = { t, rows, dash: dash(st.flt), pg: st.pg, sl: st.sl, sel: st.sel, srt: st.srt };
  const pg = V.dash.pages[Math.min(V.pg, V.dash.pages.length - 1)];
  for (const it of pg.items) {
    const rs = ddRows(V, it);
    const out = { state: st.name, item: it.id, rows: rs.map((r) => rows.indexOf(r)) };
    if (it.k !== 'sl') {
      const g = ddGroup(V, it, rs);
      out.ks = g.ks;
      out.ser = g.ser.map((s) => ({ ci: s.ci, vals: s.vals }));
      out.tot = g.tot;
    }
    cases.push(out);
  }
}
const aggs = ['count', 'dcount', 'sum', 'avg', 'min', 'max'].flatMap((a) =>
  ['sum', 'n', 'cp', 'nope'].map((f) => ({ a, f, v: ddA(rows, { a, f }) })),
);
const axes = [
  [0, 0],
  [0, 7],
  [0, 1],
  [0, 0.3],
  [-120, 980],
  [3, 3],
  [0, 12_345_678],
].map(([lo, hi]) => ({ lo, hi, axis: ddAxis(lo, hi), nice: ddNice(hi - lo) }));

const out = new URL('packages/domain/src/datamart/__fixtures__/dash.json', root);
const filepath = fileURLToPath(out);
const json = JSON.stringify({ cols, rows, states, items, cases, aggs, axes });
writeFileSync(out, await format(json, { ...(await resolveConfig(filepath)), filepath }));
console.log(`dash.json: ${cases.length} ответов прототипа`);
