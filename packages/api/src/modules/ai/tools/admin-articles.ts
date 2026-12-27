import {
  adminKbArticles,
  adminKbArticleSave,
  aiUndoRows,
  markAiUndone,
  type AdminKbArticle,
  type AiProposalLineInput,
  type AiProposalLineRow,
  type Tx,
} from '@buhuchet/db';
import { KB_ARTICLE_HTML_MAX, RecordChangedError } from '@buhuchet/domain';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { articleBody } from '../../kb/articles';
import { inCallerContext, propose, type AiProposalKind } from '../proposals';
import { AiToolError, defineAiTool, type Tr } from '../tool';
import { aiText } from './propose-common';

/*
 * Статья «Базы знаний» для ИИ администратора (версия 224, П6; прототип v224 `AIA_TOOLS.artget`, `AIA_ROW.art`):
 * полный текст и правка имеющейся. Правка — замена точных кусков; до «Принять» пользователи видят прежний текст,
 * одобряют только на сайте, где есть готовый вид и «Вернуть прежний текст».
 */

const EDITS_MAX = 20;
const FRAGMENT_MAX = 10_000;
const articleId = aiText(60).min(1).describe('Код статьи из admin_materials, list=arts');

const articleBy = async (tx: Tx, id: string): Promise<AdminKbArticle | null> =>
  (await adminKbArticles(tx)).find((a) => a.id === id) ?? null;

const once = (html: string, part: string) => {
  const at = html.indexOf(part);
  return at >= 0 && html.indexOf(part, at + 1) < 0;
};
const swap = (html: string, e: Edit) => html.replace(e.was, () => e.to);

interface Edit {
  was: string;
  to: string;
}
const editOf = (l: Pick<AiProposalLineRow, 'after'>) => l.after as unknown as Edit;

/** Текст без тегов: ни одного «<» из разметки не остаётся, даже у тега в теге. */
const noTags = (html: string) =>
  html
    .split('<')
    .map((part, i) => (i ? part.slice(part.indexOf('>') + 1) : part))
    .join('');

/** Разметка куска — словами для таблицы; изменилась только она — показать её саму. */
const plain = (html: string) =>
  noTags(html.replace(/<\/(p|li|h\d)>|<br\s*\/?>/g, '$&\n'))
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .replace(/\n{2,}/g, '\n')
    .trim();
function wasTo({ was, to }: Edit): [string, string] {
  const [a, b] = [plain(was), plain(to)];
  return a === b ? [was, to || '—'] : [a || '—', b || '—'];
}

export const articleEditKind: AiProposalKind = {
  code: 'art',
  site: 'ai.chat.site.art',
  who: 'admin',
  section: 'arts',
  bell: 'other',
  head: ['ai.prop.adm.col.article', 'ai.prop.adm.col.field', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  always: true,
  async check({ tx, t }, lines) {
    const all = new Map((await adminKbArticles(tx)).map((a) => [a.id, a]));
    return lines.map((l) => {
      const a = all.get(l.entityId!);
      if (!a) return { why: t('ai.prop.gone') };
      return a.version === l.before?.version && a.html.includes(editOf(l).was)
        ? { why: null }
        : { why: t('ai.art.changed'), changed: true };
    });
  },
  async apply({ tx }, line) {
    const a = await articleBy(tx, line.entityId!);
    const edit = editOf(line);
    // Версию сверила `check`; соседняя строка того же предложения её уже подняла, поэтому здесь — сам кусок.
    if (!a || !once(a.html, edit.was)) throw new RecordChangedError('platform_dict', 'kbarts', 0);
    const html = swap(a.html, edit);
    const saved = await adminKbArticleSave(tx, a.id, { ...a, html }, a.version);
    if (!saved.ok) throw new RecordChangedError('platform_dict', 'kbarts', 0);
    return { resultId: a.id, undo: { from: { html: a.html }, to: { html } } };
  },
  hints: async ({ t }) => [t('ai.art.hint')],
  async extra({ tx }, p) {
    const a = p.lines[0] && (await articleBy(tx, p.lines[0].entityId!));
    if (!a) return {};
    const waiting = p.lines.filter((l) => l.state === 'wait');
    const html = waiting.reduce((h, l) => swap(h, editOf(l)), a.html);
    // Предпросмотр — глазами администратора платформы, как на экране «Статьи».
    const seen = { admin: true, can: () => true };
    return {
      preview: await articleBody(tx, { ...a, html }, false, seen),
      restore: p.state === 'done' && (await backOf(tx, p.id, a)) !== null,
    };
  },
  async restore({ tx, t }, p) {
    const a = p.lines[0] && (await articleBy(tx, p.lines[0].entityId!));
    const back = a && (await backOf(tx, p.id, a));
    if (!a || !back) return apiFail(409, 'ai_no_restore', t('ai.undo.changed'));
    for (const id of back.lines) {
      if (!(await markAiUndone(tx, id))) return apiFail(409, 'ai_no_restore', t('ai.undo.changed'));
    }
    const saved = await adminKbArticleSave(tx, a.id, { ...a, html: back.html }, a.version);
    if (!saved.ok) throw new RecordChangedError('platform_dict', 'kbarts', 0);
  },
};

/** Прежний текст, если статью после этой правки не меняли и её ещё не возвращали. */
async function backOf(
  tx: Tx,
  proposalId: string,
  a: AdminKbArticle,
): Promise<{ html: string; lines: string[] } | null> {
  const rows = (await aiUndoRows(tx, proposalId)).filter((r) => r.undo);
  const last = rows.at(-1);
  if (!last || rows.some((r) => r.undoneAt) || last.undo!.to.html !== a.html) return null;
  return { html: String(rows[0]!.undo!.from.html), lines: rows.map((r) => r.lineId) };
}

export const adminArticleTool = defineAiTool({
  name: 'admin_article',
  who: 'admin',
  section: 'kb',
  title: 'ai.tool.admin_article',
  description:
    'Полный текст одной статьи «Базы знаний» с разметкой. Вызывай перед правкой статьи: куски для admin_propose_article_edit бери отсюда буква в букву.',
  input: z.strictObject({ id: articleId }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run({ id }, ctx) {
    const { t } = ctx;
    const a = await inCallerContext(ctx.deps, ctx.caller, (tx) => articleBy(tx, id));
    if (!a) throw new AiToolError(t('ai.prop.gone'));
    return {
      answer: { t: `${a.t} (${a.sec}, ${t(a.active ? 'ai.adm.on' : 'ai.adm.off')})`, x: a.html },
      rows: 1,
      links: [{ label: t('ai.link.adm_kb'), url: ctx.link('/app/kbadm/arts') }],
    };
  },
});

export const proposeArticleEditTool = defineAiTool({
  name: 'admin_propose_article_edit',
  who: 'admin',
  section: 'arts',
  write: true,
  title: 'ai.tool.admin_propose_article_edit',
  description:
    'Предложить правку имеющейся статьи «Базы знаний»: что заменить и на что. `was` — кусок разметки из admin_article буква в букву, в статье он должен встречаться один раз; лучше абзац целиком. Пользователи видят прежний текст, пока администратор не примет правку на сайте. Метки kb-video, kb-screen и kb-learn не трогай.',
  input: z.strictObject({
    id: articleId,
    edits: z
      .array(
        z.strictObject({
          was: z.string().min(1).max(FRAGMENT_MAX).describe('Прежний кусок с разметкой'),
          to: z
            .string()
            .max(FRAGMENT_MAX)
            .refine((s) => !s.includes('\u0000'))
            .describe('Новый кусок: теги h4, h5, p, ul, ol, li, b; пусто — убрать'),
        }),
      )
      .min(1)
      .max(EDITS_MAX),
  }),
  describe: (a, t) =>
    `${t('ai.args.id', { код: a.id })}. ${t('ai.args.rows', { n: a.edits.length })}`,
  async run(a, ctx) {
    const { t } = ctx;
    const art = await inCallerContext(ctx.deps, ctx.caller, (tx) => articleBy(tx, a.id));
    if (!art) throw new AiToolError(t('ai.prop.gone'));
    const lines: AiProposalLineInput[] = [];
    const skipped: string[] = [];
    let { html } = art;
    a.edits.forEach((e, i) => {
      const why = editProblem(art.html, html, e, t);
      if (why) return skipped.push(t('ai.art.skip', { n: i + 1, причина: why }));
      html = swap(html, e);
      return lines.push({
        entity: 'kb_article',
        entityId: art.id,
        cells: [art.t, t('ai.art.part'), ...wasTo(e)],
        before: { version: art.version },
        after: { ...e },
      });
    });
    if (html.length > KB_ARTICLE_HTML_MAX) throw new AiToolError(t('ai.prop.adm.text'));
    return propose(ctx, articleEditKind, {
      title: t('ai.art.prop', { название: art.t }),
      lines,
      skipped,
    });
  },
});

/** Кусок ищут и в самой статье, и после предыдущих правок: человек может принять не все строки. */
function editProblem(original: string, now: string, e: Edit, t: Tr): string | null {
  if (e.was === e.to) return t('ai.prop.adm.same');
  if (!original.includes(e.was) || !now.includes(e.was)) return t('ai.art.not_found');
  return once(original, e.was) && once(now, e.was) ? null : t('ai.art.many');
}
