import {
  helpMap,
  helpScore,
  helpStems,
  type HelpAccess,
  type HelpSpot,
  type PermissionId,
} from '@buhuchet/domain';
import { aiPermissionName } from '@buhuchet/db';
import { KbArticleList, KbShowContent, KbState, MeResponse, VideoCatalog } from '@buhuchet/shared';
import { z } from 'zod';
import { AiToolError, defineAiTool, type AiToolContext, type Tr } from '../tool';

/*
 * Вопросы о самой платформе (доработки 25.12.2026, П10; прототип v221 `aiHelp`): карта экранов из списка меню,
 * статьи, уроки с «Показать как» и видео, которые видит сам сотрудник. Закрытый экран называет, какого права
 * не хватает; нет ответа — ссылка на запрос администратору с уже вписанным вопросом.
 */

const QUESTION_MAX = 300;
/** Экранов и материалов в ответе: ближайшие к вопросу. */
const SPOTS = 3;
const MATERIALS = 6;
const ABOUT_MAX = 400;
const ARTICLE_PART = 12_000;
/** Слова нашлись только в тексте статьи: она ниже той, что названа по вопросу. */
const BODY_WEIGHT = 0.6;

const articlePath = (id: string) => `/app/kb/arts?article=${encodeURIComponent(id)}`;
export const askPath = (question: string) => `/app/home/today?ask=${encodeURIComponent(question)}`;

async function stopText(ctx: AiToolContext, spot: HelpSpot): Promise<string | null> {
  const { t } = ctx;
  if (!spot.stop) return null;
  if (spot.stop.why === 'owner') return t('ai.help.owner');
  if (spot.stop.why === 'feature') return t('ai.help.feature');
  return t('ai.help.right', { право: await aiPermissionName(ctx.deps.db, spot.stop.permission) });
}

function spotName(spot: HelpSpot, t: Tr): string {
  if (spot.place) return t(`ai.map.${spot.place.id}.p`);
  const title = moduleTitle(spot.module, t);
  if (!spot.tab) return title;
  return `${title} → ${t(spot.tab.label ?? `tab.${spot.module}.${spot.tab.id}`)}`;
}

/** Ключи названий модулей в словаре — не все по коду модуля. */
const MODULE_KEYS: Readonly<Record<HelpSpot['module'], string>> = {
  home: 'nav.home',
  cps: 'nav.counterparties',
  reports: 'nav.reports',
  fin: 'nav.finance',
  projects: 'nav.projects',
  kpi: 'nav.indicators',
  tasks: 'nav.tasks',
  files: 'nav.files',
  dm: 'nav.dm',
  ma: 'nav.mgmt',
  staff: 'nav.staff',
  dicts: 'nav.dicts',
  org: 'nav.org',
  kb: 'kb.title',
};
const moduleTitle = (id: HelpSpot['module'], t: Tr) => t(MODULE_KEYS[id]);

/** Самое близкое к вопросу место текста — для столбца «О чём». */
function excerpt(text: string, question: ReadonlySet<string>): string {
  const parts = text.split(/(?<=[.!?…])\s+|\n+/).filter(Boolean);
  let best = 0;
  let top = -1;
  parts.forEach((p, i) => {
    const words = new Set(helpStems(p));
    const n = [...question].filter((w) => words.has(w)).length;
    if (n > top) [top, best] = [n, i];
  });
  const out = parts.slice(best, best + 3).join(' ');
  return out.length > ABOUT_MAX ? `${out.slice(0, ABOUT_MAX - 1)}…` : out;
}

export const platformHelpTool = defineAiTool({
  name: 'platform_help',
  who: 'staff',
  section: 'help',
  title: 'ai.tool.platform_help',
  description:
    'Ответы о самой программе Buhuchet.kg: где находится экран или кнопка, как что-то сделать, какое право нужно. Ищет по карте экранов, статьям «Базы знаний», урокам и видео. Вызывай на вопросы «где это», «как сделать», «почему не вижу». Полный текст статьи даёт platform_article. Если ответа нет, так и скажи и предложи отправить вопрос администратору платформы по ссылке из ответа.',
  input: z.strictObject({
    question: z
      .string()
      .trim()
      .min(1)
      .max(QUESTION_MAX)
      .describe('Вопрос сотрудника его словами, без лишнего: «где включить страницу контрагента»'),
  }),
  describe: (a) => a.question,
  async run({ question }, ctx) {
    const { t } = ctx;
    const [me, arts, kb, videos, shows] = await Promise.all([
      ctx.get(MeResponse, '/auth/me'),
      ctx.get(KbArticleList, '/kb/articles'),
      ctx.get(KbState, '/kb/me'),
      ctx.get(VideoCatalog, '/kb/videos/all'),
      ctx.get(KbShowContent, '/kb/shows'),
    ]);
    const words = new Set(helpStems(question));
    const permissions = new Set<string>(me.permissions);
    const access: HelpAccess = {
      isOwner: me.employee?.isOwner === true,
      reportConfirm: me.reportConfirm,
      can: (p: PermissionId) => permissions.has(p),
      feature: (f) => me.features[f] === true,
    };
    const about = (s: HelpSpot) =>
      s.place
        ? t(`ai.map.${s.place.id}.x`)
        : ((s.tab && shows.ui.tabs?.[`${s.module}.${s.tab.id}`]) ?? t(`nav.desc.${s.module}`));
    const spots = helpMap(access)
      .map((spot) => ({
        spot,
        // Своё место точнее вкладки меню (прототип: `auto` − 0,05).
        score: spot.place
          ? helpScore(words, `${spot.place.words} ${spotName(spot, t)}`)
          : helpScore(
              words,
              `${spotName(spot, t)} ${spot.tab ? '' : t(`nav.desc.${spot.module}`)}`,
            ) - 0.05,
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, SPOTS)
      .map((x) => x.spot);

    const articles = arts.items.map((a) => ({
      score: Math.max(helpScore(words, a.title), helpScore(words, a.text) * BODY_WEIGHT),
      cells: [t('ai.help.kind_article'), a.title, excerpt(a.text, words), a.id],
      url: ctx.link(articlePath(a.id)),
    }));
    const steps = kb.lessons
      .flatMap((l) => l.steps)
      .map((s) => ({
        score: helpScore(words, `${s.title} ${s.why}`),
        cells: [t('ai.help.kind_step'), s.title, s.why, ''],
        url: ctx.link(`/app/kb/lessons?step=${encodeURIComponent(s.id)}`),
      }));
    const films = videos.items.map((v) => ({
      score: helpScore(words, `${v.title} ${v.description}`),
      cells: [t('ai.help.kind_video'), v.title, v.description, ''],
      url: ctx.link(`/app/kb/video?video=${encodeURIComponent(v.id)}`),
    }));
    const materials = [...articles, ...steps, ...films]
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MATERIALS);

    const [best, ...more] = spots;
    const ask = { label: t('ai.help.ask'), url: ctx.link(askPath(question)) };
    if (!best && !materials.length) {
      return {
        answer: { t: t('ai.help.none'), x: t('ai.help.none_x') },
        rows: 0,
        links: [ask],
      };
    }
    const rows = [
      ...(await Promise.all(
        more.map(async (s) => ({
          cells: [
            t('ai.help.kind_screen'),
            spotName(s, t),
            [about(s), await stopText(ctx, s)].filter(Boolean).join(' '),
            '',
          ],
          url: s.stop ? null : ctx.link(s.path),
        })),
      )),
      ...materials,
    ];
    const table = {
      ...(rows.length && {
        head: [t('ai.col.material'), t('ai.col.name'), t('ai.col.about'), t('ai.col.code')],
        rows: rows.map((r) => r.cells),
      }),
      ...(materials.some((m) => m.cells[3]) && { x: t('ai.help.more') }),
    };
    const rowLinks = rows.map((r) => r.url);
    if (!best) {
      return {
        answer: { t: t('ai.help.found'), ...table },
        rows: rows.length,
        rowLinks,
        links: [ask],
      };
    }
    const stop = await stopText(ctx, best);
    const article = arts.items.find((a) => a.id === best.article);
    return {
      answer: {
        t: [`${spotName(best, t)}.`, stop, about(best)].filter(Boolean).join(' '),
        ...table,
      },
      rows: rows.length + 1,
      rowLinks,
      links: [
        ...(stop ? [] : [{ label: t('ai.help.open'), url: ctx.link(best.path) }]),
        ...(article
          ? [
              {
                label: t('ai.help.article', { статья: article.title }),
                url: ctx.link(articlePath(article.id)),
              },
            ]
          : []),
      ],
    };
  },
});

export const platformArticleTool = defineAiTool({
  name: 'platform_article',
  who: 'staff',
  section: 'help',
  title: 'ai.tool.platform_article',
  description:
    'Полный текст статьи «Базы знаний» Buhuchet.kg по коду из platform_help. Вызывай, когда отрывка мало, чтобы объяснить по шагам.',
  input: z.strictObject({
    code: z.string().min(1).max(64).describe('Код статьи из ответа platform_help'),
    part: z.number().int().min(1).max(20).default(1).describe('Часть длинной статьи'),
  }),
  describe: (a, t) => t('ai.args.article', { статья: a.code }),
  async run({ code, part }, ctx) {
    const { items } = await ctx.get(KbArticleList, '/kb/articles');
    const a = items.find((x) => x.id === code);
    if (!a) throw new AiToolError(ctx.t('ai.help.no_article'));
    const parts = Math.max(1, Math.ceil(a.text.length / ARTICLE_PART));
    const from = (Math.min(part, parts) - 1) * ARTICLE_PART;
    return {
      answer: {
        t: `${a.title}\n\n${a.text.slice(from, from + ARTICLE_PART)}`,
        ...(parts > 1 && { x: ctx.t('ai.help.part', { n: Math.min(part, parts), всего: parts }) }),
      },
      rows: 1,
      links: [
        { label: ctx.t('ai.help.article', { статья: a.title }), url: ctx.link(articlePath(a.id)) },
      ],
    };
  },
});
