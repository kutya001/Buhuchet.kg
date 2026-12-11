import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DashBody, DmDashViewInput } from './datamart-dash';

/*
 * Схема дашборда с браузера (доработки 11.12.2026: дашборды, блоки 2 и 3; этап 2): каждый дашборд
 * прототипа (`spec/data/refDB.json`, `dmTemplates[].dash`) проходит её как есть — иначе «Готово» в своём
 * представлении и «Опубликовать» в Админке ответили бы 400 на вид по умолчанию без правок.
 */

interface RefTemplate {
  code: string;
  dash?: unknown;
}

const ref = JSON.parse(
  readFileSync(new URL('../../../spec/data/refDB.json', import.meta.url), 'utf8'),
) as { dmTemplates: RefTemplate[] };

describe('DashBody', () => {
  const withDash = ref.dmTemplates.filter((t) => t.dash);

  it('в прототипе есть дашборды', () => {
    expect(withDash.length).toBeGreaterThan(0);
  });

  it.each(withDash.map((t) => [t.code, t.dash] as const))(
    'дашборд %s проходит схему',
    (_, dash) => {
      const r = DashBody.safeParse(dash);
      expect(r.success ? null : r.error.issues).toBeNull();
    },
  );

  it('значение «Количество строк» — без поля', () => {
    const body = {
      pages: [
        {
          id: 'p1',
          n: 'Страница 1',
          items: [{ id: 'i1', k: 'card', x: 0, y: 0, w: 3, h: 3, v: [{ f: '', a: 'count' }] }],
        },
      ],
      flt: [],
    };
    expect(DashBody.safeParse(body).success).toBe(true);
  });

  it('элемент вне сетки и лишние страницы — отказ', () => {
    const item = { id: 'i1', k: 'card', x: 12, y: 0, w: 3, h: 3 };
    expect(DashBody.safeParse({ pages: [{ id: 'p1', n: 'a', items: [item] }] }).success).toBe(
      false,
    );
    const pages = Array.from({ length: 11 }, (_, i) => ({ id: `p${i}`, n: 'a', items: [] }));
    expect(DashBody.safeParse({ pages }).success).toBe(false);
  });

  it('дашборд больше предела — отказ', () => {
    const ttl = 'а'.repeat(120);
    const items = Array.from({ length: 60 }, (_, i) => ({
      id: `i${i}`,
      k: 'table',
      x: 0,
      y: i,
      w: 12,
      h: 2,
      ttl,
      rows: Array.from({ length: 40 }, () => 'x'.repeat(60)),
    }));
    const pages = [1, 2, 3, 4].map((n) => ({
      id: `p${n}`,
      n: 'a',
      items: items.map((x) => ({ ...x, id: `${x.id}p${n}` })),
    }));
    expect(DashBody.safeParse({ pages: pages.slice(0, 1) }).success).toBe(true);
    expect(DashBody.safeParse({ pages }).success).toBe(false);
  });

  it('код шаблона и номер версии обязательны', () => {
    const body = { pages: [{ id: 'p1', n: 'a', items: [] }], flt: [] };
    expect(DmDashViewInput.safeParse({ code: 'dt01', body, number: 1 }).success).toBe(true);
    expect(DmDashViewInput.safeParse({ code: 'dt01', body, number: 0 }).success).toBe(false);
    expect(DmDashViewInput.safeParse({ code: '../x', body, number: 1 }).success).toBe(false);
  });
});
