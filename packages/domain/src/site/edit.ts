/*
 * Правки черновика в конструкторе (доработки 20.12.2026, сайт П3–П5; прототип v212–v214 site-editor.js:
 * seBlockAct, seAddBlock, seListMove, seDrop, seMoveIn, SE_ITEM_NEW, seMenuIdsHtml). Чистые функции над
 * копией снимка: экран зовёт их и сохраняет результат в черновик. «Шапка» всегда первая, «Подвал» —
 * последний: двигать, копировать и удалять их нельзя; блоки «по одному» второй раз не ставятся.
 */
import {
  SITE_FIXED_BLOCKS,
  SITE_ONE_BLOCKS,
  SITE_ROW_MAX,
  siteBlockWidth,
  siteItemsMax,
  siteRows,
  type SiteBlockKind,
} from './composition';
import { siteBlockNew, type SiteOrgSeed } from './draft';
import { siteMenuCandidates, type SiteBlockLike } from './page';

export type SiteEditBlock = SiteBlockLike & { w?: number };
export interface SiteEditSnap<B extends SiteEditBlock = SiteEditBlock> {
  blocks: B[];
}

const isFixed = (k: SiteBlockKind) => (SITE_FIXED_BLOCKS as readonly string[]).includes(k);
export const siteIsOne = (k: SiteBlockKind) => (SITE_ONE_BLOCKS as readonly string[]).includes(k);

/** Блок «по одному» уже стоит на странице (кроме `except`) — `siteOneHas`. */
export const siteOneHas = (
  snap: SiteEditSnap,
  k: SiteBlockKind,
  except?: string,
): SiteEditBlock | null =>
  siteIsOne(k) ? (snap.blocks.find((b) => b.k === k && b.id !== except) ?? null) : null;

/** Где кончается середина страницы: перед «Подвалом» (или в конце). */
const endOf = (blocks: readonly SiteEditBlock[]) => {
  const foot = blocks.findIndex((b) => b.k === 'foot');
  return foot < 0 ? blocks.length : foot;
};

export type SiteBlockAction = 'up' | 'down' | 'hide' | 'show' | 'copy' | 'del';

/**
 * Действие с блоком (меню «…», правая кнопка, кнопки панели): поднять и опустить — между шапкой и подвалом,
 * скрыть и показать, копировать (не блоки «по одному»), удалить. Ответ — новый снимок и выбранный блок, null —
 * действие недоступно.
 */
export function siteBlockAction<S extends SiteEditSnap>(
  snap: S,
  id: string,
  action: SiteBlockAction,
  newId: () => string,
): { snap: S; sel: string | null } | null {
  const i = snap.blocks.findIndex((b) => b.id === id);
  const b = snap.blocks[i];
  if (!b || isFixed(b.k)) return null;
  const blocks = [...snap.blocks];
  if (action === 'up') {
    if (i <= 1) return null;
    [blocks[i - 1], blocks[i]] = [blocks[i]!, blocks[i - 1]!];
    return { snap: { ...snap, blocks }, sel: id };
  }
  if (action === 'down') {
    if (i >= blocks.length - 2) return null;
    [blocks[i + 1], blocks[i]] = [blocks[i]!, blocks[i + 1]!];
    return { snap: { ...snap, blocks }, sel: id };
  }
  if (action === 'hide' || action === 'show') {
    blocks[i] = { ...b, hide: action === 'hide' };
    return { snap: { ...snap, blocks }, sel: id };
  }
  if (action === 'copy') {
    if (siteIsOne(b.k)) return null;
    const c = { ...structuredClone(b), id: newId() };
    blocks.splice(i + 1, 0, c);
    return { snap: { ...snap, blocks }, sel: c.id };
  }
  blocks.splice(i, 1);
  return { snap: { ...snap, blocks }, sel: null };
}

/** Куда встать при переносе: перед рядом или после ряда, слева или справа от блока в том же ряду. */
export type SiteDropZone = 'before' | 'after' | 'left' | 'right';

/** Зона по месту указателя над блоком (`seDropZone`): края — рядом в ряду, верх и низ — перед и после. */
export function siteDropZone(k: SiteBlockKind, fx: number, fy: number): SiteDropZone {
  if (k === 'head') return 'after';
  if (k === 'foot') return 'before';
  if (fx < 0.22) return 'left';
  if (fx > 0.78) return 'right';
  return fy < 0.5 ? 'before' : 'after';
}

/** В ряду места нет: встать рядом с `tid` нельзя (до 4 блоков в ряду). */
export function siteRowFull(snap: SiteEditSnap, tid: string, except?: string): boolean {
  const blocks = snap.blocks.filter((x) => x.id !== except);
  const row = siteRows(blocks).find((r) => r.blocks.some((x) => x.id === tid));
  return !!row && row.blocks.length + 1 > SITE_ROW_MAX;
}

/**
 * Перенос блока `id` к блоку `tid` (`seMoveIn`): слева или справа — в тот же ряд, ширины подгоняются под 12
 * колонок; перед или после — перед рядом или после ряда, между шапкой и подвалом.
 */
export function siteMoveIn<S extends SiteEditSnap>(
  snap: S,
  id: string,
  tid: string,
  zone: SiteDropZone,
): S {
  const moving = snap.blocks.find((x) => x.id === id);
  const rest = snap.blocks.filter((x) => x.id !== id).map((x) => ({ ...x }));
  const t = rest.find((x) => x.id === tid);
  if (!moving || !t || isFixed(moving.k)) return snap;
  const b = { ...moving };
  const row = siteRows(rest).find((r) => r.blocks.includes(t))!.blocks;
  if (zone === 'left' || zone === 'right') {
    const sum = row.reduce((a, x) => a + siteBlockWidth(x), 0);
    let bw = siteBlockWidth(b);
    if (sum + bw > 12) {
      if (12 - sum >= 3) bw = 12 - sum;
      else {
        const each = Math.floor(12 / (row.length + 1));
        for (const x of row) x.w = each;
        bw = 12 - each * row.length;
      }
    }
    b.w = bw;
    rest.splice(rest.indexOf(t) + (zone === 'right' ? 1 : 0), 0, b);
  } else {
    let i = zone === 'before' ? rest.indexOf(row[0]!) : rest.indexOf(row[row.length - 1]!) + 1;
    i = Math.max(1, Math.min(rest.length - 1, i));
    rest.splice(i, 0, b);
  }
  return { ...snap, blocks: rest };
}

/** Перенос в списке слева (`seListMove`): блок встаёт на место `at`, между шапкой и подвалом. */
export function siteListMove<S extends SiteEditSnap>(snap: S, id: string, at: number): S {
  const i = snap.blocks.findIndex((b) => b.id === id);
  const b = snap.blocks[i];
  if (!b || isFixed(b.k)) return snap;
  const blocks = [...snap.blocks];
  blocks.splice(i, 1);
  let to = at > i ? at - 1 : at;
  to = Math.max(1, Math.min(endOf(blocks), to));
  blocks.splice(to, 0, b);
  return { ...snap, blocks };
}

/**
 * «Добавить блок» (`seAddBlock`): после выбранного блока (или перед подвалом), на место `at` в списке или к блоку
 * на странице. Блок «по одному», который уже есть, не добавляется: `exists` — его номер (скрытый — показать).
 */
export function siteAddBlock<S extends SiteEditSnap>(
  snap: S,
  k: SiteBlockKind,
  org: SiteOrgSeed,
  newId: () => string,
  place: { after?: string | null; at?: number; tid?: string; zone?: SiteDropZone } = {},
): { snap: S; id: string } | { exists: string; hidden: boolean } | { rowFull: true } {
  const dup = siteOneHas(snap, k);
  if (dup) return { exists: dup.id, hidden: dup.hide };
  if (
    place.tid &&
    (place.zone === 'left' || place.zone === 'right') &&
    siteRowFull(snap, place.tid)
  ) {
    return { rowFull: true };
  }
  const nb = siteBlockNew(k, org, newId) as unknown as SiteEditBlock;
  const blocks = [...snap.blocks];
  const end = endOf(blocks);
  const sel = place.after ? blocks.findIndex((b) => b.id === place.after) : -1;
  let i = place.at ?? (sel >= 0 && blocks[sel]!.k !== 'foot' ? sel + 1 : end);
  i = Math.max(1, Math.min(end, i));
  blocks.splice(i, 0, nb);
  let next = { ...snap, blocks };
  if (place.tid && place.zone) next = siteMoveIn(next, nb.id, place.tid, place.zone);
  return { snap: next, id: nb.id };
}

/** Новая карточка списка блока (`SE_ITEM_NEW`). */
export function siteItemNew(k: SiteBlockKind): Record<string, unknown> | null {
  switch (k) {
    case 'adv':
      return { t: '', d: '', ic: 'check' };
    case 'stats':
      return { n: '', t: '', ic: '' };
    case 'reviews':
      return { name: '', text: '' };
    case 'faq':
      return { q: '', a: '' };
    case 'services':
      return { name: '', desc: '', price: '', ic: '' };
    case 'prices':
      return { name: '', price: '' };
    case 'team':
      return { name: '', role: '', photo: null };
    case 'clients':
      return { name: '', d: '', logo: null };
    default:
      return null;
  }
}

/** Можно ли добавить ещё карточку в блок (до 20, у «Наших клиентов» — до 10). */
export const siteItemRoom = (b: { k: SiteBlockKind; items?: unknown[] }): boolean =>
  (b.items?.length ?? 0) < siteItemsMax(b.k);

/** Отмеченные в меню шапки блоки: пока галочки не трогали — первые шесть видимых с заголовком. */
export function siteMenuIds(snap: SiteEditSnap): string[] {
  const head = snap.blocks.find((b) => b.k === 'head');
  const all = siteMenuCandidates(snap);
  return Array.isArray(head?.mids)
    ? (head.mids as string[])
    : all
        .filter((b) => !b.hide)
        .slice(0, 6)
        .map((b) => b.id);
}

/** Отметить или снять блок в меню шапки: порядок — как блоки на странице. */
export function siteMenuToggle(snap: SiteEditSnap, id: string, on: boolean): string[] {
  const all = siteMenuCandidates(snap).map((b) => b.id);
  const cur = new Set(siteMenuIds(snap));
  if (on) cur.add(id);
  else cur.delete(id);
  return all.filter((x) => cur.has(x));
}

/** Убрать фото со всех мест черновика (удалено с полки): блоки, карточки, галерея, превью поиска. */
export function siteDropPhoto<S extends SiteEditSnap & { seo?: { img?: string | null } }>(
  snap: S,
  photoId: string,
): S {
  const blocks = snap.blocks.map((b) => {
    const x: Record<string, unknown> = { ...b };
    if (x.photo === photoId) x.photo = null;
    if (Array.isArray(x.photos)) x.photos = (x.photos as string[]).filter((p) => p !== photoId);
    if (Array.isArray(x.items)) {
      x.items = (x.items as Record<string, unknown>[]).map((it) => ({
        ...it,
        ...(it.photo === photoId ? { photo: null } : {}),
        ...(it.logo === photoId ? { logo: null } : {}),
      }));
    }
    return x as typeof b;
  });
  const seo = snap.seo && snap.seo.img === photoId ? { ...snap.seo, img: null } : snap.seo;
  return { ...snap, blocks, ...(seo ? { seo } : {}) };
}
