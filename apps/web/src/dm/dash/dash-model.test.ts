import {
  DASH_KEY_FALSE,
  DASH_KEY_TRUE,
  formatSom,
  type Dash,
  type DashCol,
  type DashItem,
  type DashView,
  type Translate,
} from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { piePartsOf, treeLayout } from './dash-charts';
import {
  ddAddFilter,
  ddFilterCount,
  ddFormat,
  ddHasExcel,
  ddHasPrint,
  ddItemMenu,
  ddLabel,
  ddRemoveFilter,
  type DdGroup,
} from './dash-model';

/*
 * Просмотр дашборда (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 2; этап 1;
 * прототип v207 `vitrina-dash.js`): подписи и числа как в прототипе, фильтры, доли круговой и раскладка
 * древовидной карты.
 */

/** Ключ словаря с параметрами — чтобы видеть, что подставлено. */
const t = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}${JSON.stringify(params)}` : key) as Translate;

const col = (code: string, type: DashCol['type']): DashCol => ({ code, name: code, type });

describe('подписи ключей (прототип `ddLbl`)', () => {
  it('пусто, галочка, деньги в сомах', () => {
    expect(ddLabel(t, '', col('a', 'text'))).toBe('dm.dd.blank');
    expect(ddLabel(t, DASH_KEY_TRUE, col('b', 'bool'))).toBe('dm.dd.yes');
    expect(ddLabel(t, DASH_KEY_FALSE, col('b', 'bool'))).toBe('dm.dd.no');
    expect(ddLabel(t, '125050', col('m', 'money'))).toBe(formatSom(125050, 'auto'));
    expect(ddLabel(t, 'Альфа', null)).toBe('Альфа');
  });

  it('дата по уровню: год, квартал, месяц полностью и коротко, день', () => {
    const d = col('d', 'date');
    expect(ddLabel(t, '2026', d, 'y')).toBe('2026');
    expect(ddLabel(t, '2026-Q4', d, 'q')).toBe('dm.dd.quarter{"q":"4","y":"2026"}');
    expect(ddLabel(t, '2026-12', d, 'm')).toBe('Декабрь 2026');
    expect(ddLabel(t, '2026-12', d, 'm', true)).toBe('дек 26');
    expect(ddLabel(t, '2026-12-11', d, 'd')).toBe('11.12.2026');
    expect(ddLabel(t, '2026-12-11', d, 'd', true)).toBe('11.12');
  });
});

describe('числа (прототип `ddFmt`)', () => {
  it('нет значения — тире; доля — с запятой и знаком процента', () => {
    expect(ddFormat(t, null, 'n')).toBe('—');
    expect(ddFormat(t, Number.NaN, 'n')).toBe('—');
    expect(ddFormat(t, 12.46, 'pct')).toBe('12,5 %');
  });

  it('деньги — тыйыны, на экране сомы; коротко — тысячи и миллионы', () => {
    expect(ddFormat(t, 125050, 'money')).toBe(formatSom(125050, 'auto'));
    expect(ddFormat(t, 3, 'n')).toBe(formatSom(300, 'auto'));
    expect(ddFormat(t, 35_400, 'n', true)).toBe('dm.dd.thousand{"v":"35"}');
    expect(ddFormat(t, 1_250_000, 'n', true)).toBe('dm.dd.mln{"v":"1,3"}');
    expect(ddFormat(t, 125_000_000, 'money', true)).toBe('dm.dd.mln{"v":"1,3"}');
    expect(ddFormat(t, 9_999, 'n', true)).toBe(formatSom(999_900, 'auto'));
  });
});

describe('фильтры (прототип `ddFltForm`, `nF`)', () => {
  const dash: Dash = { pages: [{ id: 'p1', n: 'Страница', items: [] }], flt: [] };

  it('«равно» по тому же полю добавляет значение, другое условие — заменяет', () => {
    const one = ddAddFilter(dash, { id: 'f1', lv: 'd', f: 'name', op: 'in', v: ['Альфа'] });
    const two = ddAddFilter(one, { id: 'f2', lv: 'd', f: 'name', op: 'in', v: ['Бета', 'Альфа'] });
    expect(two.flt).toEqual([{ id: 'f1', lv: 'd', f: 'name', op: 'in', v: ['Альфа', 'Бета'] }]);
    const gt = ddAddFilter(two, { id: 'f3', lv: 'd', f: 'fee', op: 'gt', v: 100 });
    const gt2 = ddAddFilter(gt, { id: 'f4', lv: 'd', f: 'fee', op: 'gt', v: 500 });
    expect(gt2.flt.map((f) => [f.f, f.v])).toEqual([
      ['name', ['Альфа', 'Бета']],
      ['fee', 500],
    ]);
    // Фильтр страницы — свой у каждой страницы.
    const pg = ddAddFilter(gt2, { id: 'f5', lv: 'p', pg: 'p2', f: 'fee', op: 'gt', v: 1 });
    expect(pg.flt).toHaveLength(3);
    expect(ddRemoveFilter(pg, 0).flt.map((f) => f.id)).toEqual(['f3', 'f5']);
    expect(dash.flt).toEqual([]);
  });

  it('число на кнопке «Фильтры»: фильтры, заданные срезы и закреплённый контрагент', () => {
    const view: DashView = {
      dash: { ...dash, flt: [{ lv: 'd', f: 'name', op: 'in', v: ['Альфа'] }] },
      page: 0,
      slicers: { s1: { in: ['x'] }, s2: { in: [], q: '' }, s3: undefined },
      sel: null,
      sorts: {},
    };
    expect(ddFilterCount(view, false)).toBe(2);
    expect(ddFilterCount(view, true)).toBe(3);
  });
});

describe('круговая и древовидная карта', () => {
  const group = (vals: number[]): DdGroup => {
    const ks = vals.map((_, i) => `k${i}`);
    return {
      ks,
      axis: null,
      lv: null,
      ser: [{ key: null, ci: 0, name: 'v', ty: 'n', vals }],
      tot: vals,
      lab: ks,
      full: ks.map((k) => `Подпись ${k}`),
    };
  };

  it('7 крупнейших и «Прочие»; цвета без повторов, по порядку во всех строках', () => {
    const g = group([5, 90, 0, 30, 1, 2, 3, 4, 70, 6]);
    const parts = piePartsOf(g, 'Прочие', g.ks);
    expect(parts.map((p) => p.k)).toEqual(['k1', 'k8', 'k3', 'k9', 'k0', 'k7', 'k6', null]);
    expect(parts.at(-1)).toMatchObject({ l: 'Прочие', v: 3, c: -1 });
    const colors = parts.filter((p) => p.c >= 0).map((p) => p.c);
    expect(new Set(colors).size).toBe(colors.length);
    expect(piePartsOf(group([0, 0]), 'Прочие', [])).toEqual([]);
  });

  it('карта: только положительные, не больше 40, площади по величине и вместе — весь прямоугольник', () => {
    const items = Array.from({ length: 45 }, (_, i) => ({ k: `k${i}`, l: `k${i}`, v: i }));
    const cells = treeLayout(items, 300, 200);
    expect(cells).toHaveLength(40);
    expect(cells.some((c) => c.k === 'k0')).toBe(false);
    const area = cells.reduce((a, c) => a + c.w * c.h, 0);
    expect(area).toBeCloseTo(300 * 200, 6);
    const total = cells.reduce((a, c) => a + c.v, 0);
    for (const c of cells) expect((c.w * c.h) / (300 * 200)).toBeCloseTo(c.v / total, 6);
  });
});

describe('меню «⋯» элемента и «Печать / PDF» (этап 2; прототип `ddItemMenu`, `xl`, `ddPrint`)', () => {
  const bar = { id: 'b', k: 'bar', x: 0, y: 0, w: 6, h: 4 } as DashItem;
  const card = { id: 'c', k: 'card', x: 0, y: 0, w: 3, h: 3 } as DashItem;
  const ids = (m: ReturnType<typeof ddItemMenu>) => m.map((x) => x.id);

  it('«В Excel» — у сотрудника и Админки; без права — неактивен с причиной; по ссылке и на странице контрагента — нет', () => {
    expect(ids(ddItemMenu(t, card, { mode: 'org', canExport: true }))).toEqual([
      'full',
      'table',
      'xls',
    ]);
    expect(ddItemMenu(t, card, { mode: 'org', canExport: true })[2]).toMatchObject({
      id: 'xls',
      label: 'dm.de.xls',
    });
    expect(ddItemMenu(t, card, { mode: 'org', canExport: true })[2]!.disabled).toBeFalsy();
    expect(ddItemMenu(t, card, { mode: 'org', canExport: false })[2]).toMatchObject({
      id: 'xls',
      disabled: true,
      sub: 'dm.de.xls_no',
    });
    expect(ids(ddItemMenu(t, card, { mode: 'admin', canExport: true }))).toContain('xls');
    // Шаблон «Учёта»: файла элемента нет ни у кого, и причины «нужно право» нет.
    for (const canExport of [true, false])
      expect(ids(ddItemMenu(t, card, { mode: 'org', canExport, itemExcel: false }))).toEqual([
        'full',
        'table',
      ]);
    for (const mode of ['link', 'cp'] as const) {
      expect(ids(ddItemMenu(t, card, { mode, canExport: true }))).toEqual(['full', 'table']);
      expect(ddHasExcel(mode)).toBe(false);
    }
  });

  it('у диаграммы — сортировка после разделителя, у карточки — нет', () => {
    const menu = ddItemMenu(t, bar, { mode: 'link', canExport: false });
    expect(ids(menu)).toEqual(['full', 'table', 'vd', 'va', 'n']);
    expect(menu[2]!.sep).toBe(true);
  });

  it('«Печать / PDF» — везде, кроме блока страницы контрагента', () => {
    expect((['org', 'admin', 'link', 'cp'] as const).map(ddHasPrint)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});
