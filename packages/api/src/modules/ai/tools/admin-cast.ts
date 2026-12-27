import {
  adminTelegramBroadcastCount,
  aiCastsSince,
  aiOrgName,
  type AiProposalLineRow,
  type Tx,
} from '@buhuchet/db';
import { AI_CAST_DAY, BROADCAST_TEXT_MAX, CAST_TITLE_MAX } from '@buhuchet/domain';
import type { AdminTelegramCastMore } from '@buhuchet/shared';
import { z } from 'zod';
import type { ApiDeps } from '../../../deps';
import { apiFail } from '../../../errors';
import { castMessage, castOptions, sendCast } from '../../admin/telegram-cast';
import {
  aiDayStart,
  inCallerContext,
  lineRefusal,
  propose,
  type AiKindContext,
  type AiProposalKind,
} from '../proposals';
import { AiRefusal, AiToolError, defineAiTool, type Tr } from '../tool';
import { aiText } from './propose-common';

/*
 * Рассылка в Telegram через ИИ (версия 224, П6, решение заказчика 26.12.2026: отправка кнопкой в чате). ИИ только
 * готовит: сообщение уходит после кнопки в окне чата или «Принять» на сайте, и в режиме «Делать сразу» тоже. Кому,
 * сколько получателей и весь текст видны до нажатия; число сменилось — окно показывают заново. Не больше
 * `AI_CAST_DAY` в сутки, отправленное не отозвать.
 */

export interface MailingData {
  /** Пусто — всем пользователям платформы. */
  org: string | null;
  title: string;
  text: string;
  more: AdminTelegramCastMore | null;
  video: string | null;
  /** «Кому» и подписи кнопок — словами, как показали человеку. */
  to: string;
  buttons: string[];
}
export const mailingOf = (l: Pick<AiProposalLineRow, 'after'>) => l.after as unknown as MailingData;
const inputOf = (m: MailingData) => ({ ...m, image: null });

const body = (m: MailingData) => [m.text, ...m.buttons].join('\n');
export const mailingCells = (m: MailingData, count: number, t: Tr): string[] => [
  m.to,
  String(count),
  m.title || t('ai.cast.no_title'),
  body(m),
];

/** Почему эту рассылку сейчас не отправить; иначе — сколько получателей. */
async function ready(
  ctx: AiKindContext,
  m: MailingData,
  options?: { lock?: boolean },
): Promise<{ why: string } | { count: number }> {
  const { deps, tx, t, today } = ctx;
  if ((await aiCastsSince(tx, aiDayStart(today), options)) >= AI_CAST_DAY) {
    return { why: t('ai.cast.limit', { n: AI_CAST_DAY }) };
  }
  try {
    await castMessage(deps, tx, inputOf(m));
  } catch (err) {
    return { why: (await lineRefusal(err, t)).why };
  }
  const count = await adminTelegramBroadcastCount(tx, m.org);
  if (count === null) return { why: t('err.broadcast_org') };
  return count ? { count } : { why: t('err.cast_empty') };
}

export const mailingKind: AiProposalKind = {
  code: 'cast',
  who: 'admin',
  section: 'cast',
  bell: 'other',
  head: ['ai.cast.col.to', 'ai.cast.col.count', 'ai.cast.col.title', 'ai.cast.col.text'],
  always: true,
  siteFromCode: 'ai.chat.site.cast',
  async check(ctx, lines) {
    const out: { why: string | null }[] = [];
    for (const l of lines) {
      const r = await ready(ctx, mailingOf(l));
      out.push({ why: 'why' in r ? r.why : null });
    }
    return out;
  },
  async apply(ctx, line) {
    const m = mailingOf(line);
    const r = await ready(ctx, m, { lock: true });
    if ('why' in r) return apiFail(409, 'ai_cast', r.why);
    if (ctx.seal !== undefined && ctx.seal !== String(r.count)) {
      return apiFail(409, 'ai_cast', ctx.t('ai.cast.count_changed'));
    }
    const sent = await sendCast(ctx.deps, ctx.tx, { ...inputOf(m), org: m.org }, ctx.t);
    if (sent === null) return apiFail(409, 'broadcast_org', ctx.t('err.broadcast_org'));
    return { resultId: m.org ?? 'all', cells: mailingCells(m, sent, ctx.t) };
  },
  async hints(ctx, lines) {
    const m = lines[0] && mailingOf(lines[0]);
    const count = m ? await adminTelegramBroadcastCount(ctx.tx, m.org) : null;
    return [
      ...(count === null ? [] : [ctx.t('ai.cast.count_now', { n: count })]),
      ctx.t('ai.cast.no_way_back'),
    ];
  },
  async chatText({ tx, t }, line) {
    const m = mailingOf(line);
    const count = String((await adminTelegramBroadcastCount(tx, m.org)) ?? 0);
    return {
      seal: count,
      text: [
        t('ai.cast.win_to', { кому: m.to.replace(/\s+/g, ' ') }),
        t('ai.cast.win_count', { n: count }),
        '',
        ...(m.title ? [m.title] : []),
        m.text,
        ...(m.buttons.length ? ['', ...m.buttons] : []),
      ].join('\n'),
    };
  },
  async extra(_ctx, p) {
    const line = p.state === 'wait' ? p.lines.find((l) => l.state === 'wait') : null;
    if (!line) return {};
    const { org, title, text, more, video } = mailingOf(line);
    return { cast: { org, title, text, more, video } };
  },
  open: () => ({ k: 'nav', id: 'tg/log' }),
};

/** Подписи кнопок «Подробнее» и «Смотреть видео»: только на то, что можно отправить всем. */
export async function buttonsOf(
  deps: ApiDeps,
  tx: Tx,
  a: { more: AdminTelegramCastMore | null; video: string | null },
  t: Tr,
): Promise<{ buttons: string[]; video: string | null }> {
  if (!a.more && !a.video) return { buttons: [], video: null };
  const asked = a.more?.kind === 'news' ? a.more.id : null;
  const o = await castOptions(tx, deps.clock.now(), asked);
  const buttons: string[] = [];
  let { video } = a;
  if (a.more?.kind === 'news') {
    const n = o.news.find((x) => x.id === a.more!.id);
    if (!n) throw new AiToolError(t('err.cast_more'));
    buttons.push(t('ai.cast.more_news', { название: n.title }));
    video ??= n.video;
  } else if (a.more) {
    const art = o.articles.find((x) => x.id === a.more!.id);
    if (!art) throw new AiToolError(t('err.cast_more'));
    buttons.push(t('ai.cast.more_article', { название: art.title }));
  }
  if (video) {
    const v = o.videos.find((x) => x.id === video);
    if (!v) throw new AiToolError(t('err.cast_video'));
    buttons.push(t('ai.cast.video', { название: v.title }));
  }
  return { buttons, video };
}

const recordId = (what: string) => aiText(100).min(1).describe(what);

export const proposeMailingTool = defineAiTool({
  name: 'admin_propose_mailing',
  who: 'admin',
  section: 'cast',
  write: true,
  title: 'ai.tool.admin_propose_mailing',
  description:
    'Подготовить рассылку в Telegram: всем пользователям платформы или одной организации. Сам ты ничего не отправляешь: администратор видит весь текст и число получателей и нажимает кнопку. Не больше трёх рассылок через ИИ в сутки, отправленное не отозвать. Кнопка «Подробнее» ведёт на опубликованную новость или статью, коды — из admin_materials; видео новости добавляется само. Картинку администратор добавит на сайте. Не пиши о том, чего на платформе нет.',
  input: z.strictObject({
    to: z
      .union([z.literal('all'), z.uuid()])
      .describe('Кому: all — всем пользователям, иначе код организации из admin_organizations'),
    title: aiText(CAST_TITLE_MAX).default('').describe('Заголовок, можно без него'),
    text: aiText(BROADCAST_TEXT_MAX).min(1).describe('Текст сообщения, без разметки'),
    more: z
      .strictObject({ kind: z.enum(['news', 'article']), id: recordId('Код записи') })
      .optional()
      .describe('Кнопка «Подробнее»'),
    video: recordId('Код видео из admin_materials, list=videos')
      .optional()
      .describe('Кнопка «Смотреть видео»'),
  }),
  describe: (a, t) => [t(a.to === 'all' ? 'ai.cast.all' : 'ai.args.org_one'), a.title].join('. '),
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const { data, count } = await inCallerContext(deps, caller, async (tx) => {
      const org = a.to === 'all' ? null : a.to;
      const name = org ? await aiOrgName(tx, org) : t('ai.cast.all');
      if (!name) throw new AiToolError(t('err.broadcast_org'));
      const more = a.more ?? null;
      const found = await buttonsOf(deps, tx, { more, video: a.video ?? null }, t);
      const data: MailingData = { org, title: a.title, text: a.text, more, to: name, ...found };
      const r = await ready({ deps, tx, caller, t, today }, data);
      if ('why' in r) throw new AiRefusal(r.why);
      return { data, count: r.count };
    });
    return propose(ctx, mailingKind, {
      title: t('ai.cast.prop', { что: data.title || data.text.split('\n')[0]!.slice(0, 60) }),
      lines: [
        {
          entity: 'telegram_broadcast',
          entityId: data.org ?? 'all',
          cells: mailingCells(data, count, t),
          after: { ...data },
        },
      ],
    });
  },
});
