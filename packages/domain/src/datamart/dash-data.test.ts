import { describe, expect, it } from 'vitest';
import type { Dash } from './dash';
import {
  dashLinkColumns,
  dashParts,
  dashSomToTyiyn,
  dashWithOnly,
  DASH_PART_BYTES,
  utf8Bytes,
} from './dash-data';

describe('данные для дашборда (блок 1, пункты 3 и 7; блок 8, пункт 6)', () => {
  it('длина в UTF-8: латиница — 1 байт, кириллица — 2, знак вне BMP — 4', () => {
    expect(utf8Bytes('abc')).toBe(3);
    expect(utf8Bytes('Дом')).toBe(6);
    expect(utf8Bytes('€')).toBe(3);
    expect(utf8Bytes('😀')).toBe(4);
    expect(utf8Bytes('')).toBe(0);
  });

  it('части не длиннее предела, вместе — все строки по порядку', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => [i, `Контрагент ${i}`, 125050]);
    const parts = dashParts(rows, 4000);
    expect(parts.length).toBeGreaterThan(5);
    for (const p of parts) expect(utf8Bytes(p)).toBeLessThanOrEqual(4000);
    expect(parts.flatMap((p) => JSON.parse(p) as unknown[])).toEqual(rows);
  });

  it('пустой результат — одна пустая часть; строка длиннее предела — своей частью', () => {
    expect(dashParts([])).toEqual(['[]']);
    const big = ['x'.repeat(50)];
    expect(dashParts([[1], big, [2]], 20)).toEqual(['[[1]]', `[${JSON.stringify(big)}]`, '[[2]]']);
  });

  it('50 000 строк обычного шаблона — несколько частей по 3 МБ, а не один ответ', () => {
    const rows = Array.from({ length: 50_000 }, (_, i) => [
      `ОсОО «Контрагент номер ${i}»`,
      'Единый налог',
      '2026-11',
      '2026-12-20',
      'Сдан',
      1_250_050 + i,
      1_000_000,
      'Иванова А.',
    ]);
    const parts = dashParts(rows);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(utf8Bytes(p)).toBeLessThanOrEqual(DASH_PART_BYTES);
    expect(parts.reduce((n, p) => n + (JSON.parse(p) as unknown[]).length, 0)).toBe(50_000);
  });

  it('по ссылке уходят только поля дашборда, в порядке шаблона', () => {
    const dash: Dash = {
      pages: [
        {
          id: 'p1',
          n: 'Обзор',
          items: [
            { id: 'a', k: 'col', x: 0, y: 0, w: 6, h: 6, ax: 'rep', v: [{ f: 'sum', a: 'sum' }] },
            { id: 'b', k: 'card', x: 6, y: 0, w: 3, h: 3, v: [{ f: '', a: 'count' }] },
            { id: 'c', k: 'sl', x: 9, y: 0, w: 3, h: 3, f: 'status', st: 'list' },
          ],
        },
      ],
      flt: [{ lv: 'd', f: 'resp', op: 'in', v: ['А'] }],
    };
    const cols = ['cp', 'rep', 'status', 'sum', 'paid', 'resp'].map((code) => ({ code }));
    expect(dashLinkColumns(dash, cols).map((c) => c.code)).toEqual([
      'rep',
      'status',
      'sum',
      'resp',
    ]);
  });

  it('пороги денег готовых дашбордов — из сомов в тыйыны, остальное как есть', () => {
    const dash: Dash = {
      pages: [
        {
          id: 'p1',
          n: 'Обзор',
          items: [
            {
              id: 't',
              k: 'table',
              x: 0,
              y: 0,
              w: 12,
              h: 6,
              rows: ['cp'],
              v: [
                { f: 'sum', a: 'sum' },
                { f: 'days', a: 'max' },
              ],
              rule: { v: 0, gt: 50000 },
            },
            {
              id: 'n',
              k: 'table',
              x: 0,
              y: 6,
              w: 12,
              h: 6,
              v: [{ f: 'days', a: 'max' }],
              rule: { v: 0, gt: 30 },
            },
            {
              id: 'k',
              k: 'kpi',
              x: 0,
              y: 12,
              w: 3,
              h: 3,
              v: [{ f: 'sum', a: 'sum' }],
              goal: 1000.5,
            },
            { id: 'c', k: 'kpi', x: 3, y: 12, w: 3, h: 3, v: [{ f: 'sum', a: 'count' }], goal: 7 },
          ],
        },
      ],
      flt: [
        { lv: 'd', f: 'sum', op: 'ge', v: '100' },
        { lv: 'd', f: 'days', op: 'ge', v: 5 },
        { lv: 'i', it: 't', f: null, op: 'top', v: '10' },
      ],
    };
    const cols = [
      { code: 'cp', type: 'text' },
      { code: 'sum', type: 'money' },
      { code: 'days', type: 'num' },
    ];
    const out = dashSomToTyiyn(dash, cols);
    const items = out.pages[0]!.items;
    expect(items[0]!.rule).toEqual({ v: 0, gt: 5_000_000 });
    expect(items[1]!.rule).toEqual({ v: 0, gt: 30 });
    expect(items[2]!.goal).toBe(100_050);
    expect(items[3]!.goal).toBe(7);
    expect(out.flt).toEqual([
      { lv: 'd', f: 'sum', op: 'ge', v: 10_000 },
      { lv: 'd', f: 'days', op: 'ge', v: 5 },
      { lv: 'i', it: 't', f: null, op: 'top', v: '10' },
    ]);
    // Исходный дашборд не меняется.
    expect(dash.pages[0]!.items[0]!.rule).toEqual({ v: 0, gt: 50000 });
  });
});

describe('dashWithOnly: дашборд без закрытых столбцов', () => {
  const dash = {
    pages: [
      {
        id: 'p1',
        n: 'Страница',
        items: [
          { id: 'a', k: 'card', x: 0, y: 0, w: 6, h: 3, v: [{ f: 'pay', a: 'sum' }] },
          { id: 'b', k: 'card', x: 6, y: 0, w: 6, h: 3, v: [{ f: 'sum', a: 'sum' }] },
          { id: 'c', k: 'col', x: 0, y: 3, w: 12, h: 6, ax: 'who', v: [{ f: 'sum', a: 'sum' }] },
          {
            id: 'd',
            k: 'table',
            x: 0,
            y: 9,
            w: 12,
            h: 6,
            rows: ['who', 'name'],
            v: [
              { f: 'pay', a: 'sum' },
              { f: 'sum', a: 'sum' },
            ],
          },
        ],
      },
    ],
    flt: [
      { id: 'f1', lv: 'i', it: 'd', f: 'who', op: 'ge', v: '!' },
      { id: 'f2', lv: 'i', it: 'd', f: 'name', op: 'ge', v: '!' },
      // «Первые N» у элемента, которого не стало, уходит вместе с ним.
      { id: 'f3', lv: 'i', it: 'c', f: null, op: 'top', v: '5' },
      { id: 'f4', lv: 'i', it: 'd', f: null, op: 'top', v: '5' },
    ],
  } as unknown as Dash;

  it('элемент на закрытом столбце пропадает, сосед занимает строку, у таблицы остаются открытые', () => {
    const shown = dashWithOnly(dash, new Set(['sum', 'name']));
    const items = shown.pages[0]!.items;
    expect(items.map((x) => x.id)).toEqual(['b', 'd']);
    expect(items[0]).toMatchObject({ x: 0, w: 12 });
    expect(items[1]).toMatchObject({ rows: ['name'], v: [{ f: 'sum', a: 'sum' }] });
    expect(shown.flt?.map((f) => f.id)).toEqual(['f2', 'f4']);
  });

  it('все столбцы открыты — дашборд прежний', () => {
    expect(dashWithOnly(dash, new Set(['pay', 'sum', 'who', 'name']))).toEqual(dash);
  });
});
