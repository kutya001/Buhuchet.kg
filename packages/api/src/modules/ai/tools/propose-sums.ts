import {
  aiSumReports,
  contractorsWithReports,
  reportLineDefs,
  restoreReportAmount,
  setReportAmount,
  type AiProposalLineInput,
  type AiCaller,
  type AiSumReport,
  type Tx,
} from '@buhuchet/db';
import {
  formatSomWithUnit,
  monthOf,
  OPEN_REPORT_STATUSES,
  periodFull,
  type Translate,
  type Tyiyn,
} from '@buhuchet/domain';
import { z } from 'zod';
import { scopeSqlOf } from '../../contractors/common';
import { reportScopeOf, withReportErrors } from '../../reports/common';
import { reportActionContext, repeatTexts } from '../../reports/status';
import { inCallerContext, propose, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import {
  AI_PROPOSAL_LINES_MAX,
  aiText,
  contractorsOf,
  innArg,
  onlyOnce,
  sameName,
} from './propose-common';

/*
 * «Проставить суммы к уплате» (П6; прототип `aiTools.sum`, `AI_ROW.sum`): суммы из файла или из разговора в
 * несданные отчёты. Пишет `setReportAmount` — тот же код, что окно «Сумма к уплате».
 */

/** Сумма отчёта больше этого — опечатка в файле, а не налог (100 млрд сом). */
const SUM_MAX = 100_000_000_000;

const money = (v: Tyiyn | null, t: Tr) =>
  v === null ? t('ai.prop.sum.none') : formatSomWithUnit(v);

export const periodOf = (r: AiSumReport['record'], t: Tr) =>
  periodFull({ period: r.period, start: r.periodStart, days: r.termDays }, t as Translate);
const reportName = (r: AiSumReport, t: Tr) =>
  `${r.typeShort || r.typeName}, ${periodOf(r.record, t)}`;

const isOpenReport = (r: AiSumReport['record']) =>
  !r.superseded && OPEN_REPORT_STATUSES.has(r.status);
const sumRecords = (tx: Tx, caller: AiCaller, ids: readonly string[]) =>
  aiSumReports(tx, { ids }, reportScopeOf(caller.access!.subject));

export const sumsKind: AiProposalKind = {
  code: 'sums',
  who: 'staff',
  act: 'rep_sum',
  section: 'rep',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.col.report', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check({ tx, caller, t }, lines) {
    const found = new Map(
      (
        await sumRecords(
          tx,
          caller,
          lines.flatMap((l) => (l.entityId ? [l.entityId] : [])),
        )
      ).map((r) => [r.record.id, r]),
    );
    return lines.map((l) => {
      const r = found.get(l.entityId ?? '');
      if (!r) return { why: t('ai.prop.sum.gone') };
      if (!isOpenReport(r.record)) {
        return { why: t('ai.prop.sum.status', { статус: t(`status.report.${r.record.status}`) }) };
      }
      const was = (l.before?.amount ?? null) as Tyiyn | null;
      if (r.amount !== was) {
        return { why: t('ai.prop.changed_now', { сейчас: money(r.amount, t) }), changed: true };
      }
      // Другая версия записи — тоже «изменилось», даже если сумма та же.
      // ОТКЛОНЕНИЕ: docs/deviations.md#И2-1
      if (r.record.version !== l.baseVersion) return { why: t('ai.prop.changed'), changed: true };
      return { why: null };
    });
  },
  async apply({ deps, tx, caller, t }, line) {
    const [was] = await sumRecords(tx, caller, [line.entityId!]);
    const context = await reportActionContext(deps, tx, {
      org: { orgId: caller.orgId!, userId: caller.userId },
      subject: caller.access!.subject,
      t: t as Translate,
    });
    const saved = await withReportErrors(() =>
      setReportAmount(
        tx,
        line.entityId!,
        { amount: line.after.amount as Tyiyn, lines: null, repeat: null },
        { ...context, version: line.baseVersion!, texts: repeatTexts(context) },
      ),
    );
    return {
      resultId: saved.id,
      undo: {
        from: { amount: line.before?.amount ?? null, auto: was?.record.amountAuto ?? false },
        to: { amount: line.after.amount, auto: false, open: true },
      },
    };
  },
  undo: {
    async now({ tx, caller }, lines) {
      const found = new Map(
        (
          await sumRecords(
            tx,
            caller,
            lines.map((l) => l.entityId!),
          )
        ).map((r) => [r.record.id, r]),
      );
      return lines.map((l) => {
        const r = found.get(l.entityId!);
        // Отчёт уже сдан — «с тех пор изменили»: сумма сданного отчёта назад не возвращается.
        return r
          ? { amount: r.amount, auto: r.record.amountAuto, open: isOpenReport(r.record) }
          : null;
      });
    },
    async revert({ tx, caller }, { entityId, undo }) {
      await withReportErrors(() =>
        restoreReportAmount(
          tx,
          entityId!,
          undo.to.amount as Tyiyn,
          { amount: (undo.from.amount ?? null) as Tyiyn | null, auto: undo.from.auto === true },
          { scope: reportScopeOf(caller.access!.subject) },
        ),
      );
    },
  },
  open: (l) => ({ k: 'report', id: l.entityId! }),
};

export const proposeSumsTool = defineAiTool({
  name: 'propose_report_sums',
  who: 'staff',
  section: 'rep',
  act: 'rep_sum',
  title: 'ai.tool.propose_report_sums',
  description:
    'Предложить суммы к уплате в несданные отчёты, например из файла со суммами. Контрагент — по ИНН. Если у контрагента несколько несданных отчётов, укажи отчёт и месяц: строки, которые подходят к нескольким отчётам, не войдут и вернутся с причиной. Сотрудник увидит «Было / Станет» и примет строки сам. «Сдан» и оплату этот инструмент не отмечает.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          amount: z
            .number()
            .min(0)
            .max(SUM_MAX)
            .describe('Сумма к уплате в сомах, до двух знаков после точки: 12450.5; 0 — нулевой'),
          report: aiText(200)
            .min(1)
            .optional()
            .describe('Вид отчёта, как на платформе: «НДС», «Подоходный налог»'),
          month: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .optional()
            .describe('Отчётный период: месяц ГГГГ-ММ, у квартала и года — любой его месяц'),
        }),
      )
      .min(1)
      .max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t } = ctx;
    const scope = reportScopeOf(caller.access!.subject);
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const cpOf = await contractorsOf(
        tx,
        rows.map((r) => r.inn),
        contractorsWithReports(scopeSqlOf(caller.access!.subject), scope),
        t,
      );
      const cps = new Map(rows.map((r) => [r.inn, cpOf(r.inn)]));
      const reports = await aiSumReports(
        tx,
        { contractorIds: [...cps.values()].flatMap((x) => (typeof x === 'string' ? [] : [x.id])) },
        scope,
      );
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      const twice = onlyOnce(lines);
      for (const row of rows) {
        const cp = cps.get(row.inn)!;
        if (typeof cp === 'string') {
          skipped.push(cp);
          continue;
        }
        const fit = reports.filter(
          (r) =>
            r.record.contractorId === cp.id &&
            (!row.report ||
              sameName(row.report, r.typeName) ||
              sameName(row.report, r.typeShort) ||
              sameName(row.report, r.record.reportTypeCode)) &&
            (!row.month || inPeriod(r.record, row.month)),
        );
        const skip = (key: string, more: Record<string, string> = {}) =>
          skipped.push(t(key, { кто: cp.name, ...more }));
        if (!fit.length) {
          skip('ai.prop.skip.no_report');
          continue;
        }
        if (fit.length > 1) {
          skip('ai.prop.skip.many', {
            что: fit
              .slice(0, 6)
              .map((r) => reportName(r, t))
              .join(', '),
          });
          continue;
        }
        const r = fit[0]!;
        const amount = Math.round(row.amount * 100);
        const { id } = r.record;
        if (twice(id, id, () => skip('ai.prop.skip.twice', { что: reportName(r, t) }))) continue;
        if (r.amount === amount) {
          skip('ai.prop.skip.same', { что: reportName(r, t) });
          continue;
        }
        // Сумма отчёта складывается из строк по ставкам или платежам: одной цифрой её не проставить.
        if ((await reportLineDefs(tx, r.record, t as Translate)).length) {
          skip('ai.prop.skip.lines', { что: reportName(r, t) });
          continue;
        }
        lines.push({
          entity: 'report',
          entityId: r.record.id,
          cells: [cp.name, reportName(r, t), money(r.amount, t), formatSomWithUnit(amount)],
          before: { amount: r.amount },
          after: { amount },
          baseVersion: r.record.version,
        });
      }
      return { lines, skipped };
    });
    return propose(ctx, sumsKind, {
      title: t('ai.prop.title.sums', { n: draft.lines.length }),
      ...draft,
    });
  },
});

/** Месяц входит в период отчёта: у квартала — любой из трёх, у года — любой из двенадцати. */
export function inPeriod(r: AiSumReport['record'], month: string): boolean {
  const months = { M: 1, Q: 3, H: 6, Y: 12 }[r.period as string] ?? 1;
  const at = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  const from = at(monthOf(r.periodStart));
  return at(month) >= from && at(month) < from + months;
}
