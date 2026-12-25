import {
  formatDateRu,
  ORG_DICT_COLUMNS,
  ORG_DICT_WINDOW_IDS,
  type LawLinkDict,
  type OrgDictWindowId,
} from '@buhuchet/domain';
import {
  LawCatalog,
  OrgReportTypeList,
  PlatformDictList,
  ProductionCalendarYear,
} from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool, type AiToolContext, type Tr } from '../tool';
import { pageArg, pageNote } from './common';
import { aiText } from './propose-common';

/*
 * Справочники (доработки 25.12.2026, П5; прототип v221 `aiTools.dict`): виды отчётов со сроками, ставки,
 * режимы, льготы, производственный календарь и статьи закона. Это общие справочники платформы — раздел
 * открыт всегда, прав на него нет и на экране.
 */

const TYPES = 'report_types';
const DICTS = [TYPES, ...ORG_DICT_WINDOW_IDS] as const;

/** Справочники, у записей которых есть ссылка на закон. */
const LAW: Partial<Record<(typeof DICTS)[number], LawLinkDict>> = {
  report_types: 'report_types',
  taxes: 'taxes',
  en_rates: 'en_rates',
  regimes: 'regimes',
  benefits: 'benefits',
};
const LAW_SHOW = 3;

/** «НК КР, ст. 246 (редакция 12.01.2026) https://…» по коду записи; первые ссылки записи. */
async function lawOf(ctx: AiToolContext, dict: LawLinkDict | undefined) {
  if (!dict) return null;
  const { acts, links } = await ctx.get(LawCatalog, '/dicts/law');
  const names = new Map(acts.map((a) => [a.key, a.shortName]));
  const by = new Map<string, string[]>();
  for (const l of links) {
    if (l.dict !== dict) continue;
    const list = by.get(l.code) ?? [];
    if (!list.length) by.set(l.code, list);
    if (list.length < LAW_SHOW) {
      list.push([names.get(l.act) ?? l.act, l.place, l.url].filter(Boolean).join(' '));
    }
  }
  return (code: string) => by.get(code)?.join('; ') ?? '—';
}

const CALENDAR = 'calendar';

const cell = (type: string, value: string | undefined) =>
  !value ? '—' : type === 'date' ? formatDateRu(value) : value;

export const dictionaryTool = defineAiTool({
  name: 'dictionary',
  who: 'staff',
  section: 'dict',
  title: 'ai.tool.dictionary',
  description:
    'Справочники платформы по законам Кыргызстана: report_types — виды отчётов, сроки сдачи и оплаты; taxes — налоги и платежи; en_rates — ставки единого налога; regimes — налоговые режимы; benefits — льготы и статусы; calendar — праздники и рабочие субботы (даты за год); law_acts — законы и редакции; ugns, organs, banks, bik, gked, forms, bases, statuses, phones, cats, templates — остальные. Ставки, сроки и статьи закона бери только отсюда.',
  input: z.strictObject({
    dictionary: z.enum(DICTS).describe('Какой справочник'),
    text: aiText(100)
      .min(1)
      .optional()
      .describe('Что искать: слово, код, название. Ищет подряд: лучше одно слово, чем фраза'),
    year: z
      .number()
      .int()
      .min(2020)
      .max(2100)
      .optional()
      .describe('Только для calendar; без него — этот год'),
    page: pageArg,
  }),
  describe: (a, t) =>
    [
      t(`ai.dict.${a.dictionary}`),
      a.text,
      a.dictionary === CALENDAR && a.year ? String(a.year) : '',
    ]
      .filter(Boolean)
      .join(', '),
  async run(a, ctx) {
    const { t } = ctx;
    const law = await lawOf(ctx, LAW[a.dictionary]);
    const query = { size: 50, page: a.page, ...(a.text ? { q: a.text } : {}) };
    const { found, head, rows } =
      a.dictionary === TYPES
        ? await reportTypes(ctx, query)
        : a.dictionary === CALENDAR
          ? await calendar(ctx, a.year ?? Number(ctx.today.slice(0, 4)), a.text)
          : await dictRows(ctx, a.dictionary, query);
    const tab = a.dictionary === TYPES ? 'types' : a.dictionary === CALENDAR ? 'cal' : 'platform';
    const links = [{ label: t(`ai.link.dicts_${tab}`), url: ctx.link(`/app/dicts/${tab}`) }];
    const name = t(`ai.dict.${a.dictionary}`);
    if (!found.total) return { answer: { t: t('ai.dict.none', { что: name }) }, rows: 0, links };
    return {
      answer: {
        t: t('ai.dict.found', { что: name, n: found.total }),
        head: law ? [...head, t('ai.col.law')] : head,
        rows: rows.map((r) => (law ? [...r.cells, law(r.id)] : r.cells)),
        ...pageNote(found, t),
      },
      rows: rows.length,
      links,
    };
  },
});

type PageQuery = { size: number; page: number; q?: string };

async function reportTypes(ctx: AiToolContext, query: PageQuery) {
  const { t } = ctx;
  const found = await ctx.get(OrgReportTypeList, '/org-report-types', query);
  return {
    found,
    head: ['report', 'full', 'due', 'pay_due', 'rate', 'authority', 'regime', 'on'].map((k) =>
      t(`ai.col.${k}`),
    ),
    rows: found.items.map((r) => ({
      id: r.code,
      cells: [
        r.shortName,
        r.name,
        r.due,
        r.pay || '—',
        r.rates.join('; ') || '—',
        r.authority || '—',
        r.regimes.join(', ') || '—',
        yes(r.enabled, t),
      ],
    })),
  };
}

const yes = (on: boolean, t: Tr) => t(on ? 'ai.yes' : 'ai.no');

/** Дни года целиком: их меньше страницы. «Справочники платформы» держат только этот год, поэтому — свой метод. */
async function calendar(ctx: AiToolContext, year: number, text = '') {
  const { t } = ctx;
  const { days } = await ctx.get(ProductionCalendarYear, '/production-calendar', { year });
  const word = text.toLowerCase();
  const rows = days
    .map((d) => ({
      id: d.date,
      cells: [formatDateRu(d.date), d.name || '—', t(`dicts.platform.calendar.${d.kind}`)],
    }))
    .filter((r) => r.cells.some((c) => c.toLowerCase().includes(word)));
  return {
    found: { items: rows, total: rows.length, page: 1 },
    head: ['d', 'name', 'kind'].map((k) => t(`dicts.platform.col.calendar.${k}`)),
    rows,
  };
}

async function dictRows(
  ctx: AiToolContext,
  id: Exclude<OrgDictWindowId, typeof CALENDAR>,
  query: PageQuery,
) {
  const { t } = ctx;
  const columns = ORG_DICT_COLUMNS[id];
  const found = await ctx.get(PlatformDictList, `/platform-dicts/${id}`, query);
  return {
    found,
    head: columns.map((c) => t(`dicts.platform.col.${id}.${c.key}`)),
    rows: found.items.map((r) => ({
      id: r.id,
      cells: columns.map((c) =>
        // У акта вместо слова «Открыть» — сам адрес.
        cell(c.type, id === 'law_acts' && c.key === 'url' ? r.values.href : r.values[c.key]),
      ),
    })),
  };
}
