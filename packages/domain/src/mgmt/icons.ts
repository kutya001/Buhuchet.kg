/*
 * Значок вида денег — один на весь «Учёт» (замечания 02.01.2027, Х4; прототип v229 `MA_ICO`, `maIco`). Ключ
 * значка: `fee`, `svc`, `proj`, `inc`, `tr`, `own+`…, у расхода — `exp:<код готовой статьи>`; у своей статьи
 * фирмы кода нет — `exp:`. Рисунок выбирает экран.
 */

import { FIRM_CATEGORIES } from './constants';

/** Статьи фирмы: в записях статья хранится номером. */
export interface IconCategory {
  code: string | null;
  name: string;
}
export type IconCategories = readonly (IconCategory & { id: string })[];

/**
 * Значок статьи. Код в базе есть только у служебных статей и «Банка»; готовую статью фирмы («Аренда»)
 * узнаём по названию, своя и переименованная — общий значок.
 */
export const categoryIcon = (c: IconCategory | undefined): string =>
  `exp:${c?.code ?? FIRM_CATEGORIES.find((x) => x.name === c?.name)?.code ?? ''}`;

/** Ключ значка по группе записи: `exp:<id>` (движение денег), `cat:<id>` и `mv:<вид>` (календарь), остальное — как есть. */
export function firmIcon(categories: IconCategories, group: string): string {
  if (group.startsWith('mv:')) return group.slice(3);
  if (group.startsWith('exp:') || group.startsWith('cat:')) {
    const id = group.slice(4);
    return categoryIcon(categories.find((c) => c.id === id));
  }
  return group;
}
