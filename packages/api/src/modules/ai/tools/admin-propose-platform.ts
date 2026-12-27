import {
  adminKbArticleSave,
  adminSetUiText,
  createNews,
  enqueueDuesRecalc,
  getUiText,
  type AiProposalLineInput,
  type AiProposalLineRow,
  type Tx,
} from '@buhuchet/db';
import {
  ADMIN_TAX_LISTS,
  ADMIN_VALUE_DICTS,
  DEFAULT_UI_LANGUAGE,
  KB_ARTICLE_HTML_MAX,
  KB_ARTICLE_SECTION_MAX,
  KB_ARTICLE_TITLE_MAX,
  kbArticleBlocks,
  kbArticleProblems,
  NEWS_MD_MAX,
  NEWS_SHORT_MAX,
  NEWS_TITLE_MAX,
  RecordChangedError,
  UI_TEXT_MAX_LENGTH,
  uiTextProblem,
  type IoDict,
  type IsoDate,
  type KbArticleInput,
  type Translate,
} from '@buhuchet/domain';
import type { NewsInputSchema } from '@buhuchet/shared';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { checkedInput } from '../../news/admin';
import { cellColumn, cellColumns, readCells, writeCell } from '../../platform-dicts/cell';
import { inCallerContext, propose, type AiProposalKind } from '../proposals';
import { AiToolError, defineAiTool, type Tr } from '../tool';
import { aiText } from './propose-common';

/*
 * Предложения администратора по материалам и справочникам (П12; прототип `AIA_ROW.news`, `AIA_ROW.dict`).
 * Новость — только черновиком, статья — только выключенной: публикует администратор на экране. Правка
 * справочника действует сразу у всех организаций, поэтому ждёт «Принять» и в режиме «Делать сразу» (`always`).
 */

/* ───────────── Черновики ───────────── */

const newsInput = (a: { title: string; short: string; text: string }, date: IsoDate) =>
  ({
    title: a.title,
    type: 'announce',
    release: '',
    date,
    short: a.short,
    md: a.text,
    link: null,
    pinned: false,
    showOnLogin: false,
    audience: 'all',
    modules: [],
    adminMd: '',
  }) satisfies NewsInputSchema;

const ready = async (_ctx: unknown, lines: readonly unknown[]) => lines.map(() => ({ why: null }));

export const newsKind: AiProposalKind = {
  code: 'news',
  who: 'admin',
  section: 'kb',
  bell: 'other',
  head: ['ai.prop.adm.col.news', 'ai.prop.adm.col.short', 'ai.prop.adm.col.text'],
  check: ready,
  async apply({ tx, today }, line) {
    const input = newsInput(line.after as { title: string; short: string; text: string }, today);
    const made = await createNews(tx, await checkedInput(tx, input, false), { publish: false });
    return { resultId: made.id };
  },
  open: () => ({ k: 'nav', id: 'kbadm/news' }),
};

export const proposeNewsTool = defineAiTool({
  name: 'admin_propose_news',
  who: 'admin',
  section: 'kb',
  write: true,
  title: 'ai.tool.admin_propose_news',
  description:
    'Предложить черновик новости для пользователей. Новость не публикуется: администратор откроет черновик, проверит и опубликует сам. Не пиши о том, чего на платформе нет.',
  input: z.strictObject({
    title: aiText(NEWS_TITLE_MAX).min(1).describe('Заголовок'),
    short: aiText(NEWS_SHORT_MAX).min(1).describe('Одна-две фразы для ленты'),
    text: aiText(NEWS_MD_MAX).min(1).describe('Полный текст: Markdown, заголовки «##», списки «-»'),
  }),
  describe: (a) => a.title,
  run: (a, ctx) =>
    propose(ctx, newsKind, {
      title: ctx.t('ai.prop.adm.title.news', { заголовок: a.title }),
      lines: [{ entity: 'news', entityId: null, cells: [a.title, a.short, a.text], after: a }],
    }),
});

const articleInput = (a: { section: string; title: string; html: string }): KbArticleInput => ({
  sec: a.section,
  t: a.title,
  mod: '',
  perm: '',
  aud: 'all',
  active: false,
  html: a.html,
});

/** Черновик статьи словами: блоки те же, что покажет экран, вставки названы. */
function articleText(html: string, t: Tr): string {
  const inline = (xs: readonly { text: string }[]) => xs.map((x) => x.text).join('');
  const insert = (key: string, what: string) => t(`ai.art.${key}`, { что: what || '—' });
  return kbArticleBlocks(html)
    .map((b) => {
      if (b.type === 'list') return b.items.map((x) => `• ${inline(x.inline)}`).join('\n');
      if (b.type === 'image') return insert('image', b.alt);
      if (b.type === 'video') return insert('video', b.id);
      if (b.type === 'screen' || b.type === 'learn') return insert(b.type, b.module);
      return inline(b.inline);
    })
    .join('\n');
}

export const articleKind: AiProposalKind = {
  code: 'article',
  who: 'admin',
  section: 'kb',
  bell: 'other',
  head: ['ai.prop.adm.col.article', 'ai.col.section', 'ai.prop.adm.col.text'],
  check: ready,
  async apply({ tx }, line) {
    const input = articleInput(line.after as { section: string; title: string; html: string });
    const saved = await adminKbArticleSave(tx, null, input, 0);
    if (!saved.ok) throw new RecordChangedError('platform_dict', 'kbarts', 0);
    return { resultId: saved.value.id };
  },
  chatText: async ({ t }, line) => {
    const a = line.after as { section: string; title: string; html: string };
    return { text: [a.title, a.section, '', articleText(a.html, t)].join('\n') };
  },
  open: () => ({ k: 'nav', id: 'kbadm/arts' }),
};

export const proposeArticleTool = defineAiTool({
  name: 'admin_propose_article',
  who: 'admin',
  section: 'kb',
  write: true,
  title: 'ai.tool.admin_propose_article',
  description:
    'Предложить черновик статьи «Базы знаний». Статья сохраняется выключенной: пользователи её не видят, пока администратор не включит. Раздел бери из уже имеющихся (admin_materials, list=arts).',
  input: z.strictObject({
    title: aiText(KB_ARTICLE_TITLE_MAX).min(1).describe('Название'),
    section: aiText(KB_ARTICLE_SECTION_MAX).min(1).describe('Раздел статей'),
    html: aiText(KB_ARTICLE_HTML_MAX)
      .min(1)
      .describe('Текст разметкой из тегов h4, h5, p, ul, ol, li, b; другие теги пропадут'),
  }),
  describe: (a) => a.title,
  run(a, ctx) {
    if (Object.keys(kbArticleProblems(articleInput(a))).length) {
      throw new AiToolError(ctx.t('ai.err.failed'));
    }
    return propose(ctx, articleKind, {
      title: ctx.t('ai.prop.adm.title.article', { название: a.title }),
      lines: [{ entity: 'article', entityId: null, cells: [a.title, a.section, a.html], after: a }],
    });
  },
});

/* ───────────── Справочники и локализация ───────────── */

const DICTS = [...ADMIN_VALUE_DICTS, ...ADMIN_TAX_LISTS, 'texts'] as const;
type DictArg = (typeof DICTS)[number];
const TEXTS = 'texts';
/** Справочник прототипа под именем, которое ИИ видит в admin_dictionary. */
const ioDictOf = (dict: Exclude<DictArg, 'texts'>): IoDict =>
  dict === 'en_rates' ? 'enrates' : dict === 'property_rates' ? 'proprates' : dict;

interface DictLine {
  dict: DictArg;
  field: string;
  value: string;
}
const lineOf = (l: AiProposalLineRow) => l.after as unknown as DictLine;

/** Нынешнее значение поля; `null` — записи или поля нет. Справочник читается один раз на все строки. */
function reader(tx: Tx, t: Tr, today: IsoDate) {
  const cells = new Map<IoDict, ReturnType<typeof readCells>>();
  return async (dict: DictArg, code: string, field: string) => {
    if (dict === TEXTS) {
      const found = await getUiText(tx, DEFAULT_UI_LANGUAGE, code);
      return found && { name: found.section, text: found.text, dated: false };
    }
    const io = ioDictOf(dict);
    if (!cells.has(io)) cells.set(io, readCells(tx, io, t as Translate, today));
    return (await cells.get(io)!)(code, field);
  };
}

/** Записать строку; отказ — причиной словами. Звать в точке сохранения. */
async function write(
  tx: Tx,
  x: DictLine & { code: string },
  t: Tr,
  today: IsoDate,
): Promise<{ from: string; to: string } | { why: string }> {
  if (x.dict === TEXTS) {
    const before = await getUiText(tx, DEFAULT_UI_LANGUAGE, x.code);
    if (!before) return { why: t('ai.prop.gone') };
    const text = x.value.trim();
    if (text === before.text) return { why: t('ai.prop.adm.same') };
    const problem = uiTextProblem(before.text, text);
    if (problem) {
      return {
        why: t(problem.code === 'placeholders' ? 'ai.prop.adm.placeholders' : 'ai.prop.adm.text'),
      };
    }
    const saved = await adminSetUiText(tx, {
      lang: DEFAULT_UI_LANGUAGE,
      key: x.code,
      text,
      version: before.version,
    });
    return saved.ok ? { from: before.text, to: text } : { why: t('ai.prop.changed') };
  }
  const dict = ioDictOf(x.dict);
  const column = cellColumns(dict).find((c) => c.key === x.field);
  if (!column) return { why: t('ai.prop.gone') };
  const saved = await writeCell(
    tx,
    { dict, code: x.code, column, text: x.value },
    t as Translate,
    today,
  );
  if (!saved.ok) return { why: saved.why || t('ai.prop.adm.same') };
  // Сроки несданных отчётов пересчитает очередь, как после загрузки из Excel.
  if (saved.redue) await enqueueDuesRecalc(tx, saved.redue);
  return saved;
}

export const dictKind: AiProposalKind = {
  code: 'dict',
  site: 'ai.chat.site.dict',
  who: 'admin',
  section: 'dicts',
  bell: 'other',
  head: ['ai.prop.adm.col.record', 'ai.prop.adm.col.field', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  always: true,
  async check({ tx, t, today }, lines) {
    const read = reader(tx, t, today);
    const out: { why: string | null; changed?: boolean }[] = [];
    for (const l of lines) {
      const { dict, field } = lineOf(l);
      const now = await read(dict, l.entityId!, field);
      if (!now) out.push({ why: t('ai.prop.gone') });
      else if (now.text === l.before?.text) out.push({ why: null });
      else {
        const why = t('ai.prop.changed_now', { сейчас: now.text || '—' });
        out.push({ why, changed: true });
      }
    }
    return out;
  },
  async apply({ tx, t, today }, line) {
    const code = line.entityId!;
    const saved = await write(tx, { ...lineOf(line), code }, t, today);
    if ('why' in saved) return apiFail(400, 'ai_dict_row', saved.why);
    // Прочитано позже, чем проверено: кто-то успел поправить запись между ними.
    if (saved.from !== line.before?.text) throw new RecordChangedError('platform_dict', code, 0);
    return { resultId: code };
  },
  open: (l) => {
    const { dict } = lineOf(l);
    if (dict === TEXTS) return { k: 'nav', id: 'l10n' };
    const taxes = (ADMIN_TAX_LISTS as readonly string[]).includes(dict);
    return { k: 'nav', id: `pdicts/${taxes ? 'taxes' : dict}` };
  },
};

/** Пробная запись: её отменяет исключение, остаются только «было», «стало» и причина отказа. */
class DryRun extends Error {
  constructor(readonly result: Awaited<ReturnType<typeof write>>) {
    super('dry run');
  }
}
const tryWrite = (tx: Tx, x: DictLine & { code: string }, t: Tr, today: IsoDate) =>
  tx
    .transaction(async (sp): Promise<Awaited<ReturnType<typeof write>>> => {
      throw new DryRun(await write(sp, x, t, today));
    })
    .catch((err: unknown) => {
      if (err instanceof DryRun) return err.result;
      throw err;
    });

const LINES_MAX = 20;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export const proposeDictionaryTool = defineAiTool({
  name: 'admin_propose_dictionary',
  who: 'admin',
  section: 'dicts',
  write: true,
  title: 'ai.tool.admin_propose_dictionary',
  description:
    'Предложить правку записей справочников платформы и текстов интерфейса: ставка, срок, название, пояснение. Правка действует у всех организаций, поэтому всегда ждёт «Принять» администратора. Код записи и поля бери из admin_dictionary; значение пиши так же, как там записано нынешнее («0,5 %», «20»). Связи между записями, включение и отключение, новые записи и «Ставки по датам» — только на экране.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          dict: z.enum(DICTS).describe('Справочник, как в admin_dictionary'),
          code: aiText(200).min(1).describe('Код записи; у texts — ключ текста'),
          field: aiText(100)
            .min(1)
            .default('name')
            .describe('Поле: rate, name, note, dueDay… или заголовок столбца; у texts не нужно'),
          value: aiText(UI_TEXT_MAX_LENGTH).describe('Новое значение'),
        }),
      )
      .min(1)
      .max(LINES_MAX),
  }),
  describe: (a, t) =>
    `${t('ai.args.rows', { n: a.rows.length })}. ${a.rows.map((r) => r.code).join(', ')}`,
  async run({ rows }, ctx) {
    const { deps, caller, t, today } = ctx;
    const lines: AiProposalLineInput[] = [];
    const skipped: string[] = [];
    const taken = new Set<string>();
    await inCallerContext(deps, caller, async (tx) => {
      const read = reader(tx, t, today);
      for (const r of rows) {
        const skip = (why: string) => skipped.push(`${r.code}: ${why}`);
        const texts = r.dict === TEXTS;
        const column = texts
          ? null
          : cellColumn(ioDictOf(r.dict as Exclude<DictArg, 'texts'>), r.field, t as Translate);
        if (!texts && !column) {
          const all = cellColumns(ioDictOf(r.dict as Exclude<DictArg, 'texts'>));
          skip(
            t('ai.prop.adm.no_field', {
              поле: r.field,
              поля: all.map((c) => `${c.key} (${t(c.title)})`).join(', '),
            }),
          );
          continue;
        }
        const field = column?.key ?? 'text';
        const now = await read(r.dict, r.code, field);
        if (!now) {
          skip(t('ai.prop.adm.no_record'));
          continue;
        }
        if (now.dated && field.startsWith('rate')) {
          skip(t('ai.prop.adm.dated'));
          continue;
        }
        const key = `${r.dict}:${r.code}:${field}`;
        if (taken.has(key)) {
          skip(t('ai.prop.adm.twice'));
          continue;
        }
        const tried = await tryWrite(
          tx,
          { dict: r.dict, code: r.code, field, value: r.value },
          t,
          today,
        );
        if ('why' in tried) {
          skip(tried.why);
          continue;
        }
        taken.add(key);
        lines.push({
          entity: 'platform_dict',
          entityId: r.code,
          cells: [
            [r.code, cut(now.name, 60)].filter(Boolean).join(', '),
            column ? t(column.title) : t('ai.col.text'),
            tried.from || '—',
            tried.to || '—',
          ],
          before: { text: now.text },
          after: { dict: r.dict, field, value: r.value },
        });
      }
    });
    return propose(ctx, dictKind, {
      title:
        lines.length === 1
          ? t('ai.prop.adm.title.dict', { запись: lines[0]!.cells[0]! })
          : t('ai.prop.adm.title.dicts', { n: lines.length }),
      lines,
      skipped,
      note: t('ai.prop.adm.dict_note'),
    });
  },
});
