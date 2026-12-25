import {
  changeReportDue,
  changeReportResponsible,
  dueChangeReason,
  employeeActive,
  listDueChangeReasons,
  lockReport,
  reportFieldValues,
  responsibleOptions,
  restoreReportFields,
  type AiReport,
  type ReportFieldValues,
  type Tx,
} from '@buhuchet/db';
import {
  formatDateRu,
  OPEN_REPORT_STATUSES,
  REPORT_MESSAGES,
  REPORT_STATUSES,
} from '@buhuchet/domain';
import { REPORT_NOTE_MAX } from '@buhuchet/shared';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { checkResponsible } from '../../contractors/common';
import { reportScopeOf, withReportErrors } from '../../reports/common';
import { inCallerContext, propose, type AiKindUndo, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { AI_PROPOSAL_LINES_MAX, aiText, sameName } from './propose-common';
import {
  changedTo,
  checkReports,
  dateArg,
  lineReports,
  openReport,
  pickReports,
  reportArgs,
  reportLine,
  requireSeen,
  skipText,
  statusName,
  titleOf,
} from './report-common';

/*
 * Срок отчёта и ответственный (доработки 25.12.2026, П14; прототип v221 `AI_ROW.rep_due`, `rep_resp`). Пишут
 * `changeReportDue` и `changeReportResponsible` — тот же код, что карточка отчёта.
 */

const DUE = ['dueDate', 'payDue', 'dueManual'] as const;
const RESPONSIBLE = ['responsibleEmployeeId'] as const;

/** Отмена (П16): вернуть поля, которые изменил ИИ. */
const fieldsUndo = (keys: readonly (keyof ReportFieldValues & string)[]): AiKindUndo => ({
  async now(ctx, lines) {
    const found = await lineReports(
      ctx,
      lines.map((l) => l.entityId),
    );
    return found.map((r) => r && reportFieldValues(r.record, keys));
  },
  async revert({ tx, caller }, line) {
    // Прежний ответственный мог уволиться: отчёт ему не возвращается, как и на экране.
    const person = line.undo.from.responsibleEmployeeId;
    if (typeof person === 'string') await checkResponsible(tx, person);
    await withReportErrors(() =>
      restoreReportFields(tx, line.entityId!, line.undo, reportScopeOf(caller.access!.subject)),
    );
  },
});

const dueWhy = (r: AiReport, t: Tr): string | null =>
  !OPEN_REPORT_STATUSES.has(r.record.status)
    ? t('ai.prop.sum.status', { статус: statusName(r.record.status, t) })
    : r.record.act === 'pay'
      ? t('ai.rep.why.pay_only')
      : null;

export const reportDueKind: AiProposalKind = {
  code: 'rep_due',
  who: 'staff',
  act: 'rep_due',
  section: 'rep',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.col.report', 'ai.prop.col.was', 'ai.prop.col.to', 'ai.rep.col.why'],
  diff: true,
  check: (ctx, lines) =>
    checkReports(ctx, lines, (r, line) => {
      const why = dueWhy(r, ctx.t);
      if (why) return { why };
      return r.record.dueDate === line.before?.due
        ? { why: null }
        : changedTo(formatDateRu(r.record.dueDate), ctx.t);
    }),
  async apply({ tx, caller, today }, line) {
    const scope = reportScopeOf(caller.access!.subject);
    const { due, reasonCode, comment } = line.after as {
      due: string;
      reasonCode: string;
      comment: string;
    };
    const reason = await dueChangeReason(tx, reasonCode);
    if (!reason?.active) apiFail(400, 'reason_invalid', REPORT_MESSAGES.reason_invalid);
    return withReportErrors(async () => {
      const was = await lockReport(tx, line.entityId!, scope);
      requireSeen(was, was.dueDate === line.before?.due);
      const saved = await changeReportDue(
        tx,
        was.id,
        { due, reasonCode, reasonName: reason.name, comment },
        { version: was.version, today, scope },
      );
      return {
        resultId: saved.id,
        undo: { from: reportFieldValues(was, DUE), to: reportFieldValues(saved, DUE) },
      };
    });
  },
  undo: fieldsUndo(DUE),
  open: openReport,
};

/** Причина, под которую подходит любая: свои слова уходят в комментарий. */
const OTHER_REASON = 'Другое';

/** Причина из справочника по названию; своими словами — «Другое» с комментарием. */
export async function dueReasonOf(
  tx: Tx,
  said: string,
  t: Tr,
): Promise<{ reasonCode: string; comment: string } | string> {
  const reasons = await listDueChangeReasons(tx);
  const named = reasons.find((r) => sameName(r.name, said));
  if (named) return { reasonCode: named.code, comment: '' };
  const other = reasons.find((r) => sameName(r.name, OTHER_REASON));
  return other
    ? { reasonCode: other.code, comment: said }
    : t('ai.rep.skip.reason', { что: said, список: reasons.map((r) => r.name).join(', ') });
}

export const proposeReportDueTool = defineAiTool({
  name: 'propose_report_due',
  who: 'staff',
  section: 'rep',
  act: 'rep_due',
  title: 'ai.tool.propose_report_due',
  description:
    'Предложить новый срок несданного отчёта. Причина обязательна: спроси её у сотрудника, если он не назвал. Контрагент — по ИНН, отчёт — вид и месяц. Сотрудник примет строки сам.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          ...reportArgs,
          due: dateArg.describe('Новый срок сдачи, ГГГГ-ММ-ДД'),
          reason: aiText(REPORT_NOTE_MAX)
            .min(1)
            .describe(
              'Причина: «Продление от госоргана», «Ошибка в расчёте срока» или своими словами',
            ),
        }),
      )
      .min(1)
      .max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const { picked, skipped } = await pickReports(
        { tx, caller, t },
        rows,
        [...OPEN_REPORT_STATUSES],
        (r) => r.record.act !== 'pay',
      );
      const lines = [];
      for (const { row, report } of picked) {
        const was = report.record.dueDate;
        const reason = await dueReasonOf(tx, row.reason, t);
        if (typeof reason === 'string' || was === row.due) {
          const why = typeof reason === 'string' ? reason : t('ai.rep.skip.same_due');
          skipped.push(skipText(report, why, t));
          continue;
        }
        lines.push(
          reportLine(report, t, {
            cells: [formatDateRu(was), formatDateRu(row.due), row.reason],
            before: { due: was },
            after: { due: row.due, ...reason },
          }),
        );
      }
      return {
        title: titleFor(picked, lines, 'due', t),
        lines,
        skipped,
      };
    });
    return propose(ctx, reportDueKind, draft);
  },
});

/** «Срок: НДС, ОсОО «Ромашка»» — у одной строки; у нескольких — сколько их. */
function titleFor(
  picked: readonly { report: AiReport }[],
  lines: readonly { entityId: string | null }[],
  key: 'due' | 'resp',
  t: Tr,
): string {
  const one =
    lines.length === 1 && picked.find((x) => x.report.record.id === lines[0]!.entityId)?.report;
  return one
    ? t(`ai.rep.title.${key}`, { что: titleOf(one) })
    : t(`ai.rep.title.${key}_n`, { n: lines.length });
}

export const reportResponsibleKind: AiProposalKind = {
  code: 'rep_resp',
  who: 'staff',
  act: 'rep_resp',
  section: 'rep',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.col.report', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  check: (ctx, lines) =>
    checkReports(ctx, lines, async (r, line) => {
      const { t, tx } = ctx;
      if (r.record.responsibleEmployeeId !== (line.before?.employeeId ?? null)) {
        return changedTo(r.responsible ?? t('ai.cp.no_resp'), t);
      }
      const active = await employeeActive(tx, line.after.employeeId as string);
      return { why: active ? null : t('ai.rep.why.person') };
    }),
  async apply({ tx, caller }, line) {
    const scope = reportScopeOf(caller.access!.subject);
    const employeeId = line.after.employeeId as string;
    await checkResponsible(tx, employeeId);
    return withReportErrors(async () => {
      const was = await lockReport(tx, line.entityId!, scope);
      requireSeen(was, was.responsibleEmployeeId === (line.before?.employeeId ?? null));
      const saved = await changeReportResponsible(tx, was.id, employeeId, {
        version: was.version,
        scope,
      });
      return {
        resultId: saved.id,
        undo: {
          from: reportFieldValues(was, RESPONSIBLE),
          to: reportFieldValues(saved, RESPONSIBLE),
        },
      };
    });
  },
  undo: fieldsUndo(RESPONSIBLE),
  open: openReport,
};

export const proposeReportResponsibleTool = defineAiTool({
  name: 'propose_report_responsible',
  who: 'staff',
  section: 'rep',
  act: 'rep_resp',
  title: 'ai.tool.propose_report_responsible',
  description:
    'Предложить другого ответственного за отчёт. Контрагент — по ИНН, отчёт — вид и месяц, сотрудник — краткое ФИО, как на платформе. Ответственный за самого контрагента не меняется.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          ...reportArgs,
          person: aiText(200).min(1).describe('Новый ответственный: краткое ФИО, как на платформе'),
        }),
      )
      .min(1)
      .max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const { picked, skipped } = await pickReports(
        { tx, caller, t },
        rows,
        REPORT_STATUSES,
        // Не назван месяц — речь о том, что ещё сдавать.
        (r, row) => OPEN_REPORT_STATUSES.has(r.record.status) || !!row.month || !!row.report_id,
      );
      const staff = await responsibleOptions(tx);
      const lines = picked.flatMap(({ row, report }) => {
        const people = staff.filter((e) => sameName(e.shortName, row.person));
        const person = people[0];
        const why =
          people.length !== 1
            ? t(people.length ? 'ai.rep.skip.person_many' : 'ai.rep.skip.person', {
                кто: row.person,
              })
            : person!.id === report.record.responsibleEmployeeId
              ? t('ai.rep.skip.same_resp')
              : null;
        if (why) {
          skipped.push(skipText(report, why, t));
          return [];
        }
        return [
          reportLine(report, t, {
            cells: [report.responsible ?? t('ai.cp.no_resp'), person!.shortName],
            before: { employeeId: report.record.responsibleEmployeeId },
            after: { employeeId: person!.id },
          }),
        ];
      });
      return { title: titleFor(picked, lines, 'resp', t), lines, skipped };
    });
    return propose(ctx, reportResponsibleKind, draft);
  },
});
