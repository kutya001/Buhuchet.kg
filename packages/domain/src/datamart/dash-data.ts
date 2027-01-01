import type { Dash, DashItem, DashValue } from './dash';
import { DASH_GRID_COLUMNS, dashUsedFields } from './dash';

/*
 * Данные для дашборда (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 1,
 * пункты 3 и 7; блок 8, пункты 5–6; этап 0): шаблон выполняется один раз, результат 5 минут лежит в
 * «общей памяти» (таблица базы: на Vercel у процессов общей памяти нет), большой ответ идёт частями —
 * каждая не больше предела ответа сервера (на Vercel — 4,5 МБ).
 */

/** Сколько живёт результат в общей памяти (блок 1, пункт 3): 5 минут. */
export const DASH_CACHE_SECONDS = 300;

/** Часть ответа — не больше 3 МБ текста JSON (UTF-8): с запасом до предела ответа 4,5 МБ. */
export const DASH_PART_BYTES = 3_000_000;

/** Длина строки в UTF-8, байт. */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      // Суррогатная пара — один знак в 4 байта.
      n += 4;
      i += 1;
    } else n += 3;
  }
  return n;
}

/**
 * Разбить строки результата на части: каждая часть — текст JSON-массива строк не длиннее `maxBytes`
 * (одна строка длиннее предела — своей частью). Пустой результат — одна пустая часть.
 */
export function dashParts(rows: readonly unknown[], maxBytes = DASH_PART_BYTES): string[] {
  const parts: string[] = [];
  let cur: string[] = [];
  let size = 2;
  for (const row of rows) {
    const s = JSON.stringify(row);
    const add = utf8Bytes(s) + (cur.length ? 1 : 0);
    if (cur.length && size + add > maxBytes) {
      parts.push(`[${cur.join(',')}]`);
      cur = [];
      size = 2;
    }
    size += utf8Bytes(s) + (cur.length ? 1 : 0);
    cur.push(s);
  }
  parts.push(`[${cur.join(',')}]`);
  return parts;
}

/**
 * Столбцы, которые уходят браузеру по ссылке (блок 8, пункт 6): только поля, которые есть на дашборде, в
 * порядке шаблона; лишние столбцы шаблона не уходят.
 */
export function dashLinkColumns<C extends { code: string }>(
  dash: Dash,
  columns: readonly C[],
): C[] {
  const used = dashUsedFields(dash);
  return columns.filter((c) => used.has(c.code));
}

/** Значение в деньгах: сумма, среднее, минимум или максимум поля вида «деньги» (доля и количество — нет). */
function moneyValue(x: DashValue | undefined, type: (code: string) => string | undefined): boolean {
  return !!x && ['sum', 'avg', 'min', 'max'].includes(x.a) && type(x.f) === 'money';
}

/**
 * Пороги готовых дашбордов прототипа — в сомах (refDB `rule.gt`, `goal`, условия «больше» и «меньше»
 * фильтров), а данные продукта — в тыйынах (как отдаёт база, «Вывод» показывает «1 250,50»): при наполнении
 * пороги денег умножаются на 100. Остальное — как есть.
 */
export function dashSomToTyiyn(
  dash: Dash,
  columns: readonly { code: string; type: string }[],
): Dash {
  const types = new Map(columns.map((c) => [c.code, c.type]));
  const type = (code: string) => types.get(code);
  const item = (it: DashItem): DashItem => {
    const out: DashItem = { ...it };
    if (it.rule && typeof it.rule.gt === 'number' && moneyValue(it.v?.[it.rule.v], type)) {
      out.rule = { ...it.rule, gt: Math.round(it.rule.gt * 100) };
    }
    if (typeof it.goal === 'number' && moneyValue(it.v?.[0], type)) {
      out.goal = Math.round(it.goal * 100);
    }
    return out;
  };
  return {
    ...dash,
    pages: dash.pages.map((pg) => ({ ...pg, items: pg.items.map(item) })),
    flt: (dash.flt ?? []).map((f) =>
      f.f &&
      type(f.f) === 'money' &&
      ['ge', 'le', 'gt', 'lt'].includes(f.op) &&
      f.v !== null &&
      f.v !== '' &&
      !Array.isArray(f.v) &&
      Number.isFinite(Number(f.v))
        ? { ...f, v: Math.round(Number(f.v) * 100) }
        : f,
    ),
  };
}

/**
 * Дашборд без полей, которых человеку не видно (шаблон «Учёта» без «Видеть зарплату всех»): закрытое
 * значение уходит из элемента, а элемент без значений, оси или поля среза — с дашборда; сосед по ряду
 * встаёт на его место.
 */
export function dashWithOnly(dash: Dash, codes: ReadonlySet<string>): Dash {
  if ([...dashUsedFields(dash)].every((f) => codes.has(f))) return dash;
  const has = (f: string | null | undefined) => !f || codes.has(f);
  const fits = (it: DashItem): DashItem | null => {
    if (![it.ax, it.ax2, it.lg, it.f].every(has)) return null;
    const v = it.v?.filter((x) => x.a === 'count' || codes.has(x.f));
    if (it.v?.length && !v?.length) return null;
    if (it.rows?.length && !it.rows.some((f) => codes.has(f))) return null;
    return {
      ...it,
      ...(v ? { v } : {}),
      ...(it.rows ? { rows: it.rows.filter((f) => codes.has(f)) } : {}),
    };
  };
  const shown = new Set(dash.pages.flatMap((pg) => pg.items.filter(fits).map((it) => it.id)));
  return {
    pages: dash.pages.map((pg) => {
      const kept = pg.items.flatMap((it) => fits(it) ?? []);
      const beside = (a: DashItem, list: readonly DashItem[]) =>
        list.filter((b) => b.id !== a.id && b.y < a.y + a.h && a.y < b.y + b.h).length;
      return {
        ...pg,
        items: kept.map((it) =>
          beside(it, pg.items) && !beside(it, kept) ? { ...it, x: 0, w: DASH_GRID_COLUMNS } : it,
        ),
      };
    }),
    flt: (dash.flt ?? []).filter((f) => has(f.f) && (!f.it || shown.has(f.it))),
  };
}
