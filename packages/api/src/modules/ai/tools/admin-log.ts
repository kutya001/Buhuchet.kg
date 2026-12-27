import { AI_LOG_RESULTS, type AiLogResult } from '@buhuchet/domain';
import { AiLogList } from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool } from '../tool';
import { dash, describeList, listQuery, moment, page, searchArg, table } from './admin-common';

const day = z.iso.date().optional();

/** Строки решений названы по предложению: в названии бывает текст задачи или имя клиента организации. */
const DECISIONS: ReadonlySet<AiLogResult> = new Set([
  'accepted',
  'accepted_chat',
  'rejected',
  'direct',
  'sent',
]);

/**
 * «Журнал ИИ» администратора (П12, решение заказчика 25.12.2026): ИИ получает только строки — кто, когда, что
 * запросил и чем кончилось. Ответов, условий и названий предложений здесь нет, и поиск по ним не идёт: по
 * совпадению их можно было бы угадать.
 */
export const adminAiLogTool = defineAiTool({
  name: 'admin_ai_log',
  who: 'admin',
  section: 'log',
  title: 'ai.tool.admin_ai_log',
  description:
    'Журнал обращений ИИ всей платформы, только строки: когда, организация, сотрудник, что запросил, итог, сколько строк получил. Без дат — за сегодня. Сами ответы администратор видит только в Админке. Вызывай на «кто сегодня пользовался ИИ», «какие отказы у ИИ».',
  input: z.strictObject({
    from: day.describe('С какого дня, ГГГГ-ММ-ДД; по умолчанию сегодня'),
    to: day.describe('По какой день, ГГГГ-ММ-ДД; по умолчанию сегодня'),
    result: z
      .enum(AI_LOG_RESULTS)
      .optional()
      .describe('Итог: refused — отказ, error — ошибка, proposal — предложение и другие'),
    q: searchArg.describe('Часть названия организации или имени сотрудника'),
    page,
  }),
  describe: (a, t) =>
    [
      a.from || a.to
        ? t('ai.adm.log_days', { с: a.from ?? '…', по: a.to ?? '…' })
        : t('ai.adm.log_today'),
      a.result ? t(`ai.log.res.${a.result}`) : '',
      describeList(a, t),
    ]
      .filter(Boolean)
      .join('. '),
  async run(a, ctx) {
    const { t, today } = ctx;
    const range =
      a.from || a.to
        ? { ...(a.from && { from: a.from }), ...(a.to && { to: a.to }) }
        : { from: today, to: today };
    const list = await ctx.get(AiLogList, '/admin/ai/log', {
      ...listQuery({
        page: a.page,
        q: a.q,
        filters: {
          at: { type: 'date', ...range },
          ...(a.result && { res: { type: 'enum', vals: [a.result] } }),
        },
      }),
      qcols: 'org,who',
    });
    return table(t, list, {
      found: t('ai.adm.log_found', { n: list.total }),
      none: t('ai.adm.log_none'),
      head: ['at', 'org', 'who', 'q', 'res', 'rows'].map((k) => t(`ai.log.col.${k}`)),
      row: (x) => [
        moment(x.at),
        x.orgName,
        x.person,
        DECISIONS.has(x.result) ? t('ai.adm.log_decision') : x.title,
        t(`ai.log.res.${x.result}`),
        dash(x.rows),
      ],
      links: [{ label: t('ai.link.adm_log'), url: ctx.link('/app/ai/log') }],
    });
  },
});
