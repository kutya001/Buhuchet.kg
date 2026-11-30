import { databaseAvailable, seedKbReference } from '@buhuchet/db/testing';
import { PERMISSIONS, TDOC_MODULES } from '@buhuchet/domain';
import {
  AdminTdocAbout,
  AdminTdocList,
  AdminTdocModule,
  AdminTechDb,
  KbArticle,
  ListValues,
} from '@buhuchet/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD, unzipTexts } from '../../testing';
import { parseTechDocs, type TechDocs } from './techdocs-source';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const method = (id: string, sec: string, r: string[], w: string[], fns: string[] = []) => {
  const [m, p] = id.split(' ');
  return {
    id,
    m,
    p,
    sec,
    sum: `Метод ${p}`,
    acc: 'admin',
    res: [{ code: '200', d: 'Готово' }],
    r,
    w,
    fns,
  };
};

/** Снимок API: методы «Контрагентов», «Базы знаний» и «Документации платформы». */
const API = {
  meta: {
    repo: 'kutya001/Buhuchet.kg',
    branch: 'main',
    commit: 'abc1234',
    date: '2026-11-29',
    methods: 4,
    schemaVersion: 86,
  },
  sections: { contractors: 'Контрагенты', kb: 'База знаний', admin: 'Админка' },
  views: {},
  fns: {},
  schemas: {},
  sql: [],
  methods: [
    method('GET /contractors', 'contractors', ['contractors', 'employees'], []),
    method(
      'PATCH /contractors/{id}',
      'contractors',
      ['contractors'],
      ['contractors'],
      ['app.current_org_id()'],
    ),
    method('GET /kb/articles', 'kb', [], []),
    method('GET /admin/tech-docs/db', 'admin', [], []),
  ],
};

/** Описание базы: две группы, три таблицы со ссылками, список значений и две функции. */
const SCHEMA = {
  meta: {
    title: 'База данных Buhuchet.kg',
    schemaVersion: 86,
    updated: '2026-11-29',
    rules: ['Деньги — тыйыны'],
    statuses: {
      actual: { ru: 'Есть в базе', desc: 'Таблица создана миграцией' },
      planned: { ru: 'Спроектировано', desc: 'Ещё нет в базе' },
    },
    sources: [{ name: 'Миграции', ref: 'packages/db/migrations', what: 'таблицы' }],
    maintain: ['Обновляется после сборки'],
  },
  groups: [
    { id: 'core', ru: 'Организация и люди' },
    { id: 'cp', ru: 'Контрагенты' },
  ],
  types: { uuid: 'Номер записи' },
  enums: [
    {
      name: 'cp_status',
      ru: 'Статус обслуживания',
      values: [
        { v: 'active', ru: 'Обслуживается' },
        { v: 'paused', ru: 'Приостановлен', desc: 'Отчёты не создаются' },
      ],
    },
  ],
  tables: [
    {
      name: 'contractors',
      ru: 'Контрагенты',
      group: 'cp',
      status: 'actual',
      desc: 'Клиенты бухгалтерской фирмы. Каждый закреплён за сотрудником.',
      migration: '0039_contractors',
      columns: [
        { name: 'id', ru: 'Номер', type: 'uuid', pk: true },
        { name: 'org_id', ru: 'Организация', type: 'uuid', fk: 'organizations.id' },
        {
          name: 'responsible_id',
          ru: 'Ответственный',
          type: 'uuid',
          fk: 'employees.id',
          null: true,
        },
        { name: 'service_status', ru: 'Обслуживание', type: 'cp_status', default: "'active'" },
      ],
    },
    {
      name: 'employees',
      ru: 'Сотрудники',
      group: 'core',
      status: 'actual',
      desc: 'Сотрудники организации',
      columns: [
        { name: 'id', ru: 'Номер', type: 'uuid', pk: true },
        { name: 'org_id', ru: 'Организация', type: 'uuid', fk: 'organizations.id' },
      ],
    },
    {
      name: 'organizations',
      ru: 'Организации',
      group: 'core',
      desc: 'Бухгалтерские фирмы платформы.',
      columns: [{ name: 'id', ru: 'Номер', type: 'uuid', pk: true, unique: true }],
    },
  ],
  functions: [
    {
      name: 'app.current_org_id()',
      ru: 'Организация запроса',
      definer: false,
      desc: 'Из SET LOCAL',
    },
    { name: 'app.admin_users', ru: 'Учётные записи', definer: true, migration: '0033' },
  ],
};

const docs = (): TechDocs =>
  parseTechDocs({ api: JSON.stringify(API), schema: JSON.stringify(SCHEMA), page: '' });

describe.skipIf(!databaseAvailable())('Админка → «Документация платформы» (прототип v170)', () => {
  let f: Fixture;
  let app: ReturnType<typeof createApp>;
  let admin: string;
  let owner: string;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedKbReference(f.t.admin.db);
    app = createApp({ ...f.deps, techDocs: { load: async () => docs() } });
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  const get = (path: string, cookie = admin) => apiRequest(app, 'GET', path, cookie);
  const P = '/api/admin/tech-docs';
  const list = async (name: string, query = '') => {
    const res = await get(`${P}/lists/${name}${query}`);
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminTdocList.parse(await res.json());
  };
  const byId = (page: AdminTdocList, id: string) => page.items.find((r) => r.id === id)!.values;

  it('только администратор платформы: сотруднику организации — 403, без входа — 401', async () => {
    const paths = [
      `${P}/lists/tables`,
      `${P}/lists/fields/values?col=tbl`,
      `${P}/lists/mods/export?cols=t,d`,
      `${P}/db`,
      `${P}/about`,
      `${P}/module?key=biz.cps`,
    ];
    for (const path of paths) {
      expect((await get(path, owner)).status, path).toBe(403);
      expect((await app.request(path)).status, path).toBe(401);
      expect((await get(path)).status, path).toBe(200);
    }
  });

  it('неизвестный список и столбец — 400, неизвестный модуль — 404', async () => {
    expect((await get(`${P}/lists/users`)).status).toBe(400);
    expect((await get(`${P}/lists/tables?sort=secret.asc`)).status).toBe(400);
    expect((await get(`${P}/lists/tables/values?col=secret`)).status).toBe(400);
    expect((await get(`${P}/module?key=biz.nothing`)).status).toBe(404);
  });

  it('«Таблицы»: группа, состояние, чьи данные, связи и методы API; по умолчанию — по названию', async () => {
    const page = await list('tables');
    expect(page.items.map((r) => r.id)).toEqual(['contractors', 'organizations', 'employees']);
    expect(byId(page, 'contractors')).toMatchObject({
      grp: 'Контрагенты',
      n: 4,
      purp: 'Клиенты бухгалтерской фирмы.',
      st: 'actual',
      st_t: 'Есть в базе',
      own: 'org',
      own_t: 'Организации',
      out: 'Организации, Сотрудники',
      inn: 0,
      api: 2,
      mig: '0039_contractors',
    });
    expect(byId(page, 'organizations')).toMatchObject({
      st_t: 'Спроектировано',
      own_t: 'Платформа',
      inn: 2,
    });
    // Поиск по названию таблицы находит и по полям (прототип searchText).
    const found = await list('tables', `?q=${encodeURIComponent('Ответственный')}&qcols=ru`);
    expect(found.items.map((r) => r.id)).toEqual(['contractors']);
    // Группы — в порядке описания базы, а не по алфавиту.
    const grouped = await list('tables', '?group=grp');
    expect(grouped.groups?.map((g) => g.label)).toEqual(['Организация и люди', 'Контрагенты']);
  });

  it('«Все поля»: порядок описания, тип-список, ключ, обязательность и ссылка', async () => {
    const page = await list('fields', '?size=all');
    expect(page.items.map((r) => r.id).slice(0, 4)).toEqual([
      'contractors.id',
      'contractors.org_id',
      'contractors.responsible_id',
      'contractors.service_status',
    ]);
    expect(byId(page, 'contractors.service_status')).toMatchObject({
      tbl: 'Контрагенты · contractors',
      type: 'Список: Статус обслуживания',
      req: 'Да',
      def: "'active'",
    });
    expect(byId(page, 'contractors.responsible_id')).toMatchObject({
      key: 'FK',
      req: 'Нет',
      fk: 'Сотрудники',
    });
    expect(byId(page, 'organizations.id')).toMatchObject({ key: 'PK UQ', st_t: 'Спроектировано' });
    const values = ListValues.parse(await (await get(`${P}/lists/fields/values?col=tbl`)).json());
    expect(values.items.map((v) => v.value)).toContain('Сотрудники · employees');
  });

  it('«Значения полей» и «Функции базы»', async () => {
    const enums = await list('enums');
    expect(byId(enums, 'cp_status')).toMatchObject({
      n: 2,
      v: 'Обслуживается, Приостановлен',
      use: 'Контрагенты → Обслуживание',
    });
    const found = await list('enums', `?q=${encodeURIComponent('создаются')}&qcols=ru`);
    expect(found.items.map((r) => r.id)).toEqual(['cp_status']);
    const fns = await list('fns');
    expect(fns.items.map((r) => r.id)).toEqual(['app.admin_users', 'app.current_org_id()']);
    expect(byId(fns, 'app.admin_users')).toMatchObject({ def: 'yes', def_t: 'Да', mig: '0033' });
  });

  it('«Модули»: все модули программы и Админки, статья, таблицы и методы API', async () => {
    const page = await list('mods', '?size=all');
    expect(page.total).toBe(TDOC_MODULES.length);
    expect(byId(page, 'biz.cps')).toMatchObject({
      mode: 'biz',
      mode_t: 'Программа организации',
      t: 'Контрагенты',
      tb: 2,
      api: 2,
      art: expect.any(String),
      artu: null,
      code: 'cps',
      tz: 'Функционал Бизнес → Модуль «Контрагенты»',
    });
    expect(byId(page, 'adm.tdocs')).toMatchObject({
      perm: 'Администратор платформы',
      api: 1,
      tabs: 7,
    });
    expect(byId(page, 'biz.home')).toMatchObject({ perm: 'Без отдельного права', feat: '—' });
    const file = await get(`${P}/lists/mods/export?cols=t,perm`);
    expect(file.status).toBe(200);
    expect(
      Object.values(unzipTexts(new Uint8Array(await file.arrayBuffer()))).join('\n'),
    ).toContain('Контрагенты');
  });

  it('описание базы для окон: таблицы, функции и методы API с функциями без «app.»', async () => {
    const body = AdminTechDb.parse(await (await get(`${P}/db`)).json());
    expect(body.schema.tables.map((t) => t.name)).toEqual([
      'contractors',
      'employees',
      'organizations',
    ]);
    expect(body.schema.functions).toHaveLength(2);
    expect(body.methods['PATCH /contractors/{id}']).toEqual({
      m: 'PATCH',
      p: '/contractors/{id}',
      s: 'Метод /contractors/{id}',
      r: ['contractors'],
      w: ['contractors'],
      fns: ['current_org_id'],
    });
  });

  it('«О платформе»: числа и статья «Что такое Buhuchet.kg»', async () => {
    const body = AdminTdocAbout.parse(await (await get(`${P}/about`)).json());
    expect(body).toMatchObject({ tables: 3, actual: 2, methods: 4 });
    expect(body.biz).toBeGreaterThan(10);
    expect(body.adm).toBeGreaterThan(10);
    expect(body.perms).toBe(PERMISSIONS.length);
    expect(body.article?.id).toBe('a_about');
  });

  it('окно модуля: статья с уроками, шаги, таблицы и методы', async () => {
    const res = await get(`${P}/module?key=biz.cps`);
    expect(res.status, await res.clone().text()).toBe(200);
    const body = AdminTdocModule.parse(await res.json());
    expect(body).toMatchObject({ mode: 'biz', id: 'cps', perm: expect.any(String), tabs: 3 });
    expect(body.tables).toEqual([
      { name: 'contractors', ru: 'Контрагенты' },
      { name: 'employees', ru: 'Сотрудники' },
    ]);
    expect(body.methods).toEqual([
      ['GET /contractors', 'r'],
      ['PATCH /contractors/{id}', 'w'],
    ]);
    expect(body.steps.length).toBeGreaterThan(0);
    expect(body.article?.blocks.some((b) => b.type === 'learn')).toBe(true);
    expect(body.article?.learn.cps?.length).toBe(body.steps.length);
  });

  it('статья с блоком «Уроки и видео»: шаги модуля по правам читающего', async () => {
    const res = await apiRequest(app, 'GET', '/api/kb/articles/a7', owner);
    expect(res.status, await res.clone().text()).toBe(200);
    const art = KbArticle.parse(await res.json());
    expect(art.blocks.some((b) => b.type === 'learn' && b.module === 'cps')).toBe(true);
    expect(art.learn.cps?.length).toBeGreaterThan(0);
    expect(art.learn.cps?.every((s) => typeof s.look === 'boolean')).toBe(true);
  });

  it('«Уроки и видео»: сотрудник без права шага не получает этот шаг (права читающего, не Админки)', async () => {
    const read = async (cookie: string) => {
      const res = await apiRequest(app, 'GET', '/api/kb/articles/a7', cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return (KbArticle.parse(await res.json()).learn.cps ?? []).map((x) => x.title);
    };
    const full = await read(owner);
    // senior-a — только «Смотреть контрагентов» и «Откат статусов»: шагов с createCp, cpPause… у него нет.
    const senior = await read(await signIn(app, 'senior-a', TEST_PASSWORD));
    expect(senior.length).toBeLessThan(full.length);
    expect(senior.every((x) => full.includes(x))).toBe(true);
  });
});
