import {
  changeService,
  servicePeriodsOf,
  type AiProposalLineInput,
  type ServiceAction,
  type ServicePeriodRow,
} from '@buhuchet/db';
import {
  inService,
  monthLabelGen,
  pause,
  plannedPause,
  RecordChangedError,
  resume,
  SERVICE_MESSAGES,
  skippedMonths,
  type Translate,
  type YearMonth,
} from '@buhuchet/domain';
import { z } from 'zod';
import { scopeSqlOf } from '../../contractors/common';
import { serviceFail, serviceTextsOf } from '../../contractors/service';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { monthArg } from '../tools/find-contractor';
import { aiText, contractorsOf, innArg } from '../tools/propose-common';
import { CP_LINES_MAX, OK, openCp, rowsOf, rowStop, same, titleOf } from './common';

/*
 * «Приостановить или возобновить обслуживание» (П14; прототип v222 `AI_ROW.cp_pause`): всегда ждёт «Принять»,
 * пишет `changeService` — код экрана «Обслуживание». Отмена — откат: нужны право «Откат статусов» и причина.
 */

interface Change {
  on: boolean;
  from: YearMonth;
  till: YearMonth | null;
  why: string;
}
const changeOf = (l: { after: Record<string, unknown> }) => l.after as unknown as Change;

/** Приостановлен или приостановка запланирована (прототип `cpPauseOf`). */
const paused = (periods: readonly ServicePeriodRow[], month: YearMonth) =>
  !inService(periods, month) || !!plannedPause({ archived: false, periods }, month);

/** Почему сейчас нельзя: слова прототипа, остальное — правило экрана. */
function problem(
  periods: readonly ServicePeriodRow[],
  ch: Change,
  month: YearMonth,
  t: Tr,
): { why: string; changed?: boolean } | null {
  if (ch.from < month) return { why: t('ai.cps.why.past') };
  if (ch.till && ch.till <= ch.from) return { why: t('ai.cps.why.till') };
  if (paused(periods, month) !== ch.on) {
    return { why: t(ch.on ? 'ai.cps.why.served' : 'ai.cps.why.paused'), changed: true };
  }
  const next = ch.on ? resume(periods, ch.from, month) : pause(periods, ch.from, ch.till, month);
  return next.ok ? null : { why: SERVICE_MESSAGES[next.code] };
}

async function change(ctx: AiKindContext, id: string, action: ServiceAction) {
  const { tx, caller, t, today } = ctx;
  try {
    await changeService(tx, id, action, {
      today,
      scope: scopeSqlOf(caller.access!.subject),
      version: null,
      texts: serviceTextsOf(t as Translate),
    });
  } catch (err) {
    serviceFail(err);
  }
}

const periodsOf = async (ctx: AiKindContext, id: string) =>
  (await servicePeriodsOf(ctx.tx, [id])).get(id)!;

export const cpPauseKind: AiProposalKind = {
  code: 'cp_pause',
  who: 'staff',
  act: 'cp_pause',
  section: 'cps',
  bell: 'other',
  head: ['ai.col.cp', 'ai.cps.col.what', 'ai.prop.col.was', 'ai.prop.col.to', 'ai.cps.col.reason'],
  diff: true,
  async check(ctx, lines) {
    const { t, tx, today } = ctx;
    const rows = await rowsOf(ctx, lines);
    const periods = await servicePeriodsOf(tx, [...rows.keys()]);
    return lines.map((l) => {
      const row = rows.get(l.entityId ?? '');
      const stop = rowStop(row, t) ?? (row!.kind === 'oneoff' ? t('ai.cps.why.oneoff') : null);
      if (stop) return { why: stop };
      return problem(periods.get(row!.id)!, changeOf(l), today.slice(0, 7), t) ?? OK;
    });
  },
  async apply(ctx, line) {
    const id = line.entityId!;
    const { on, from, till, why } = changeOf(line);
    const was = await periodsOf(ctx, id);
    await change(
      ctx,
      id,
      on ? { kind: 'resume', from } : { kind: 'pause', from, resume: till, reason: why },
    );
    return {
      resultId: id,
      undo: { from: { periods: was }, to: { periods: await periodsOf(ctx, id) } },
    };
  },
  undo: {
    async now(ctx, lines) {
      const rows = await rowsOf(ctx, lines);
      const periods = await servicePeriodsOf(ctx.tx, [...rows.keys()]);
      return lines.map((l) => {
        const row = rows.get(l.entityId ?? '');
        return row && row.serviceStatus !== 'archived' ? { periods: periods.get(row.id)! } : null;
      });
    },
    async revert(ctx, line, reason) {
      const id = line.entityId!;
      const month = ctx.today.slice(0, 7);
      const periods = await periodsOf(ctx, id);
      if (changeOf(line).on) {
        const back = line.undo.from.periods as ServicePeriodRow[];
        await change(ctx, id, { kind: 'restore', reason, periods: back });
      } else if (plannedPause({ archived: false, periods }, month)) {
        await change(ctx, id, { kind: 'cancel_pause', reason });
      } else {
        // Пропущенные месяцы возвращаются все: «как было» — это обслуживание без перерыва.
        const fill = skippedMonths(periods, month);
        await change(ctx, id, { kind: 'rollback', reason, fill });
      }
      if (!same(await periodsOf(ctx, id), line.undo.from.periods)) {
        throw new RecordChangedError('contractor', id, 0);
      }
    },
  },
  open: openCp,
};

export const proposeCpPauseTool = defineAiTool({
  name: 'propose_contractor_service',
  who: 'staff',
  section: 'cps',
  act: 'cp_pause',
  title: 'ai.tool.propose_contractor_service',
  description:
    'Предложить приостановить обслуживание контрагента с месяца или возобновить его. Контрагент — по ИНН. Прошедшие месяцы не меняются. Всегда ждёт «Принять». Архив и удаление через ИИ недоступны.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          action: z
            .enum(['pause', 'resume'])
            .describe('pause — приостановить, resume — возобновить'),
          month: monthArg.describe('С какого месяца, ГГГГ-ММ: текущий или будущий'),
          resumeMonth: monthArg
            .optional()
            .describe('Только для pause: с какого месяца возобновить, ГГГГ-ММ'),
          reason: aiText(300).optional().describe('Причина приостановки'),
        }),
      )
      .min(1)
      .max(CP_LINES_MAX),
  }),
  describe: (a, t) =>
    a.rows.length === 1
      ? t('ai.args.inn', { инн: a.rows[0]!.inn })
      : t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t, today } = ctx;
    const month = today.slice(0, 7);
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const cpOf = await contractorsOf(
        tx,
        rows.map((r) => r.inn),
        scopeSqlOf(caller.access!.subject),
        t,
      );
      const found = rows.map((r) => cpOf(r.inn));
      const records = await rowsOf(
        { tx, caller },
        found.map((c) => ({ entityId: typeof c === 'string' ? null : c.id })),
      );
      const periods = await servicePeriodsOf(tx, [...records.keys()]);
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      const seen = new Set<string>();
      for (const [i, r] of rows.entries()) {
        const cp = found[i]!;
        if (typeof cp === 'string') {
          skipped.push(cp);
          continue;
        }
        if (seen.has(cp.id)) {
          skipped.push(t('ai.cps.skip.twice', { кто: cp.name }));
          continue;
        }
        seen.add(cp.id);
        const on = r.action === 'resume';
        const ch: Change = {
          on,
          from: r.month,
          till: on ? null : (r.resumeMonth ?? null),
          why: on ? '' : (r.reason ?? ''),
        };
        const почему =
          records.get(cp.id)!.kind === 'oneoff'
            ? t('ai.cps.why.oneoff')
            : problem(periods.get(cp.id)!, ch, month, t)?.why;
        if (почему) {
          skipped.push(
            t('ai.cps.skip.cp', { кто: cp.name, почему: почему.replace(/^изменилось: /, '') }),
          );
          continue;
        }
        const с = monthLabelGen(ch.from);
        lines.push({
          entity: 'contractor',
          entityId: cp.id,
          cells: [
            cp.name,
            t('ai.cps.v.service'),
            t(on ? 'ai.cps.v.paused' : 'ai.cps.v.served'),
            on
              ? t('ai.cps.v.resumed', { с })
              : ch.till
                ? t('ai.cps.v.paused_till', { с, по: monthLabelGen(ch.till) })
                : t('ai.cps.v.paused_from', { с }),
            ch.why || '—',
          ],
          after: { ...ch },
        });
      }
      return { lines, skipped };
    });
    const one = draft.lines.length === 1 && changeOf(draft.lines[0]!);
    return propose(ctx, cpPauseKind, {
      title: one
        ? t(one.on ? 'ai.cps.title.resume' : 'ai.cps.title.pause', {
            кто: draft.lines[0]!.cells[0]!,
          })
        : draft.lines.length
          ? titleOf(draft.lines, 'ai.cps.title.cp_pause', t)
          : '',
      ...draft,
    });
  },
});
