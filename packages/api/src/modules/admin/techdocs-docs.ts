import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  adminKbArticleChangedAt,
  exportTdoc,
  kbArticles,
  kbCatalog,
  kbScreenUi,
  listTdocPage,
  listTdocValues,
  permissionCatalog,
  videoRecords,
  withUserContext,
  type TdocRow,
  type Tx,
} from '@buhuchet/db';
import {
  ADMIN_MENU_MODULES,
  MENU_MODULES,
  TDOC_LISTS,
  TDOC_MODULES,
  kbScreenBlocks,
  kbStepModule,
  tdocFirstSentence,
  tdocFnKey,
  tdocModuleArticle,
  tdocModuleKey,
  tdocModuleMethod,
  tdocModuleOf,
  tdocModuleTz,
  tdocModuleVideo,
  type KbArticleDef,
  type TdocList,
  type TdocModule,
  type Translate,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  AdminTdocAbout,
  AdminTdocList,
  AdminTdocModule,
  AdminTechDb,
  ApiError,
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
  TechDbSchema,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { requirePlatformAdmin } from '../../middleware/access';
import { translateOf } from '../contractors/common';
import { articleBody } from '../kb/articles';
import { serverTexts } from '../l10n/texts';
import { methodTables, schemaPageIndex, type ApiDocs, type TechDocs } from './techdocs-source';

// Админка → «Документация платформы» (доработки 29.11.2026, блоки 2–5; прототип v170 admin/techdocs-db.js):
// «О платформе», «Модули», «Таблицы» / «Все поля», «Значения полей», «Функции базы» и окна таблицы,
// значений поля, функции и модуля. Только администратор платформы и только чтение: данные — описание
// базы и снимок API, собранные при сборке сайта (techdocs-source.ts), статьи, шаги уроков и видео —
// из «Базы знаний». Из модуля ничего не меняется.

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
} as const;
const missing = {
  404: { description: 'Описание не собрано или такого модуля нет', content: error },
} as const;

const P = '/admin/tech-docs';

/** Описание базы строгой схемой окон; разбирается один раз на снимок. */
const parsed = new WeakMap<TechDocs, TechDbSchema>();

async function docsOf(deps: ApiDeps): Promise<{ docs: TechDocs; schema: TechDbSchema }> {
  const docs = (await deps.techDocs?.load()) ?? null;
  if (!docs) apiFail(404, 'techdocs_missing', 'Не удалось прочитать описание API и схемы базы');
  let schema = parsed.get(docs!);
  if (!schema) {
    const result = TechDbSchema.safeParse(docs!.schema);
    if (!result.success) {
      apiFail(404, 'techdocs_missing', 'Не удалось прочитать описание API и схемы базы');
    }
    schema = result.data!;
    parsed.set(docs!, schema);
  }
  return { docs: docs!, schema };
}

const collator = new Intl.Collator('ru', { numeric: true });

/** Связи описания (прототип tdRel): группы, входящие ссылки, списки значений и где они используются. */
function relationsOf(schema: TechDbSchema) {
  const groups = new Map(schema.groups.map((g, i) => [g.id, { ru: g.ru, order: i }]));
  const tables = new Map(schema.tables.map((t) => [t.name, t]));
  const enums = new Map(schema.enums.map((e) => [e.name, e]));
  const inn = new Map<string, Set<string>>();
  const uses = new Map<string, string[]>();
  for (const t of schema.tables) {
    for (const c of t.columns) {
      const to = c.fk?.split('.')[0];
      if (to && tables.has(to)) (inn.get(to) ?? inn.set(to, new Set()).get(to)!).add(t.name);
      if (enums.has(c.type)) {
        (uses.get(c.type) ?? uses.set(c.type, []).get(c.type)!).push(`${t.ru} → ${c.ru}`);
      }
    }
  }
  const ru = (name: string) => tables.get(name)?.ru || name;
  return { groups, tables, enums, inn, uses, ru };
}

const groupOf = (rel: ReturnType<typeof relationsOf>, group: string | null | undefined) => ({
  grp: rel.groups.get(group ?? '')?.ru ?? group ?? '',
  grp_o: rel.groups.get(group ?? '')?.order ?? 99,
});

const statusOf = (status: string | null | undefined) =>
  status === 'actual' ? ('actual' as const) : ('planned' as const);

function tableRows(schema: TechDbSchema, api: ApiDocs, t: Translate): TdocRow[] {
  const rel = relationsOf(schema);
  const index = schemaPageIndex(api);
  return schema.tables.map((tb) => {
    const st = statusOf(tb.status);
    const own = tb.columns.some((c) => c.name === 'org_id') ? 'org' : 'platform';
    const out = [...new Set(tb.columns.flatMap((c) => (c.fk ? [c.fk.split('.')[0]!] : [])))];
    return {
      id: tb.name,
      values: {
        ...groupOf(rel, tb.group),
        ru: tb.ru,
        name: tb.name,
        n: tb.columns.length,
        purp: tdocFirstSentence(tb.desc),
        st,
        st_t: t(`tdocs.st.${st}`),
        own,
        own_t: t(`tdocs.own.${own}`),
        out: out.map(rel.ru).join(', '),
        inn: rel.inn.get(tb.name)?.size ?? 0,
        api: index.t[tb.name]?.length ?? 0,
        mig: tb.migration ?? '',
        desc: tb.desc ?? '',
        rls: tb.rls ?? '',
        issue: tb.issue ?? '',
        _q: [tb.ru, tb.name, tb.desc ?? '', ...tb.columns.map((c) => `${c.ru} ${c.name}`)].join(
          ' ',
        ),
      },
    };
  });
}

function fieldRows(schema: TechDbSchema, t: Translate): TdocRow[] {
  const rel = relationsOf(schema);
  return schema.tables.flatMap((tb, i) => {
    const g = groupOf(rel, tb.group);
    return tb.columns.map((c) => {
      const en = rel.enums.get(c.type);
      const st = statusOf(c.status ?? tb.status);
      return {
        id: `${tb.name}.${c.name}`,
        values: {
          ...g,
          tbl: `${tb.ru} · ${tb.name}`,
          tbl_o: g.grp_o * 1000 + i,
          ru: c.ru,
          name: c.name,
          type: en ? t('tdocs.fields.enum', { name: en.ru }) : c.type,
          key: [c.pk ? 'PK' : '', c.fk ? 'FK' : '', c.unique ? 'UQ' : ''].filter(Boolean).join(' '),
          req: t(c.null ? 'tdocs.no' : 'tdocs.yes'),
          fk: c.fk ? rel.ru(c.fk.split('.')[0]!) : '',
          def: c.default ?? '',
          desc: c.desc ?? '',
          st,
          st_t: t(`tdocs.st.${st}`),
          // Для действий строки: окно таблицы на этом поле, список значений, связанная таблица.
          tb_name: tb.name,
          enum: en ? en.name : null,
          fk_tb: c.fk ? c.fk.split('.')[0]! : null,
          _q: [c.ru, c.name, c.desc ?? '', tb.ru, tb.name].join(' '),
        },
      };
    });
  });
}

function enumRows(schema: TechDbSchema): TdocRow[] {
  const rel = relationsOf(schema);
  return schema.enums.map((e) => ({
    id: e.name,
    values: {
      ru: e.ru,
      name: e.name,
      n: e.values.length,
      v: e.values.map((v) => v.ru).join(', '),
      use: (rel.uses.get(e.name) ?? []).join('; '),
      desc: e.desc ?? '',
      _q: [
        e.ru,
        e.name,
        e.desc ?? '',
        ...e.values.map((v) => `${v.ru} ${v.v} ${v.desc ?? ''}`),
      ].join(' '),
    },
  }));
}

function fnRows(schema: TechDbSchema, t: Translate): TdocRow[] {
  return schema.functions.map((f) => {
    const def = f.definer ? 'yes' : 'no';
    return {
      id: f.name,
      values: {
        name: f.name,
        ru: f.ru ?? '',
        def,
        def_t: t(f.definer ? 'tdocs.yes' : 'tdocs.no'),
        desc: f.desc ?? '',
        mig: f.migration ?? '',
        _q: [f.name, f.ru ?? '', f.desc ?? ''].join(' '),
      },
    };
  });
}

/* ───────────── Модули ───────────── */

interface ModuleFacts {
  m: TdocModule;
  methods: ApiDocs['methods'];
  tables: string[];
  article: KbArticleDef | null;
  steps: Awaited<ReturnType<typeof kbCatalog>>['steps'];
  videos: Awaited<ReturnType<typeof videoRecords>>;
}

/** Данные модулей «Базы знаний» и описания (прототип tdMods): методы, таблицы, статья, шаги, видео. */
async function moduleFacts(tx: Tx, api: ApiDocs, ru: (name: string) => string) {
  const [articles, catalog, videos] = await Promise.all([
    kbArticles(tx),
    kbCatalog(tx),
    videoRecords(tx),
  ]);
  return TDOC_MODULES.map((m): ModuleFacts => {
    const methods = api.methods.filter((x) => tdocModuleMethod(m, x));
    const tables = [...new Set(methods.flatMap(methodTables))].sort((a, b) =>
      collator.compare(ru(a), ru(b)),
    );
    return {
      m,
      methods,
      tables,
      article: tdocModuleArticle(m, articles),
      steps: catalog.steps.filter((s) => s.active !== false && kbStepModule(s) === m.id),
      videos: videos.filter((v) =>
        tdocModuleVideo(m, { module: v.module, audience: v.audience, deleted: !!v.deletedAt }),
      ),
    };
  });
}

const permText = (t: Translate, m: TdocModule, perms: Map<string, string>) =>
  m.permission
    ? (perms.get(m.permission) ?? m.permission)
    : t(m.mode === 'adm' ? 'tdocs.mods.perm.admin' : 'tdocs.mods.perm.none');

const featText = (t: Translate, m: TdocModule) =>
  m.feature ? t(`org.feature.${m.feature}` as UiTextKey) : '—';

async function permNames(tx: Tx): Promise<Map<string, string>> {
  return new Map((await permissionCatalog(tx)).map((p) => [p.id as string, p.name]));
}

async function moduleRows(tx: Tx, docs: TechDocs, schema: TechDbSchema, t: Translate) {
  const rel = relationsOf(schema);
  const [facts, changed, perms] = await Promise.all([
    moduleFacts(tx, docs.api, rel.ru),
    adminKbArticleChangedAt(tx),
    permNames(tx),
  ]);
  return facts.map((x): TdocRow => ({
    id: tdocModuleKey(x.m),
    values: {
      mode: x.m.mode,
      mode_t: t(`tdocs.mods.mode.${x.m.mode}`),
      mode_o: x.m.mode === 'biz' ? 0 : 1,
      t: t(x.m.title),
      d: t(x.m.desc),
      tabs: x.m.tabs,
      perm: permText(t, x.m, perms),
      feat: featText(t, x.m),
      tb: x.tables.length,
      api: x.methods.length,
      art: x.article?.t ?? '',
      artu: (x.article && changed.get(x.article.id)) || null,
      less: x.steps.length,
      vid: x.videos.length,
      tz: tdocModuleTz(x.m),
      code: x.m.id,
      // «Изменить статью» в меню строки.
      art_id: x.article?.id ?? null,
      _q: [t(x.m.title), t(x.m.desc), x.article?.t ?? ''].join(' '),
    },
  }));
}

async function rowsOf(
  tx: Tx,
  list: TdocList,
  docs: TechDocs,
  schema: TechDbSchema,
  t: Translate,
): Promise<TdocRow[]> {
  switch (list) {
    case 'tables':
      return tableRows(schema, docs.api, t);
    case 'fields':
      return fieldRows(schema, t);
    case 'enums':
      return enumRows(schema);
    case 'fns':
      return fnRows(schema, t);
    case 'mods':
      return moduleRows(tx, docs, schema, t);
  }
}

/* ───────────── Списки ───────────── */

const ListParam = z.object({ list: z.enum(TDOC_LISTS) });
// Адрес — прямо в path: снимок API (scripts/build-techdocs.mjs) разбирает только `${P}/…`.

export const listTdocRoute = createRoute({
  method: 'get',
  path: `${P}/lists/{list}`,
  tags: ['admin'],
  summary:
    'Документация платформы: «Таблицы», «Все поля», «Значения полей», «Функции базы», «Модули»',
  middleware: [requirePlatformAdmin] as const,
  request: { params: ListParam, query: ListQueryParams },
  responses: {
    200: {
      description: 'Страница списка: сортировка, фильтры, поиск и группы — на сервере',
      content: { 'application/json': { schema: AdminTdocList } },
    },
    ...listQueryResponses,
    ...denied,
    ...missing,
  },
});

export function listTdocHandler(deps: ApiDeps): RouteHandler<typeof listTdocRoute, AppEnv> {
  return async (c) => {
    const { list } = c.req.valid('param');
    const query = listQueryOf(c.req.valid('query'));
    const { docs, schema } = await docsOf(deps);
    const t = await translateOf(deps);
    const page = await withUserContext(deps.db, c.get('session')!.userId, async (tx) =>
      listTdocPage(tx, list, await rowsOf(tx, list, docs, schema, t), query),
    );
    return c.json(
      {
        items: page.rows.map((r) => ({ id: r.id, values: { ...r.values } })),
        total: page.total,
        page: page.page,
        size: page.size,
        totals: page.totals,
        ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
      },
      200,
    );
  };
}

export const tdocValuesRoute = createRoute({
  method: 'get',
  path: `${P}/lists/{list}/values`,
  tags: ['admin'],
  summary: 'Значения столбца списка документации для фильтра',
  middleware: [requirePlatformAdmin] as const,
  request: { params: ListParam, query: ListValuesQuery },
  responses: {
    200: {
      description: 'Значения столбца с подписью и числом строк',
      content: { 'application/json': { schema: ListValues } },
    },
    ...listQueryResponses,
    ...denied,
    ...missing,
  },
});

export function tdocValuesHandler(deps: ApiDeps): RouteHandler<typeof tdocValuesRoute, AppEnv> {
  return async (c) => {
    const { list } = c.req.valid('param');
    const { col, q } = c.req.valid('query');
    const { docs, schema } = await docsOf(deps);
    const t = await translateOf(deps);
    const values = await withUserContext(deps.db, c.get('session')!.userId, async (tx) =>
      listTdocValues(tx, list, await rowsOf(tx, list, docs, schema, t), col, q),
    );
    return c.json(values, 200);
  };
}

export const exportTdocRoute = createRoute({
  method: 'get',
  path: `${P}/lists/{list}/export`,
  tags: ['admin'],
  summary: 'Список документации в Excel',
  middleware: [requirePlatformAdmin] as const,
  request: { params: ListParam, query: ListExportParams },
  responses: {
    200: { description: 'Файл Excel со строками под поиском и фильтрами', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
    ...missing,
  },
});

export function exportTdocHandler(deps: ApiDeps): RouteHandler<typeof exportTdocRoute, AppEnv> {
  return async (c) => {
    const { list } = c.req.valid('param');
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    const userId = c.get('session')!.userId;
    const { docs, schema } = await docsOf(deps);
    return withExportSlot(deps, userId, async () => {
      const t = await serverTexts(deps);
      const result = await withUserContext(
        deps.db,
        userId,
        async (tx) => exportTdoc(tx, list, await rowsOf(tx, list, docs, schema, t), query, keys),
        'export',
      );
      return xlsxResponse(c, {
        title: t(`tdocs.${list}.export`),
        today: deps.clock.now(),
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };
}

/* ───────────── Описание базы для окон ───────────── */

export const techDbRoute = createRoute({
  method: 'get',
  path: `${P}/db`,
  tags: ['admin'],
  summary:
    'Документация платформы: описание базы и методы API для окон таблицы, значений и функции',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Описание базы (db/schema.json) и методы API: адрес, таблицы, функции базы',
      content: { 'application/json': { schema: AdminTechDb } },
    },
    ...denied,
    ...missing,
  },
});

export function techDbHandler(deps: ApiDeps): RouteHandler<typeof techDbRoute, AppEnv> {
  return async (c) => {
    const { docs, schema } = await docsOf(deps);
    const index = schemaPageIndex(docs.api);
    const methods: AdminTechDb['methods'] = {};
    for (const m of docs.api.methods) {
      const x = index.m[m.id]!;
      methods[m.id] = { m: x.m, p: x.p, s: x.s, r: x.r, w: x.w, fns: m.fns.map(tdocFnKey) };
    }
    return c.json({ schema, methods }, 200);
  };
}

/* ───────────── «О платформе» ───────────── */

/** Статья «Что такое Buhuchet.kg» (прототип `a_about`). */
const ABOUT_ARTICLE = 'a_about';
const ADMIN_ACCESS = { admin: true, can: () => true } as const;

export const tdocAboutRoute = createRoute({
  method: 'get',
  path: `${P}/about`,
  tags: ['admin'],
  summary: 'Документация платформы → «О платформе»: числа и статья о платформе',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Модули, таблицы, методы API, права и статья «Что такое Buhuchet.kg»',
      content: { 'application/json': { schema: AdminTdocAbout } },
    },
    ...denied,
    ...missing,
  },
});

export function tdocAboutHandler(deps: ApiDeps): RouteHandler<typeof tdocAboutRoute, AppEnv> {
  return async (c) => {
    const { docs, schema } = await docsOf(deps);
    const body = await withUserContext(deps.db, c.get('session')!.userId, async (tx) => {
      const [articles, perms] = await Promise.all([kbArticles(tx), permissionCatalog(tx)]);
      const a = articles.find((x) => x.id === ABOUT_ARTICLE && x.active !== false);
      return {
        biz: MENU_MODULES.length,
        adm: ADMIN_MENU_MODULES.length,
        tables: schema.tables.length,
        actual: schema.tables.filter((t) => t.status === 'actual').length,
        methods: docs.api.methods.length,
        perms: perms.length,
        article: a ? await articleBody(tx, a, false, ADMIN_ACCESS) : null,
      };
    });
    return c.json(body, 200);
  };
}

/* ───────────── Окно модуля ───────────── */

export const tdocModuleRoute = createRoute({
  method: 'get',
  path: `${P}/module`,
  tags: ['admin'],
  summary: 'Окно модуля: статья, экран, уроки и видео, таблицы и методы API',
  middleware: [requirePlatformAdmin] as const,
  request: { query: z.object({ key: z.string().min(1).max(40) }) },
  responses: {
    200: {
      description: 'Описание модуля из «Базы знаний» вместе с технической частью',
      content: { 'application/json': { schema: AdminTdocModule } },
    },
    400: { description: 'Неверный параметр', content: error },
    ...denied,
    ...missing,
  },
});

export function tdocModuleHandler(deps: ApiDeps): RouteHandler<typeof tdocModuleRoute, AppEnv> {
  return async (c) => {
    const { key } = c.req.valid('query');
    const m = tdocModuleOf(key);
    if (!m) apiFail(404, 'not_found', 'Модуль не найден');
    const { docs, schema } = await docsOf(deps);
    const rel = relationsOf(schema);
    const t = await translateOf(deps);
    const body = await withUserContext(deps.db, c.get('session')!.userId, async (tx) => {
      const [facts, perms, ui] = await Promise.all([
        moduleFacts(tx, docs.api, rel.ru),
        permNames(tx),
        kbScreenUi(tx),
      ]);
      const x = facts.find((f) => f.m === m)!;
      const screen = kbScreenBlocks(ui, m!.id);
      const empty =
        !Object.keys(screen.tabs).length && !screen.items.length && !screen.forms.length;
      return {
        key,
        mode: m!.mode,
        id: m!.id,
        perm: permText(t, m!, perms),
        feat: m!.feature ? featText(t, m!) : '',
        tz: tdocModuleTz(m!),
        tabs: m!.tabs,
        article: x.article ? await articleBody(tx, x.article, false, ADMIN_ACCESS) : null,
        screen: empty ? null : screen,
        steps: x.steps.map((s) => ({
          title: s.t,
          look: !!s.learn,
          perm: s.perm ? (perms.get(s.perm) ?? s.perm) : '',
          why: s.w ?? '',
        })),
        videos: x.videos.map((v) => ({
          id: v.id,
          title: v.title,
          published: v.status === 'published' && !v.off,
        })),
        tables: x.tables.map((name) => ({ name, ru: rel.ru(name) })),
        methods: x.methods.map((y): [string, 'r' | 'w'] => [y.id, y.w.length ? 'w' : 'r']),
      };
    });
    return c.json(body, 200);
  };
}
