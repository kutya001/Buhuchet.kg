import {
  lockReport,
  receivedForMany,
  reportStatusValues,
  restoreReportStatus,
  setReportStep,
  type AiReport,
  type ReportStatusValues,
} from '@buhuchet/db';
import {
  OPEN_REPORT_STATUSES,
  reportMoneyHeld,
  reportNotRequiredAllowed,
  type ReportStatus,
} from '@buhuchet/domain';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { withReportErrors } from '../../reports/common';
import { inCallerContext, propose, type AiKindUndo, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { AI_PROPOSAL_LINES_MAX } from './propose-common';
import {
  changedTo,
  checkReports,
  countText,
  lineReports,
  openReport,
  pickReports,
  reportArgs,
  reportContextOf,
  reportLine,
  requireSeen,
  skipText,
  statusName,
  titleOf,
} from './report-common';

/*
 * Статус отчёта (доработки 25.12.2026, П14; прототип v221 `AI_ROW.rep_work`, `rep_none`): «В работе», «Требует
 * исправления» и «Не требуется». Пишет `setReportStep` — тот же код, что меню и шкала отчёта.
 */

/** Отмена любого изменения статуса (П16): прежний статус вместе с датой сдачи и подтверждением. */
export const statusUndo: AiKindUndo = {
  async now(ctx, lines) {
    const found = await lineReports(
      ctx,
      lines.map((l) => l.entityId),
    );
    return found.map((r) => r && reportStatusValues(r.record));
  },
  async revert({ deps, tx, caller, t }, line, reason) {
    const { scope, inWork } = await reportContextOf(deps, tx, caller, t);
    await withReportErrors(() =>
      restoreReportStatus(
        tx,
        line.entityId!,
        line.undo as unknown as { from: ReportStatusValues; to: ReportStatusValues },
        { scope, inWork, reason },
      ),
    );
  },
};

type Work = 'in_progress' | 'needs_fix';

/** Почему отчёт не взять в работу или не вернуть на исправление. */
function workWhy(status: ReportStatus, to: Work, inWork: boolean, t: Tr): string | null {
  if (to === 'needs_fix') return status === 'submitted' ? null : t('ai.rep.why.fix');
  if (!inWork) return t('ai.rep.why.work_off');
  return status === 'todo' ? null : t('ai.rep.why.from_todo');
}

export const reportWorkKind: AiProposalKind = {
  code: 'rep_work',
  who: 'staff',
  act: 'rep_work',
  section: 'rep',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.col.report', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check(ctx, lines) {
    const { deps, tx, caller, t } = ctx;
    const { inWork } = await reportContextOf(deps, tx, caller, t);
    return checkReports(ctx, lines, ({ record }, line) =>
      record.status !== line.before?.status
        ? changedTo(`«${statusName(record.status, t)}»`, t)
        : { why: workWhy(record.status, line.after.status as Work, inWork, t) },
    );
  },
  async apply({ deps, tx, caller, t }, line) {
    const context = await reportContextOf(deps, tx, caller, t);
    return withReportErrors(async () => {
      const was = await lockReport(tx, line.entityId!, context.scope);
      requireSeen(was, was.status === line.before?.status);
      const saved = await setReportStep(tx, was.id, line.after.status as Work, {
        ...context,
        version: was.version,
      });
      return {
        resultId: saved.id,
        undo: { from: reportStatusValues(was), to: reportStatusValues(saved) },
      };
    });
  },
  undo: statusUndo,
  open: openReport,
};

export const proposeReportStatusTool = defineAiTool({
  name: 'propose_report_status',
  who: 'staff',
  section: 'rep',
  act: 'rep_work',
  title: 'ai.tool.propose_report_status',
  description:
    'Предложить статус отчёта: «В работе» (in_progress) — у отчёта «К сдаче», «Требует исправления» (needs_fix) — у сданного, который орган не принял. Контрагент — по ИНН, отчёт — вид и месяц. «Сдан» и «Не требуется» — другими инструментами.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          ...reportArgs,
          status: z.enum(['in_progress', 'needs_fix']).describe('Новый статус'),
        }),
      )
      .min(1)
      .max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const { inWork } = await reportContextOf(deps, tx, caller, t);
      const { picked, skipped } = await pickReports(
        { tx, caller, t },
        rows,
        ['todo', 'submitted'],
        (r, row) =>
          r.record.act !== 'pay' &&
          r.record.status === (row.status === 'needs_fix' ? 'submitted' : 'todo'),
      );
      const ok = picked.filter(({ row, report }) => {
        const why = workWhy(report.record.status, row.status, inWork, t);
        if (why) skipped.push(skipText(report, why, t));
        return !why;
      });
      return {
        title:
          ok.length === 1
            ? t(`ai.rep.title.${ok[0]!.row.status}`, { что: titleOf(ok[0]!.report) })
            : t('ai.rep.title.work', { n: ok.length }),
        skipped,
        lines: ok.map(({ row, report }) =>
          reportLine(report, t, {
            cells: [statusName(report.record.status, t), statusName(row.status, t)],
            before: { status: report.record.status },
            after: { status: row.status },
          }),
        ),
      };
    });
    return propose(ctx, reportWorkKind, draft);
  },
});

/** Почему отчёт нельзя отметить «Не требуется»: сдан окончательно или по нему есть деньги. */
const noneWhy = (r: AiReport, received: number, confirmOn: boolean, t: Tr): string | null => {
  const { record } = r;
  if (!reportNotRequiredAllowed({ ...record, confirmed: record.confirmedAt !== null }, confirmOn)) {
    return t('ai.rep.why.submitted');
  }
  return reportMoneyHeld({ paid: Number(record.paid), receivedFor: received }) > 0
    ? t('ai.rep.why.money')
    : null;
};

export const reportNoneKind: AiProposalKind = {
  code: 'rep_none',
  who: 'staff',
  act: 'rep_none',
  section: 'rep',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.col.report', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check(ctx, lines) {
    const { deps, tx, caller, t } = ctx;
    const { confirmOn } = await reportContextOf(deps, tx, caller, t);
    const received = await receivedForMany(
      tx,
      lines.flatMap((l) => (l.entityId ? [l.entityId] : [])),
    );
    return checkReports(ctx, lines, (r, line) =>
      r.record.status !== line.before?.status
        ? changedTo(`«${statusName(r.record.status, t)}»`, t)
        : { why: noneWhy(r, received.get(r.record.id) ?? 0, confirmOn, t) },
    );
  },
  async apply({ deps, tx, caller, t }, line) {
    const context = await reportContextOf(deps, tx, caller, t);
    return withReportErrors(async () => {
      const was = await lockReport(tx, line.entityId!, context.scope);
      requireSeen(was, was.status === line.before?.status);
      // Деньги могли прийти после проверки: под блокировкой смотрим ещё раз.
      const received = (await receivedForMany(tx, [was.id])).get(was.id) ?? 0;
      if (reportMoneyHeld({ paid: Number(was.paid), receivedFor: received }) > 0) {
        apiFail(409, 'ai_report_money', t('ai.rep.why.money'));
      }
      const saved = await setReportStep(tx, was.id, 'not_required', {
        ...context,
        version: was.version,
      });
      return {
        resultId: saved.id,
        undo: { from: reportStatusValues(was), to: reportStatusValues(saved) },
      };
    });
  },
  undo: statusUndo,
  open: openReport,
};

export const proposeReportNoneTool = defineAiTool({
  name: 'propose_report_not_required',
  who: 'staff',
  section: 'rep',
  act: 'rep_none',
  title: 'ai.tool.propose_report_not_required',
  description:
    'Предложить отметку «Не требуется»: отчёт за этот период сдавать не нужно. Контрагент — по ИНН, отчёт — вид и месяц. Отчёт с оплатой и сданный отчёт так не отметить. Сотрудник примет строки сам.',
  input: z.strictObject({
    rows: z.array(z.strictObject(reportArgs)).min(1).max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const { confirmOn } = await reportContextOf(deps, tx, caller, t);
      const { picked, skipped } = await pickReports({ tx, caller, t }, rows, [
        ...OPEN_REPORT_STATUSES,
        ...(confirmOn ? (['submitted'] as const) : []),
      ]);
      const received = await receivedForMany(
        tx,
        picked.map((x) => x.report.record.id),
      );
      const ok = picked.filter(({ report }) => {
        const why = noneWhy(report, received.get(report.record.id) ?? 0, confirmOn, t);
        if (why) skipped.push(skipText(report, why, t));
        return !why;
      });
      return {
        title:
          ok.length === 1
            ? t('ai.rep.title.none', { что: titleOf(ok[0]!.report) })
            : t('ai.rep.title.none_n', { n: countText(ok.length, t) }),
        skipped,
        lines: ok.map(({ report }) =>
          reportLine(report, t, {
            cells: [statusName(report.record.status, t), statusName('not_required', t)],
            before: { status: report.record.status },
            after: { status: 'not_required' },
          }),
        ),
      };
    });
    return propose(ctx, reportNoneKind, draft);
  },
});
