import {
  lockReport,
  reportReadyFiles,
  reportStatusValues,
  reportTypeFiles,
  submitReport,
  type AiProposalLineRow,
  type AiReport,
  type ReportConfirmContext,
  type Tx,
} from '@buhuchet/db';
import {
  formatDateRu,
  formatSomWithUnit,
  OPEN_REPORT_STATUSES,
  reportFileRequired,
  reportHasAmount,
  submitNeedsPayment,
  type ReportStatus,
  type Tyiyn,
} from '@buhuchet/domain';
import type { AiReportSubmitForm } from '@buhuchet/shared';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { withReportErrors } from '../../reports/common';
import { repeatTexts } from '../../reports/status';
import {
  inCallerContext,
  propose,
  type AiLineCheck,
  type AiLineNeed,
  type AiProposalKind,
} from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { AI_PROPOSAL_LINES_MAX } from './propose-common';
import {
  checkReports,
  dateArg,
  countText,
  openReport,
  pickReports,
  reportArgs,
  reportContextOf,
  reportLine,
  requireSeen,
  skipText,
  statusName,
} from './report-common';
import { statusUndo } from './propose-report-status';

/*
 * Отметка «Сдан» (доработки 25.12.2026, П14, П15; прототип v221 `AI_ROW.rep_done`): всегда после «Принять»
 * человека. Пишет `submitReport` — тот же код, что окно «Сдан». Не хватает файла или суммы — «Открыть отчёт»:
 * человек сдаёт в обычном окне, где дата и сумма уже стоят.
 */

const SUM_MAX = 100_000_000_000;

/** Почему отчёт не отметить сданным ни «Принять», ни окном. */
function submitWhy(r: AiReport, date: string, ctx: ReportConfirmContext, t: Tr): string | null {
  const { record } = r;
  if (!OPEN_REPORT_STATUSES.has(record.status)) {
    return t('ai.prop.sum.status', { статус: statusName(record.status, t) });
  }
  if (record.act === 'pay') return t('ai.rep.why.pay_only');
  if (date > ctx.today) return t('ai.rep.why.future');
  const paid = Number(record.paid);
  return submitNeedsPayment({ ...record, sum: r.amount, paid }, ctx.payFirst)
    ? t('report.pay_first.why', {
        amount: formatSomWithUnit(r.amount ?? 0),
        paid: formatSomWithUnit(paid),
      })
    : null;
}

/** Сумма, которую человек видел в таблице предложения. */
const seenAmount = (line: Pick<AiProposalLineRow, 'before' | 'after'>): Tyiyn | null =>
  (line.before?.amount ?? line.after.amount ?? null) as Tyiyn | null;

/** У уточнённого есть переплата: её возврат проверяет человек в окне сдачи. */
const refundDue = (r: { revision: number; paid: unknown }, amount: Tyiyn | null) =>
  r.revision > 0 && Number(r.paid) > (amount ?? 0);

/** Чего не хватает до «Сдан»: такую строку человек сохраняет окном сдачи. */
async function submitNeed(
  tx: Tx,
  r: AiReport,
  line: AiProposalLineRow,
  ctx: ReportConfirmContext,
  t: Tr,
): Promise<AiLineNeed | undefined> {
  const { record } = r;
  const { after } = line;
  const need = (key: string, params?: Record<string, string>) => ({
    button: t('ai.rep.need.btn'),
    text: t(key, params),
    form: {
      reportId: record.id,
      date: after.date as string,
      amount: r.amount ?? (after.amount as Tyiyn | null),
    } satisfies AiReportSubmitForm,
  });
  // Человек видел другую сумму: отметить с новой он не соглашался, но окном сдать может (сдача ждала оплаты).
  if (r.amount !== null && r.amount !== seenAmount(line)) {
    return need('ai.rep.need.changed', { сумма: formatSomWithUnit(r.amount) });
  }
  const type = await reportTypeFiles(tx, record.reportTypeCode);
  if (reportFileRequired(type, ctx) && !(await reportReadyFiles(tx, record.id)).length) {
    return need('ai.rep.need.file');
  }
  if (reportHasAmount(record.act) && r.amount === null && !record.closedPay)
    return need('ai.rep.need.sum');
  return refundDue(record, r.amount) ? need('ai.rep.need.refund') : undefined;
}

export const reportDoneKind: AiProposalKind = {
  code: 'rep_done',
  who: 'staff',
  act: 'rep_done',
  section: 'rep',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.col.report', 'ai.rep.col.date', 'ai.rep.col.sum'],
  async check(ctx, lines) {
    const { deps, tx, caller, t } = ctx;
    const context = await reportContextOf(deps, tx, caller, t);
    return checkReports(ctx, lines, async (r, line): Promise<AiLineCheck> => {
      const why = submitWhy(r, line.after.date as string, context, t);
      if (why) return { why };
      const need = await submitNeed(tx, r, line, context, t);
      return { why: null, ...(need && { need }) };
    });
  },
  async apply({ deps, tx, caller, t }, line) {
    const context = await reportContextOf(deps, tx, caller, t);
    return withReportErrors(async () => {
      const was = await lockReport(tx, line.entityId!, context.scope);
      // Между проверкой и блокировкой отчёт могли изменить: сумму и переплату смотрим ещё раз.
      const amount = was.amount === null ? null : Number(was.amount);
      const same = amount === null || amount === seenAmount(line);
      requireSeen(was, same && !refundDue(was, amount));
      const { report, waitsPayment } = await submitReport(
        tx,
        was.id,
        { date: line.after.date as string, amount: null, lines: null, repeat: false, fileIds: [] },
        { ...context, version: was.version, texts: repeatTexts(context) },
      );
      // «Сдан» после оплаты: отметки нет — нет и записи, строка вернётся с причиной.
      if (waitsPayment) {
        apiFail(
          409,
          'ai_report_pay_first',
          t('report.pay_first.why', {
            amount: formatSomWithUnit(waitsPayment.amount),
            paid: formatSomWithUnit(waitsPayment.paid),
          }),
        );
      }
      return {
        resultId: report.id,
        undo: { from: reportStatusValues(was), to: reportStatusValues(report) },
      };
    });
  },
  async hints({ deps, tx, caller, t }) {
    const { confirmOn } = await reportContextOf(deps, tx, caller, t);
    return [t('ai.rep.hint.done'), ...(confirmOn ? [t('ai.rep.hint.confirm')] : [])];
  },
  undo: {
    ...statusUndo,
    note: 'ai.undo.files',
    cells: (l, t) => [
      statusName('submitted', t),
      statusName(l.undo.from.status as ReportStatus, t),
    ],
  },
  open: openReport,
};

export const proposeReportDoneTool = defineAiTool({
  name: 'propose_report_submitted',
  who: 'staff',
  section: 'rep',
  act: 'rep_done',
  title: 'ai.tool.propose_report_submitted',
  description:
    'Предложить отметку «Сдан» на платформе: отчёт сотрудник уже сдал сам, в налоговую ничего не отправляется. Контрагент — по ИНН, отчёт — вид и месяц. Отметку всегда принимает сотрудник; нужен файл или сумма — он сделает это в окне отчёта по ссылке.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          ...reportArgs,
          date: dateArg.optional().describe('Дата сдачи, ГГГГ-ММ-ДД; не названа — сегодня'),
          amount: z
            .number()
            .min(0)
            .max(SUM_MAX)
            .optional()
            .describe('Сумма к уплате в сомах, если её назвали: подставится в окне сдачи'),
        }),
      )
      .min(1)
      .max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t, today } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const context = await reportContextOf(deps, tx, caller, t);
      const { picked, skipped } = await pickReports(
        { tx, caller, t },
        rows,
        [...OPEN_REPORT_STATUSES],
        (r) => r.record.act !== 'pay',
      );
      const lines = picked.flatMap(({ row, report }) => {
        const date = row.date ?? today;
        const hasSum = reportHasAmount(report.record.act);
        const said = row.amount === undefined || !hasSum ? null : Math.round(row.amount * 100);
        const why =
          submitWhy(report, date, context, t) ??
          (said !== null && report.amount !== null && said !== report.amount
            ? t('ai.rep.skip.sum')
            : null);
        if (why) {
          skipped.push(skipText(report, why, t));
          return [];
        }
        const sum = report.amount ?? said;
        return [
          reportLine(report, t, {
            cells: [
              formatDateRu(date),
              !hasSum
                ? t('ai.rep.no_sum')
                : sum === null
                  ? t('ai.prop.sum.none')
                  : formatSomWithUnit(sum),
            ],
            before: { amount: report.amount },
            after: { date, amount: said },
          }),
        ];
      });
      return {
        title: t('ai.rep.title.done', { n: countText(lines.length, t) }),
        lines,
        skipped,
      };
    });
    return propose(ctx, reportDoneKind, draft);
  },
});
