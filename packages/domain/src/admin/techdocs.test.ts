import { describe, expect, it } from 'vitest';
import { kbArticleLearn, kbLearnSteps } from '../kb/events';
import type { KbStepDef } from '../kb/catalog';
import { ADMIN_MENU_MODULES, MENU_MODULES } from '../org/modules';
import {
  TDOC_COLUMNS,
  TDOC_FN_NAME,
  TDOC_GROUP,
  TDOC_LISTS,
  TDOC_MODULES,
  TDOC_NAME,
  TDOC_SORT,
  isTdocList,
  isTdocTab,
  tdocFirstSentence,
  tdocFnKey,
  tdocModuleArticle,
  tdocModuleKey,
  tdocModuleMethod,
  tdocModuleOf,
  tdocModuleTz,
  tdocModuleVideo,
} from './techdocs';

// «Документация платформы» (доработки 29.11.2026, блоки 1–5; прототип v170 admin/techdocs-db.js).

describe('вкладки, списки и имена', () => {
  it('семь вкладок по порядку прототипа, прежняя «db» — не вкладка', () => {
    expect(['about', 'mods', 'tables', 'erd', 'enums', 'base', 'api'].every(isTdocTab)).toBe(true);
    expect(isTdocTab('db')).toBe(false);
    expect(TDOC_LISTS.every(isTdocList)).toBe(true);
    expect(isTdocList('users')).toBe(false);
  });

  it('имя из сообщения рамки — только как у таблицы или функции', () => {
    expect(TDOC_NAME.test('contractors')).toBe(true);
    expect(TDOC_NAME.test('Robert"); drop')).toBe(false);
    expect(TDOC_NAME.test('a'.repeat(64))).toBe(false);
    expect(TDOC_FN_NAME.test('app.org_ids')).toBe(true);
    expect(TDOC_FN_NAME.test('app.x(<b>)')).toBe(false);
  });

  it('ключ функции — без скобок и схемы app.', () => {
    expect(tdocFnKey('app.current_org_id()')).toBe('current_org_id');
    expect(tdocFnKey('app.admin_set(uuid, int)')).toBe('admin_set');
    expect(tdocFnKey('dm.begin_org')).toBe('dm.begin_org');
  });

  it('первая фраза — не короче 20 знаков', () => {
    expect(tdocFirstSentence('Клиенты фирмы. Каждый закреплён за сотрудником.')).toBe(
      'Клиенты фирмы. Каждый закреплён за сотрудником.',
    );
    expect(tdocFirstSentence('Клиенты бухгалтерской фирмы. Каждый закреплён.')).toBe(
      'Клиенты бухгалтерской фирмы.',
    );
    expect(tdocFirstSentence('  много\n  пробелов  ')).toBe('много пробелов');
    expect(tdocFirstSentence(null)).toBe('');
  });

  it('у каждого списка — сортировка и группы только по своим столбцам', () => {
    for (const list of TDOC_LISTS) {
      const keys = new Set(TDOC_COLUMNS[list].map((c) => c.key));
      const sort = TDOC_SORT[list];
      if (sort) expect(keys.has(sort.key), list).toBe(true);
      for (const g of TDOC_GROUP[list]) expect(keys.has(g), list).toBe(true);
      expect(keys.size, list).toBe(TDOC_COLUMNS[list].length);
    }
  });
});

describe('модули', () => {
  it('все модули программы, затем Админки — как в меню', () => {
    expect(TDOC_MODULES.map(tdocModuleKey)).toEqual([
      ...MENU_MODULES.map((m) => `biz.${m.id}`),
      ...ADMIN_MENU_MODULES.map((id) => `adm.${id}`),
    ]);
    expect(tdocModuleOf('adm.tdocs')).toMatchObject({ tabs: 7, permission: null });
    expect(tdocModuleOf('biz.cps')).toMatchObject({ permission: 'cpView' });
    expect(tdocModuleOf('biz.nothing')).toBeNull();
  });

  it('методы модуля — по разделу и началу адреса (прототип TD_MOD_API)', () => {
    const cps = tdocModuleOf('biz.cps')!;
    expect(tdocModuleMethod(cps, { sec: 'contractors', p: '/contractors' })).toBe(true);
    expect(tdocModuleMethod(cps, { sec: 'contractors', p: '/admin/contractors' })).toBe(false);
    expect(tdocModuleMethod(cps, { sec: 'fees', p: '/contractors/{id}/fees' })).toBe(true);
    const kb = tdocModuleOf('biz.kb')!;
    expect(tdocModuleMethod(kb, { sec: 'news', p: '/news/unread' })).toBe(true);
    const orgs = tdocModuleOf('adm.orgs')!;
    expect(tdocModuleMethod(orgs, { sec: 'admin', p: '/leads/submit' })).toBe(true);
    expect(tdocModuleMethod(orgs, { sec: 'admin', p: '/admin/users' })).toBe(false);
    expect(tdocModuleMethod({ mode: 'adm', id: 'nothing' }, { sec: 'admin', p: '/admin' })).toBe(
      false,
    );
  });

  it('раздел ТЗ модуля (прототип tdTzOf)', () => {
    expect(tdocModuleTz({ mode: 'biz', id: 'cps' })).toBe(
      'Функционал Бизнес → Модуль «Контрагенты»',
    );
    expect(tdocModuleTz({ mode: 'adm', id: 'l10n' })).toBe('Админка → Модуль «Локализация»');
    expect(tdocModuleTz({ mode: 'adm', id: 'kb' })).toBe(
      'Функционал Бизнес → Модуль «База знаний»',
    );
    expect(tdocModuleTz({ mode: 'adm', id: 'reqs' })).toMatch(/^Доработки 28\.11\.2026/);
    expect(tdocModuleTz({ mode: 'adm', id: 'nothing' })).toBe('');
  });

  it('статья модуля — включённая, для всех или его режима', () => {
    const arts = [
      { id: 'off', mod: 'cps', aud: 'all', active: false },
      { id: 'adm', mod: 'cps', aud: 'adm' },
      { id: 'biz', mod: 'cps', aud: 'biz' },
    ];
    expect(tdocModuleArticle({ mode: 'biz', id: 'cps' }, arts)?.id).toBe('biz');
    expect(tdocModuleArticle({ mode: 'adm', id: 'cps' }, arts)?.id).toBe('adm');
    expect(tdocModuleArticle({ mode: 'biz', id: 'kb' }, arts)).toBeNull();
  });

  it('видео модуля — не удалённое, для всех, его режима или без аудитории', () => {
    const m = { mode: 'biz' as const, id: 'cps' };
    expect(tdocModuleVideo(m, { module: 'cps', audience: 'all' })).toBe(true);
    expect(tdocModuleVideo(m, { module: 'cps', audience: null })).toBe(true);
    expect(tdocModuleVideo(m, { module: 'cps', audience: 'adm' })).toBe(false);
    expect(tdocModuleVideo(m, { module: 'cps', audience: 'biz', deleted: true })).toBe(false);
    expect(tdocModuleVideo(m, { module: 'home' })).toBe(false);
  });
});

describe('блок «Уроки и видео» статьи (прототип v171 kbLearnHtml)', () => {
  const step = (id: string, more: Partial<KbStepDef>): KbStepDef => ({
    id,
    t: `Шаг ${id}`,
    g: 'g',
    ord: 1,
    ...more,
  });
  const steps = [
    step('a', { mod: 'cps', learn: true }),
    step('b', { mod: 'cps', perm: 'createCp' }),
    step('c', { mod: 'cps', active: false }),
    step('d', { at: ['cps.list'] }),
    step('e', { mod: 'home' }),
  ];

  it('включённые шаги модуля по праву читающего', () => {
    const none = { admin: false, can: () => false };
    expect(kbLearnSteps(steps, 'cps', none)).toEqual([
      { title: 'Шаг a', look: true },
      { title: 'Шаг d', look: false },
    ]);
    expect(kbLearnSteps(steps, 'cps', { admin: false, can: (p) => p === 'createCp' })).toHaveLength(
      3,
    );
    expect(kbLearnSteps(steps, 'cps', { admin: true, can: () => false })).toHaveLength(3);
  });

  it('шаги на каждый модуль блоков статьи, повтор блока — один раз', () => {
    const blocks = [
      { type: 'learn', module: 'cps' },
      { type: 'p' },
      { type: 'learn', module: 'home' },
      { type: 'learn', module: 'cps' },
    ];
    const out = kbArticleLearn(blocks, steps, { admin: true, can: () => true });
    expect(Object.keys(out)).toEqual(['cps', 'home']);
    expect(out.home).toEqual([{ title: 'Шаг e', look: false }]);
    expect(kbArticleLearn([{ type: 'p' }], steps, { admin: true, can: () => true })).toEqual({});
  });
});
