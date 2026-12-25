import {
  aiFindReports,
  contractorsWithReports,
  ReportChangedError,
  type AiCaller,
  type AiProposalLineInput,
  type AiProposalLineRow,
  type AiReport,
  type ReportConfirmContext,
  type Tx,
} from '@buhuchet/db';
import { pluralForm, type ReportStatus, type Translate } from '@buhuchet/domain';
import { z } from 'zod';
import type { ApiDeps } from '../../../deps';
import { scopeSqlOf } from '../../contractors/common';
import { reportScopeOf } from '../../reports/common';
import { reportActionContext } from '../../reports/status';
import type { AiKindContext, AiLineCheck } from '../proposals';
import type { Tr } from '../tool';
import { aiText, contractorsOf, innArg, sameName } from './propose-common';
import { inPeriod, periodOf } from './propose-sums';

/*
 * Общее у действий ИИ с отчётами (доработки 25.12.2026, П14; прототип v222 `AI_ROW.rep_*`): как найти отчёт по
 * словам сотрудника и как назвать его в таблице.
 */

/** Строк в одном предложении. */
export const REPORT_LINES_MAX = 50;

/** Отчёт под блокировкой уже не такой, каким его видел человек: строка остаётся с причиной «изменилось». */
export function requireSeen(r: { id: string; version: number }, same: boolean): void {
  if (!same) throw new ReportChangedError(r.id, r.version);
}

/** Как назвать отчёт: контрагент по ИНН, вид и месяц; при одинаковых — номер из ссылки. */
export const reportArgs = {
  inn: innArg,
  report: aiText(200)
    .min(1)
    .optional()
    .describe('Вид отчёта, как на платформе: «НДС», «Подоходный налог»'),
  month: z
    .string()
    .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
    .optional()
    .describe('Отчётный период: месяц ГГГГ-ММ, у квартала и года — любой его месяц'),
  report_id: z
    .uuid()
    .optional()
    .describe('Номер отчёта из ссылки `?report=…`, если по виду и месяцу подходят несколько'),
};
/** Дата в пределах календаря платформы: 2000–2100 годы, как в окнах отчёта. */
export const dateArg = z.iso
  .date()
  .refine((d) => d >= '2000-01-01' && d <= '2100-12-31', 'Год — с 2000 по 2100');
type ReportArgs = z.infer<z.ZodObject<typeof reportArgs>>;

/** «НДС · Первомайский р-н, октябрь 2026 (уточнённый, версия 1)». */
export function reportTitle(r: AiReport, t: Tr): string {
  const type = r.typeShort || r.typeName;
  const name = r.place ? t('ai.rep.name.place', { отчёт: type, район: r.place }) : type;
  const full = `${name}, ${periodOf(r.record, t)}`;
  return r.record.revision
    ? t('ai.rep.name.revision', {
        отчёт: full,
        версия: t('ai.rep.revision', { n: r.record.revision }),
      })
    : full;
}

/** «НДС, ОсОО «Ромашка»» — для заголовка предложения из одной строки. */
export const titleOf = (r: Pick<AiReport, 'typeShort' | 'typeName' | 'contractor'>) =>
  `${r.typeShort || r.typeName}, ${r.contractor.name}`;

export const countText = (n: number, t: Tr) => t(`ai.rep.n.${pluralForm(n)}`, { n });

/** Учётная политика и область — те же, что у действия на экране. */
export const reportContextOf = (
  deps: ApiDeps,
  tx: Tx,
  caller: AiCaller,
  t: Tr,
): Promise<ReportConfirmContext> =>
  reportActionContext(deps, tx, {
    org: { orgId: caller.orgId!, userId: caller.userId },
    subject: caller.access!.subject,
    t: t as Translate,
  });

/** Отчёт строки сейчас: нет или не виден — `null`. */
export async function lineReports(
  { tx, caller }: Pick<AiKindContext, 'tx' | 'caller'>,
  ids: readonly (string | null)[],
): Promise<(AiReport | null)[]> {
  const found = await aiFindReports(
    tx,
    { ids: ids.filter((id) => id !== null) },
    reportScopeOf(caller.access!.subject),
  );
  const byId = new Map(found.map((r) => [r.record.id, r]));
  return ids.map((id) => byId.get(id ?? '') ?? null);
}

/** Проверка строк об отчётах: доступ, архив и прежняя версия — у всех видов одни, остальное решает `rule`. */
export async function checkReports(
  ctx: AiKindContext,
  lines: readonly AiProposalLineRow[],
  rule: (r: AiReport, line: AiProposalLineRow) => AiLineCheck | Promise<AiLineCheck>,
): Promise<AiLineCheck[]> {
  const { t } = ctx;
  const found = await lineReports(
    ctx,
    lines.map((l) => l.entityId),
  );
  const out: AiLineCheck[] = [];
  for (const [i, line] of lines.entries()) {
    const r = found[i];
    if (!r) out.push({ why: t('ai.prop.sum.gone') });
    else if (r.contractor.archived) out.push({ why: t('ai.rep.why.archived') });
    else if (r.record.superseded) out.push({ why: t('ai.rep.why.superseded') });
    else out.push(await rule(r, line));
  }
  return out;
}

export const statusName = (status: ReportStatus, t: Tr) => t(`status.report.${status}`);

/** «Изменилось: сейчас «В работе»» — в отчёте уже не то, что показали человеку. */
export const changedTo = (now: string, t: Tr): AiLineCheck => ({
  why: t('ai.prop.changed_now', { сейчас: now }),
  changed: true,
});

export interface ReportPick<R extends ReportArgs> {
  row: R;
  report: AiReport;
}

/**
 * Отчёты по словам сотрудника: контрагент по ИНН, вид, месяц — среди отчётов в подходящих статусах. Ни одного,
 * несколько или один и тот же дважды — в «Не вошло» с причиной: какой нужен, решает человек.
 */
export async function pickReports<R extends ReportArgs>(
  { tx, caller, t }: { tx: Tx; caller: AiCaller; t: Tr },
  rows: readonly R[],
  statuses: readonly ReportStatus[],
  fits: (r: AiReport, row: R) => boolean = () => true,
): Promise<{ picked: ReportPick<R>[]; skipped: string[] }> {
  const { subject } = caller.access!;
  const scope = reportScopeOf(subject);
  const inns = rows.map((r) => r.inn);
  const cpOf = await contractorsOf(tx, inns, contractorsWithReports(scopeSqlOf(subject), scope), t);
  const cps = new Map(inns.map((inn) => [inn, cpOf(inn)]));
  const reports = await aiFindReports(
    tx,
    {
      contractorIds: [...cps.values()].flatMap((x) => (typeof x === 'string' ? [] : [x.id])),
      statuses,
    },
    scope,
  );
  const skipped: string[] = [];
  const picked = new Map<string, ReportPick<R>>();
  const twice = new Set<string>();
  for (const row of rows) {
    const cp = cps.get(row.inn)!;
    if (typeof cp === 'string') {
      skipped.push(cp);
      continue;
    }
    const found = reports.filter(
      (r) =>
        r.contractor.id === cp.id &&
        (!row.report_id || r.record.id === row.report_id) &&
        (!row.report || isType(row.report, r)) &&
        (!row.month || inPeriod(r.record, row.month)) &&
        fits(r, row),
    );
    if (found.length !== 1) {
      skipped.push(
        found.length
          ? t('ai.prop.skip.many', {
              кто: cp.name,
              что: found
                .slice(0, 6)
                .map((r) => reportTitle(r, t))
                .join(', '),
            })
          : t('ai.rep.skip.none', { кто: cp.name }),
      );
      continue;
    }
    const report = found[0]!;
    const { id } = report.record;
    if (picked.has(id) || twice.has(id)) {
      if (picked.delete(id)) {
        skipped.push(t('ai.prop.skip.twice', { кто: cp.name, что: reportTitle(report, t) }));
      }
      twice.add(id);
      continue;
    }
    picked.set(id, { row, report });
  }
  return { picked: [...picked.values()], skipped };
}

const isType = (name: string, r: AiReport) =>
  [r.typeName, r.typeShort, r.record.reportTypeCode].some((x) => sameName(name, x));

/** Причина строки, которая не вошла: «ОсОО «Ромашка»: НДС, октябрь 2026 — срок уже такой». */
export const skipText = (r: AiReport, why: string, t: Tr) =>
  t('ai.rep.skip.why', { кто: r.contractor.name, что: reportTitle(r, t), почему: why });

/** Строка предложения об отчёте: первые две ячейки у всех видов одни. */
export const reportLine = (
  r: AiReport,
  t: Tr,
  line: Pick<AiProposalLineInput, 'cells' | 'before' | 'after'>,
): AiProposalLineInput => ({
  entity: 'report',
  entityId: r.record.id,
  baseVersion: r.record.version,
  ...line,
  cells: [r.contractor.name, reportTitle(r, t), ...line.cells],
});

/** Открывает записанная строка сам отчёт. */
export const openReport = (l: Pick<AiProposalLineRow, 'entityId'>) => ({
  k: 'report',
  id: l.entityId!,
});
