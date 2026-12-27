import { AI_PAGE_SIZE, aiAdminAccessOf, aiHidePersonal, formatMomentRu } from '@buhuchet/domain';
import { z } from 'zod';
import type { AiToolAnswer, AiToolContext, Tr } from '../tool';
import { pageArg, pageNote } from './common';

/*
 * Общее у инструментов ИИ администратора (доработки 25.12.2026, П12; прототип v221 `admin/ai-admin.js`):
 * список Админки страницей по 50 строк со ссылкой на экран. Читают те же методы `/admin/…`, что и экраны,
 * поэтому подпись столбца берётся из словаря этих экранов.
 */

export const page = pageArg;
export const searchArg = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .optional()
  .describe('Что найти: часть названия, ИНН или слова');
export const idArg = (what: string) => z.uuid().describe(what);

export const moment = (iso: string | null) => (iso ? formatMomentRu(new Date(iso)) : '—');
export const dash = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : String(v);

type Viewer = Pick<AiToolContext, 'caller' | 't'>;
/** Открыт ли раздел «Телефоны и почта» (версия 226; прототип `aiaPii`). */
export const seesContacts = ({ caller }: Pick<AiToolContext, 'caller'>) =>
  aiAdminAccessOf(caller.platformAccess, 'pii').read;
/** Чужой текст: раздел закрыт — телефоны, почта и имена в Telegram скрыты (прототип `aiaSee`). */
export const visible = (ctx: Viewer) => (text: string) =>
  seesContacts(ctx) ? text : aiHidePersonal(text, ctx.t('ai.hidden'));
/** Сам телефон, почта, адрес или имя в Telegram: раздел закрыт — «скрыто», пусто — прочерк. */
export const contact = (ctx: Viewer, value: string | null | undefined) =>
  value ? (seesContacts(ctx) ? value : ctx.t('ai.hidden')) : '—';

const MB = 1024 * 1024;
/** «1,2 ГБ», «340 МБ». */
export function size(bytes: number, t: Tr): string {
  const gb = bytes >= 1024 * MB;
  const n = Math.round((bytes / (gb ? 1024 * MB : MB)) * 10) / 10;
  return t(gb ? 'ai.adm.gb' : 'ai.adm.mb', { n: String(n).replace('.', ',') });
}

/** Запрос страницы: постоянный размер, поиск и фильтры, как у экрана. */
export const listQuery = (p: {
  page: number;
  q?: string | undefined;
  sort?: string;
  filters?: Record<string, unknown>;
}) => ({
  page: p.page,
  size: AI_PAGE_SIZE,
  q: p.q,
  sort: p.sort,
  filters: p.filters && JSON.stringify(p.filters),
});

/** Условия запроса словами: поиск и страница. */
export const describeList = (a: { q?: string | undefined; page?: number }, t: Tr) =>
  [
    a.q ? t('ai.args.q', { слова: a.q }) : t('ai.args.all'),
    (a.page ?? 1) > 1 ? t('ai.args.page', { n: a.page ?? 1 }) : '',
  ]
    .filter(Boolean)
    .join(', ');

export function table<T>(
  t: Tr,
  list: { total: number; page: number; items: readonly T[] },
  spec: {
    found: string;
    none: string;
    head: readonly string[];
    row: (x: T) => string[];
    link?: (x: T) => string | null;
    note?: string;
    links: NonNullable<AiToolAnswer['links']>;
  },
): AiToolAnswer {
  if (!list.total) return { answer: { t: spec.none }, rows: 0, links: spec.links };
  const more = pageNote(list, t).x;
  const x = [more, spec.note].filter(Boolean).join(' ');
  return {
    answer: {
      t: spec.found,
      head: [...spec.head],
      rows: list.items.map(spec.row),
      ...(x && { x }),
    },
    rows: list.items.length,
    ...(spec.link && { rowLinks: list.items.map(spec.link) }),
    links: spec.links,
  };
}
