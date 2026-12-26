import { aiRegularContractors } from '@buhuchet/db';
import { AI_PAGE_SIZE, type Translate, isMineOf } from '@buhuchet/domain';
import { z } from 'zod';
import { scopeSqlOf } from '../../contractors/common';
import { inCallerContext, proposalStop } from '../proposals';
import { defineAiTool } from '../tool';
import { pageArg, pageNote } from '../tools/common';
import { cpPicker, picksOf } from './pick';
import { cpTypesKind } from './types';

/** «Проверь мою базу» (П16; прототип v221 `aiTools.base`): у кого нет ГКЭД, телефона или обязательных отчётов. */
export const checkBaseTool = defineAiTool({
  name: 'check_my_contractors',
  who: 'staff',
  section: 'cps',
  title: 'ai.tool.check_my_contractors',
  description:
    'Проверить базу контрагентов: у кого нет ГКЭД, телефона или обязательных отчётов. Вызывай на «проверь мою базу», «у кого чего не хватает». Проверяются контрагенты самого сотрудника, а если за ним никто не закреплён — все доступные; разовых и архивных нет. Самих телефонов в ответе нет.',
  input: z.strictObject({ page: pageArg }),
  describe: (_, t) => t('ai.cps.base.args'),
  async run({ page }, ctx) {
    const { deps, caller, t, today, link } = ctx;
    const { subject } = caller.access!;
    const list = await inCallerContext(deps, caller, async (tx) => {
      const seen = await aiRegularContractors(tx, scopeSqlOf(subject), subject.employeeId);
      const mine = seen.filter((cp) => isMineOf(subject, cp.responsibleEmployeeId));
      const all = mine.length ? mine : seen;
      const picks = await picksOf(tx, all);
      const picker = await cpPicker(
        tx,
        [...picks.values()].map((p) => p.fields),
        { today, t: t as Translate },
      );
      return all.flatMap((cp) => {
        const { fields, assigned } = picks.get(cp.id)!;
        const missing = picker.missing(
          fields,
          assigned.map((a) => a.reportTypeCode),
        );
        const what = [
          !cp.gked && t('ai.cps.base.gked'),
          !cp.phone && t('ai.cps.base.phone'),
          missing.length && t('ai.cps.base.types', { что: picker.shorts(missing) }),
        ].filter((x) => typeof x === 'string');
        return what.length ? [{ cp, what: what.join('; '), missing: missing.length > 0 }] : [];
      });
    });
    if (!list.length) return { answer: { t: t('ai.cps.base.none') }, rows: 0 };
    const items = list.slice((page - 1) * AI_PAGE_SIZE, page * AI_PAGE_SIZE);
    const more = pageNote({ total: list.length, page, items }, t).x;
    const fix =
      list.some((r) => r.missing) && !(await proposalStop(deps, caller, cpTypesKind, t))
        ? t('ai.cps.base.fix')
        : '';
    const x = [more, fix].filter(Boolean).join('\n');
    return {
      answer: {
        t: t('ai.cps.base.some', { n: list.length }),
        head: [t('ai.col.cp'), t('ai.cps.col.miss')],
        rows: items.map((r) => [r.cp.name, r.what]),
        ...(x ? { x } : {}),
      },
      rows: items.length,
      rowLinks: items.map((r) => link(`/app/cps/all?contractor=${r.cp.id}`)),
      links: [{ label: t('ai.link.cps'), url: link('/app/cps/all') }],
    };
  },
});
