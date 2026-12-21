import { describe, expect, it } from 'vitest';
import {
  type SiteEditBlock,
  siteAddBlock,
  siteBlockAction,
  siteDropPhoto,
  siteDropZone,
  siteItemNew,
  siteItemRoom,
  siteListMove,
  siteMenuIds,
  siteMenuToggle,
  siteMoveIn,
  siteRowFull,
} from './edit';

const org = { name: 'ОсОО «Тест»', head: null };
let n = 0;
const newId = () => `n${++n}`;
const blk = (id: string, k: string, w = 12, extra: Record<string, unknown> = {}) =>
  ({ id, k, hide: false, w, ...extra }) as SiteEditBlock;
const snap = (...blocks: SiteEditBlock[]) => ({ blocks });
const ids = (s: { blocks: { id: string }[] }) => s.blocks.map((b) => b.id).join(',');
const base = () =>
  snap(
    blk('h', 'head'),
    blk('a', 'about', 12, { title: 'О нас' }),
    blk('s', 'services', 12, { title: 'Услуги' }),
    blk('c', 'contacts', 12, { title: 'Контакты' }),
    blk('f', 'foot'),
  );

describe('правки черновика сайта (прототип site-editor.js)', () => {
  it('поднять и опустить — только между шапкой и подвалом; шапку и подвал не трогать', () => {
    const s = base();
    expect(siteBlockAction(s, 'a', 'up', newId)).toBeNull();
    expect(ids(siteBlockAction(s, 's', 'up', newId)!.snap)).toBe('h,s,a,c,f');
    expect(siteBlockAction(s, 'c', 'down', newId)).toBeNull();
    expect(siteBlockAction(s, 'h', 'del', newId)).toBeNull();
    expect(siteBlockAction(s, 'f', 'hide', newId)).toBeNull();
  });

  it('скрыть, копировать (кроме блоков «по одному»), удалить', () => {
    const s = base();
    expect(siteBlockAction(s, 'a', 'hide', newId)!.snap.blocks[1]).toMatchObject({ hide: true });
    const copy = siteBlockAction(s, 's', 'copy', newId)!;
    expect(copy.snap.blocks).toHaveLength(6);
    expect(copy.sel).not.toBe('s');
    expect(copy.snap.blocks[3]).toMatchObject({ k: 'services', title: 'Услуги' });
    expect(siteBlockAction(s, 'c', 'copy', newId)).toBeNull();
    const del = siteBlockAction(s, 'a', 'del', newId)!;
    expect(ids(del.snap)).toBe('h,s,c,f');
    expect(del.sel).toBeNull();
  });

  it('зона переноса: края — рядом в ряду, верх и низ — перед и после; к шапке — после, к подвалу — перед', () => {
    expect(siteDropZone('about', 0.1, 0.5)).toBe('left');
    expect(siteDropZone('about', 0.9, 0.5)).toBe('right');
    expect(siteDropZone('about', 0.5, 0.2)).toBe('before');
    expect(siteDropZone('about', 0.5, 0.8)).toBe('after');
    expect(siteDropZone('head', 0.1, 0.1)).toBe('after');
    expect(siteDropZone('foot', 0.9, 0.9)).toBe('before');
  });

  it('встать рядом: ширины подгоняются под 12 колонок, в ряду до 4 блоков', () => {
    const s = siteMoveIn(base(), 'c', 's', 'right');
    expect(ids(s)).toBe('h,a,s,c,f');
    // «Услуги» шириной 12 — места нет: оба блока делят ряд поровну.
    expect(s.blocks.find((b) => b.id === 's')).toMatchObject({ w: 6 });
    expect(s.blocks.find((b) => b.id === 'c')).toMatchObject({ w: 6 });
    const four = snap(
      blk('h', 'head'),
      blk('x1', 'about', 3),
      blk('x2', 'adv', 3),
      blk('x3', 'faq', 3),
      blk('x4', 'stats', 3),
      blk('y', 'reviews'),
      blk('f', 'foot'),
    );
    expect(siteRowFull(four, 'x2')).toBe(true);
    expect(siteRowFull(four, 'y')).toBe(false);
    const left = siteMoveIn(base(), 'a', 's', 'left');
    expect(ids(left)).toBe('h,a,s,c,f');
  });

  it('перед и после ряда — не раньше шапки и не позже подвала', () => {
    expect(ids(siteMoveIn(base(), 'c', 'a', 'before'))).toBe('h,c,a,s,f');
    expect(ids(siteMoveIn(base(), 'a', 'c', 'after'))).toBe('h,s,c,a,f');
    expect(ids(siteMoveIn(base(), 'a', 'h', 'before'))).toBe('h,a,s,c,f');
  });

  it('перенос в списке: место между шапкой и подвалом', () => {
    expect(ids(siteListMove(base(), 'c', 1))).toBe('h,c,a,s,f');
    expect(ids(siteListMove(base(), 'a', 9))).toBe('h,s,c,a,f');
    expect(ids(siteListMove(base(), 'a', 0))).toBe('h,a,s,c,f');
  });

  it('«Добавить блок»: после выбранного или перед подвалом; блок «по одному» второй раз не ставится', () => {
    const after = siteAddBlock(base(), 'faq', org, newId, { after: 'a' });
    if (!('snap' in after)) throw new Error('блок не добавлен');
    expect(ids(after.snap).split(',')[2]).toBe(after.id);
    const end = siteAddBlock(base(), 'faq', org, newId);
    if (!('snap' in end)) throw new Error('блок не добавлен');
    expect(end.snap.blocks.at(-2)?.k).toBe('faq');
    expect(siteAddBlock(base(), 'contacts', org, newId)).toEqual({ exists: 'c', hidden: false });
    const hidden = snap(blk('h', 'head'), blk('w', 'write', 12, { hide: true }), blk('f', 'foot'));
    expect(siteAddBlock(hidden, 'write', org, newId)).toEqual({ exists: 'w', hidden: true });
    const row = snap(
      blk('h', 'head'),
      blk('x1', 'about', 3),
      blk('x2', 'adv', 3),
      blk('x3', 'faq', 3),
      blk('x4', 'stats', 3),
      blk('f', 'foot'),
    );
    expect(siteAddBlock(row, 'reviews', org, newId, { tid: 'x1', zone: 'left' })).toEqual({
      rowFull: true,
    });
  });

  it('карточки: новая по виду, до 20 (у «Наших клиентов» до 10)', () => {
    expect(siteItemNew('adv')).toEqual({ t: '', d: '', ic: 'check' });
    expect(siteItemNew('clients')).toEqual({ name: '', d: '', logo: null });
    expect(siteItemNew('map')).toBeNull();
    expect(siteItemRoom({ k: 'clients', items: Array(10).fill({}) })).toBe(false);
    expect(siteItemRoom({ k: 'adv', items: Array(10).fill({}) })).toBe(true);
  });

  it('меню шапки: пока галочки не трогали — первые шесть видимых с заголовком; порядок — как на странице', () => {
    const s = base();
    expect(siteMenuIds(s)).toEqual(['a', 's', 'c']);
    expect(siteMenuToggle(s, 's', false)).toEqual(['a', 'c']);
    const withMids = snap(blk('h', 'head', 12, { mids: ['c'] }), ...base().blocks.slice(1));
    expect(siteMenuToggle(withMids, 'a', true)).toEqual(['a', 'c']);
  });

  it('фото, удалённое с полки, уходит из блоков, карточек, галереи и превью', () => {
    const s = {
      blocks: [
        blk('a', 'about', 12, { photo: 'p1' }),
        blk('g', 'gallery', 12, { photos: ['p1', 'p2'] }),
        blk('t', 'team', 12, { items: [{ name: 'А', photo: 'p1' }] }),
        blk('k', 'clients', 12, { items: [{ name: 'Б', logo: 'p1' }] }),
      ],
      seo: { img: 'p1' },
    };
    const r = siteDropPhoto(s, 'p1') as unknown as {
      blocks: Record<string, unknown>[];
      seo: { img: string | null };
    };
    expect(r.blocks[0]!.photo).toBeNull();
    expect(r.blocks[1]!.photos).toEqual(['p2']);
    expect((r.blocks[2]!.items as { photo: unknown }[])[0]!.photo).toBeNull();
    expect((r.blocks[3]!.items as { logo: unknown }[])[0]!.logo).toBeNull();
    expect(r.seo.img).toBeNull();
  });
});
