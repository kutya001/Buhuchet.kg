import {
  ADMIN_TAX_LISTS,
  ADMIN_VALUE_DICTS,
  AI_PAGE_SIZE,
  formatDateRu,
  isAdminTaxList,
  journalKindKey,
  TDOC_LISTS,
} from '@buhuchet/domain';
import {
  AdminDictList,
  AdminKbRowList,
  AdminNewsList,
  AdminRunList,
  AdminStorageSummary,
  AdminTaxRowList,
  AdminTdocList,
  AdminTechDb,
  AdminTelegramCastOptions,
  AdminTelegramLogList,
  AdminUiTextList,
} from '@buhuchet/shared';
import { z } from 'zod';
import { AiToolError, defineAiTool } from '../tool';
import {
  dash,
  describeList,
  listQuery,
  moment,
  page,
  searchArg,
  size,
  table,
  visible,
} from './admin-common';

/*
 * Работа самой платформы для ИИ администратора (П12; прототип `AIA_TOOLS.fail`, `sql`): сбои, хранилище,
 * справочники и локализация, материалы, документация. Текст SELECT пишет Claude по документации, запускает его
 * администратор в «Консоли»: сам ИИ в базу не ходит.
 */

const errorOnly = { st: { type: 'enum', vals: ['error'] } };

export const adminFailuresTool = defineAiTool({
  name: 'admin_failures',
  who: 'admin',
  section: 'runs',
  title: 'ai.tool.admin_failures',
  description:
    'Сбои платформы: запуски по расписанию, которые кончились ошибкой, и сообщения бота Telegram, которые не ушли. По умолчанию за последние сутки, новые сверху.',
  input: z.strictObject({
    days: z
      .union([z.literal(1), z.literal(7), z.literal(30)])
      .default(1)
      .describe('За сколько дней: 1, 7 или 30'),
  }),
  describe: (a, t) => t('ai.args.days', { n: a.days }),
  async run({ days }, ctx) {
    const { t } = ctx;
    // Период списков начинается с начала дня: за сутки нужны и вчерашние записи.
    const query = { ...listQuery({ page: 1, filters: errorOnly }), days: days === 1 ? 7 : days };
    const [runs, bot] = await Promise.all([
      ctx.get(AdminRunList, '/admin/runs', query),
      ctx.get(AdminTelegramLogList, '/admin/telegram/log', query),
    ]);
    const since = ctx.deps.clock.now().getTime() - days * 86_400_000;
    const fresh = (iso: string) => Date.parse(iso) >= since;
    const failedRuns = runs.items.filter((x) => fresh(x.startedAt));
    const failedBot = bot.items.filter((x) => fresh(x.at));
    const links = [
      { label: t('ai.link.adm_runs'), url: ctx.link('/app/runs/runs') },
      { label: t('ai.link.adm_tg'), url: ctx.link('/app/tg/log') },
    ];
    const rows = [
      ...failedRuns.map((x) => ({ at: x.startedAt, what: x.title, error: x.error })),
      ...failedBot.map((x) => ({
        at: x.at,
        what: t('ai.adm.bot', { вид: t(journalKindKey(x.kind)) }),
        error: x.error,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    if (!rows.length) return { answer: { t: t('ai.adm.fail_none', { n: days }) }, rows: 0, links };
    const cut = runs.total > runs.items.length || bot.total > bot.items.length;
    return {
      answer: {
        t: t('ai.adm.fail_found', {
          n: days,
          расписание: failedRuns.length,
          бот: failedBot.length,
        }),
        head: ['when', 'what', 'error'].map((k) => t(`ai.col.${k}`)),
        rows: rows.map((r) => [moment(r.at), r.what, visible(ctx)(dash(r.error))]),
        ...(cut && { x: t('ai.adm.fail_cut') }),
      },
      rows: rows.length,
      links,
    };
  },
});

export const adminStorageTool = defineAiTool({
  name: 'admin_storage',
  who: 'admin',
  section: 'store',
  title: 'ai.tool.admin_storage',
  description:
    'Место в хранилище файлов: сколько занято всего и по видам, у каких организаций больше всего.',
  input: z.strictObject({}),
  describe: (_a, t) => t('ai.args.all'),
  async run(_args, ctx) {
    const { t } = ctx;
    const s = await ctx.get(AdminStorageSummary, '/admin/files/summary');
    const orgs = [...s.orgs].sort((a, b) => b.bytes - a.bytes).slice(0, 50);
    return {
      answer: {
        t: t('ai.adm.store_sum', {
          всего: size(s.total.bytes, t),
          n: s.total.n,
          корзина: size(s.trash.bytes, t),
        }),
        head: ['org', 'files', 'size', 'limit'].map((k) => t(`ai.col.${k}`)),
        rows: orgs.map((o) => [
          o.name,
          String(o.n),
          size(o.bytes, t),
          o.limitBytes === null ? '—' : size(o.limitBytes, t),
        ]),
      },
      rows: orgs.length,
      links: [{ label: t('ai.link.adm_files'), url: ctx.link('/app/afiles/store') }],
    };
  },
});

const DICTS = [...ADMIN_VALUE_DICTS, ...ADMIN_TAX_LISTS, 'texts'] as const;
const VALUE_MAX = 300;
const short = (s: string) => (s.length > VALUE_MAX ? `${s.slice(0, VALUE_MAX - 1)}…` : s);
/** Вкладка «Справочников платформы», где эта таблица. */
const dictTab = (dict: string) => (isAdminTaxList(dict) ? 'taxes' : dict);

/** Непустые поля записи одной строкой. */
const fields = (values: Record<string, unknown>) =>
  short(
    Object.entries(values)
      .filter(
        ([, v]) => v !== '' && v !== null && v !== undefined && !(Array.isArray(v) && !v.length),
      )
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('; '),
  );

export const adminDictionaryTool = defineAiTool({
  name: 'admin_dictionary',
  who: 'admin',
  section: 'dicts',
  title: 'ai.tool.admin_dictionary',
  description:
    'Записи справочников платформы и словаря интерфейса. `dict`: types — виды отчётов, bases — основания, regimes — режимы, benefits — льготы, gked — виды деятельности, forms — формы, phones — коды стран, organs — органы, ugns — налоговые, banks — банки, cats — категории задач, reasons — причины изменения срока, taxes — налоги, en_rates — ставки единого налога (коды ЕНС-…), property_rates — ставки на имущество (в тыйынах), texts — тексты интерфейса (локализация). Ищи через `q`.',
  input: z.strictObject({ dict: z.enum(DICTS), q: searchArg, page }),
  describe: (a, t) => `${t(`ai.adm.dict_${a.dict}`)}. ${describeList(a, t)}`,
  async run(a, ctx) {
    const { t } = ctx;
    const query = listQuery({ page: a.page, q: a.q });
    const name = t(`ai.adm.dict_${a.dict}`);
    const spec = {
      none: t('ai.adm.dict_none', { справочник: name }),
      head: ['id', 'name', 'value'].map((k) => t(`ai.col.${k}`)),
    };
    const found = (n: number) => t('ai.adm.dict_found', { справочник: name, n });
    if (a.dict === 'texts') {
      const list = await ctx.get(AdminUiTextList, '/admin/ui-texts', query);
      return table(t, list, {
        ...spec,
        found: found(list.total),
        row: (x) => [x.key, x.section, x.text],
        links: [{ label: t('ai.link.adm_l10n'), url: ctx.link('/app/l10n') }],
      });
    }
    const links = [
      { label: t('ai.link.adm_dict'), url: ctx.link(`/app/pdicts/${dictTab(a.dict)}`) },
    ];
    if (isAdminTaxList(a.dict)) {
      const list = await ctx.get(AdminTaxRowList, `/admin/tax-ref/${a.dict}`, query);
      return table(t, list, {
        ...spec,
        found: found(list.total),
        row: ({ id, values: { code: _code, activity, name: title, place, ...rest } }) => [
          id,
          String(activity ?? title ?? place ?? ''),
          fields(rest),
        ],
        links,
      });
    }
    const list = await ctx.get(AdminDictList, `/admin/platform-dicts/${a.dict}`, query);
    return table(t, list, {
      ...spec,
      found: found(list.total),
      row: (x) => [
        x.code,
        x.active ? x.name : `${x.name} (${t('ai.adm.off')})`,
        fields({ ...(x.texts ?? x.data) }),
      ],
      links,
    });
  },
});

const kbTab = (list: string) => (list === 'videos' ? 'video' : list);

export const adminMaterialsTool = defineAiTool({
  name: 'admin_materials',
  who: 'admin',
  section: 'kb',
  title: 'ai.tool.admin_materials',
  description:
    'Материалы для пользователей: news — новости (опубликованные и черновики), arts — статьи «Базы знаний», steps — шаги уроков, videos — видео для кнопки рассылки. Полный текст статьи — admin_article. Вызывай, чтобы узнать, что уже написано, перед черновиком новости или статьи.',
  input: z.strictObject({ list: z.enum(['news', 'arts', 'steps', 'videos']), q: searchArg, page }),
  describe: (a, t) => `${t(`tab.kbadm.${kbTab(a.list)}`)}. ${describeList(a, t)}`,
  async run(a, ctx) {
    const { t } = ctx;
    const query = listQuery({ page: a.page, q: a.q });
    const tab = kbTab(a.list);
    const title = t(`tab.kbadm.${tab}`);
    const links = [{ label: t('ai.link.adm_kb'), url: ctx.link(`/app/kbadm/${tab}`) }];
    if (a.list === 'videos') {
      const { videos } = await ctx.get(AdminTelegramCastOptions, '/admin/telegram/cast-options');
      const q = a.q?.toLowerCase() ?? '';
      const found = videos.filter((v) => v.title.toLowerCase().includes(q));
      const from = (a.page - 1) * AI_PAGE_SIZE;
      const items = found.slice(from, from + AI_PAGE_SIZE);
      return table(
        t,
        { total: found.length, page: a.page, items },
        {
          found: t('ai.adm.dict_found', { справочник: title, n: found.length }),
          none: t('ai.adm.dict_none', { справочник: title }),
          head: ['id', 'name'].map((k) => t(`ai.col.${k}`)),
          row: (v) => [v.id, v.title],
          links,
        },
      );
    }
    const none = t('ai.adm.dict_none', { справочник: title });
    if (a.list === 'news') {
      const list = await ctx.get(AdminNewsList, '/admin/news', query);
      return table(t, list, {
        found: t('ai.adm.dict_found', { справочник: title, n: list.total }),
        none,
        head: ['id', 'date', 'name', 'status', 'about'].map((k) => t(`ai.col.${k}`)),
        row: (x) => [
          x.id,
          formatDateRu(x.date),
          x.title,
          t(x.status === 'draft' ? 'ai.adm.draft' : x.off ? 'ai.adm.off' : 'ai.adm.published'),
          x.short,
        ],
        links,
      });
    }
    const list = await ctx.get(AdminKbRowList, `/admin/kb/list/${a.list}`, query);
    return table(t, list, {
      found: t('ai.adm.dict_found', { справочник: title, n: list.total }),
      none,
      head: ['id', 'section', 'name', 'status'].map((k) => t(`ai.col.${k}`)),
      row: (x) => [
        x.id,
        String(x.values[a.list === 'arts' ? 'sec' : 'g'] ?? ''),
        String(x.values.t ?? ''),
        t(x.active ? 'ai.adm.on' : 'ai.adm.off'),
      ],
      links,
    });
  },
});

/** Столбцы списков документации, которые нужны ИИ. */
const DOC_COLUMNS = {
  tables: ['name', 'ru', 'purp'],
  fields: ['tbl', 'name', 'type', 'desc'],
  enums: ['name', 'ru', 'v'],
  fns: ['name', 'ru', 'desc'],
  mods: ['t', 'd', 'perm'],
} as const satisfies Record<(typeof TDOC_LISTS)[number], readonly string[]>;

export const adminDocsTool = defineAiTool({
  name: 'admin_docs',
  who: 'admin',
  section: 'docs',
  title: 'ai.tool.admin_docs',
  description:
    'Документация платформы: mods — модули, tables — таблицы базы, fields — поля, enums — значения полей, fns — функции базы. `table` — описание одной таблицы со всеми полями и связями. По нему можно написать текст запроса SELECT: сам ты его не запускаешь, отдай администратору — он выполнит его в «Витрина данных» → «Консоль».',
  input: z.strictObject({
    list: z.enum(TDOC_LISTS).default('tables'),
    table: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,62}$/)
      .optional()
      .describe('Имя таблицы: вернётся её полное описание, `list` и `q` тогда не нужны'),
    q: searchArg,
    page,
  }),
  describe: (a, t) =>
    a.table
      ? t('ai.args.table', { таблица: a.table })
      : `${t(`ai.adm.doc_${a.list}`)}. ${describeList(a, t)}`,
  async run(a, ctx) {
    const { t } = ctx;
    const links = [
      { label: t('ai.link.adm_docs'), url: ctx.link('/app/tdocs/tables') },
      { label: t('ai.link.adm_console'), url: ctx.link('/app/dm/con') },
    ];
    if (a.table) {
      const { schema } = await ctx.get(AdminTechDb, '/admin/tech-docs/db');
      const found = schema.tables.find((x) => x.name === a.table);
      if (!found) throw new AiToolError(t('ai.adm.no_table', { таблица: a.table }));
      return {
        answer: {
          t: `${found.name} — ${found.ru}`,
          head: ['field', 'type', 'about'].map((k) => t(`ai.col.${k}`)),
          rows: found.columns.map((c) => [
            c.name,
            dash(c.type),
            short(fields({ ...c, name: '', type: '' })),
          ]),
          x: t('ai.adm.sql_note'),
        },
        rows: found.columns.length,
        links,
      };
    }
    const list = await ctx.get(
      AdminTdocList,
      `/admin/tech-docs/lists/${a.list}`,
      listQuery({ page: a.page, q: a.q }),
    );
    const keys = DOC_COLUMNS[a.list];
    return table(t, list, {
      found: t('ai.adm.dict_found', { справочник: t(`ai.adm.doc_${a.list}`), n: list.total }),
      none: t('ai.adm.dict_none', { справочник: t(`ai.adm.doc_${a.list}`) }),
      head: keys.map((k) => t(`ai.adm.doc_col_${k}`)),
      row: (x) => keys.map((k) => short(String(x.values[k] ?? ''))),
      note: t('ai.adm.sql_note'),
      links,
    });
  },
});
