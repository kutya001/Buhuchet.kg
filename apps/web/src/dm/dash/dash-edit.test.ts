import { DashBody } from '@buhuchet/shared';
import { DashIndex, dashValuesMax, type Dash, type DashCol } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import {
  ddAddKind,
  ddAddPage,
  ddAddValue,
  ddDropField,
  ddNewItem,
  ddPlace,
  ddRemoveItem,
  ddRemovePage,
  ddSame,
  ddSetValueAgg,
  ddSetValueField,
  ddSetWell,
} from './dash-edit';

/*
 * Правка дашборда (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блоки 2 и 3;
 * этап 2; прототип v207 `ddNew`, `ddAddKind`, `drag`, `ondrop`): новые элементы с полями шаблона, смена
 * вида на месте, сетка 12 колонок, «Значения» и корзины, страницы с их фильтрами. Итог проходит схему
 * сервера `DashBody`.
 */

const col = (code: string, type: DashCol['type']): DashCol => ({ code, name: code, type });
const idx = new DashIndex([
  col('cp', 'cp'),
  col('name', 'text'),
  col('month', 'month'),
  col('fee', 'money'),
  col('n', 'num'),
]);
const empty = (): Dash => ({ pages: [{ id: 'p1', n: 'Страница 1', items: [] }], flt: [] });

describe('новый элемент (прототип `ddNew`)', () => {
  it('поля шаблона подставлены: ось — по дате с уровнем «месяц», значения — числа суммой; «Контрагент» не берётся', () => {
    const line = ddNewItem(idx, 'line', 0, 'a');
    expect(line).toMatchObject({ ax: 'month', lv: 'm', v: [{ f: 'fee', a: 'sum' }] });
    const col1 = ddNewItem(idx, 'col', 0, 'b');
    expect(col1.ax).toBe('name');
    expect(col1.lv).toBeUndefined();
    const table = ddNewItem(idx, 'table', 0, 'c');
    expect(table).toMatchObject({ w: 12, rows: ['name', 'month'] });
    expect(table.v).toEqual([
      { f: 'fee', a: 'sum' },
      { f: 'n', a: 'sum' },
    ]);
    const slicer = ddNewItem(idx, 'sl', 0, 'd');
    expect(slicer).toMatchObject({ f: 'name', st: 'list' });
    expect(slicer.v).toBeUndefined();
  });

  it('шаблон без чисел — «Количество строк»', () => {
    const text = new DashIndex([col('name', 'text')]);
    expect(ddNewItem(text, 'card', 0, 'x').v).toEqual([{ f: '', a: 'count' }]);
  });

  it('каждый вид даёт дашборд, который принимает сервер', () => {
    let dash = empty();
    for (const k of [
      'card',
      'multi',
      'kpi',
      'col',
      'bar',
      'line',
      'area',
      'combo',
      'pie',
      'donut',
      'tree',
      'funnel',
      'scatter',
      'wf',
      'table',
      'matrix',
      'sl',
    ] as const) {
      const next = ddAddKind(dash, 0, null, idx, k);
      expect(next.cur).toBeTruthy();
      dash = next.dash;
    }
    expect(dash.pages[0]!.items).toHaveLength(17);
    // Новые элементы — под остальными, не друг на друге.
    const ys = dash.pages[0]!.items.map((i) => i.y);
    expect(new Set(ys).size).toBe(ys.length);
    expect(DashBody.safeParse(dash).success).toBe(true);
  });
});

describe('смена вида выбранного элемента (прототип `ddAddKind`)', () => {
  it('место, заголовок, ось и значения сохраняются; число становится узким, диаграмма — шире', () => {
    const start = ddAddKind(empty(), 0, null, idx, 'col');
    const it0 = start.dash.pages[0]!.items[0]!;
    const named = {
      ...start.dash,
      pages: [{ ...start.dash.pages[0]!, items: [{ ...it0, ttl: 'Плата', x: 6 }] }],
    };
    const pie = ddAddKind(named, 0, it0.id, idx, 'pie');
    const p = pie.dash.pages[0]!.items[0]!;
    expect(pie.cur).toBe(it0.id);
    expect(p).toMatchObject({ id: it0.id, k: 'pie', ttl: 'Плата', ax: 'name', x: 6, y: 0 });
    const card = ddAddKind(pie.dash, 0, it0.id, idx, 'card').dash.pages[0]!.items[0]!;
    expect(card.w).toBeLessThanOrEqual(4);
    expect(card.x + card.w).toBeLessThanOrEqual(12);
    const back = ddAddKind(
      { ...pie.dash, pages: [{ ...pie.dash.pages[0]!, items: [card] }] },
      0,
      it0.id,
      idx,
      'line',
    ).dash.pages[0]!.items[0]!;
    expect(back.w).toBeGreaterThanOrEqual(6);
    expect(back.x + back.w).toBeLessThanOrEqual(12);
  });
});

describe('место на сетке (прототип `drag`)', () => {
  const at = { x: 4, y: 2, w: 4, h: 3 };
  it('перетаскивание не выходит за 12 колонок и выше нуля', () => {
    expect(ddPlace(at, 20, -10, false)).toEqual({ x: 8, y: 0, w: 4, h: 3 });
    expect(ddPlace(at, -9, 1, false)).toEqual({ x: 0, y: 3, w: 4, h: 3 });
  });
  it('размер — не меньше 2 × 2 и не шире сетки', () => {
    expect(ddPlace(at, -5, -5, true)).toEqual({ x: 4, y: 2, w: 2, h: 2 });
    expect(ddPlace(at, 20, 100, true)).toEqual({ x: 4, y: 2, w: 8, h: 40 });
  });
});

describe('«Поля» и корзины (прототип `ddWells`, `ondrop`)', () => {
  const bar = ddNewItem(idx, 'col', 0, 'b');

  it('в «Ось» и «Легенду» число не кладётся; в «Значения» — суммой, текст — «Количество разных»', () => {
    expect(ddDropField(idx, bar, 'ax', 'fee')).toBe('measure');
    expect(ddDropField(idx, bar, 'v', 'n')).toMatchObject({
      v: [
        { f: 'fee', a: 'sum' },
        { f: 'n', a: 'sum' },
      ],
    });
    expect(ddDropField(idx, bar, 'v', 'name')).toMatchObject({
      v: [
        { f: 'fee', a: 'sum' },
        { f: 'name', a: 'dcount' },
      ],
    });
    // Неизвестное поле ничего не меняет.
    expect(ddDropField(idx, bar, 'v', 'secret')).toBe(bar);
  });

  it('с легендой — одно значение; предел значений по виду', () => {
    const lg = ddSetWell(idx, ddAddValue(idx, bar), 'lg', 'month');
    expect(lg.v).toHaveLength(1);
    expect(dashValuesMax(lg)).toBe(1);
    expect(ddAddValue(idx, lg)).toBe(lg);
    expect(dashValuesMax(ddNewItem(idx, 'card', 0, 'c'))).toBe(1);
    expect(dashValuesMax(ddNewItem(idx, 'table', 0, 't'))).toBe(6);
  });

  it('ось по дате получает уровень «месяц», по тексту — без уровня', () => {
    expect(ddSetWell(idx, bar, 'ax', 'month')).toMatchObject({ ax: 'month', lv: 'm' });
    expect(ddSetWell(idx, bar, 'ax', 'name').lv).toBeUndefined();
    expect(ddSetWell(idx, bar, 'ax', '').ax).toBeNull();
    expect(
      ddSetWell(idx, ddNewItem(idx, 'kpi', 0, 'k'), 'goal', '1 500,5'.replace(' ', '')).goal,
    ).toBe(1500.5);
  });

  it('сумма у текста — «Количество разных» и предупреждение; поле пусто — «Количество строк»', () => {
    const text = ddSetValueField(idx, bar, 0, 'name');
    expect(text.v![0]).toEqual({ f: 'name', a: 'dcount' });
    const sum = ddSetValueAgg(idx, text, 0, 'sum');
    expect(sum).toMatchObject({ measureOnly: true, item: { v: [{ f: 'name', a: 'dcount' }] } });
    expect(ddSetValueField(idx, bar, 0, '').v![0]).toEqual({ f: '', a: 'count' });
    expect(ddSetValueAgg(idx, bar, 0, 'avg')).toMatchObject({
      measureOnly: false,
      item: { v: [{ f: 'fee', a: 'avg' }] },
    });
  });
});

describe('страницы и удаление (прототип `data-ddpx`, `data-ddx`)', () => {
  it('удалить элемент — с его фильтрами; удалить страницу — с фильтрами страницы и её элементов; последнюю — нельзя', () => {
    const one = ddAddKind(empty(), 0, null, idx, 'col');
    const two = ddAddPage(one.dash, 'Страница 2');
    const p2 = two.pages[1]!;
    const withItem = ddAddKind(two, 1, null, idx, 'pie');
    const itemId = withItem.cur;
    const dash: Dash = {
      ...withItem.dash,
      flt: [
        { id: 'f1', it: one.cur, f: 'name', op: 'in', v: ['А'] },
        { id: 'f2', pg: p2.id, f: 'name', op: 'in', v: ['Б'] },
        { id: 'f3', it: itemId, f: 'name', op: 'in', v: ['В'] },
        { id: 'f4', f: 'name', op: 'in', v: ['Г'] },
      ],
    } as Dash;
    expect(ddRemoveItem(dash, 0, one.cur).flt!.map((f) => f.id)).toEqual(['f2', 'f3', 'f4']);
    const left = ddRemovePage(dash, 1);
    expect(left.pages).toHaveLength(1);
    expect(left.flt!.map((f) => f.id)).toEqual(['f1', 'f4']);
    expect(ddRemovePage(left, 0)).toBe(left);
    expect(ddSame(dash, structuredClone(dash))).toBe(true);
    expect(ddSame(dash, left)).toBe(false);
  });
});
