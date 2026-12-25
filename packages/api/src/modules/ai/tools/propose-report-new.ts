import {
  aiFindReports,
  createManualReport,
  createRevision,
  dueChangeReason,
  lockReport,
  manualDueShift,
  manualReportOptions,
  type AiProposalLineInput,
  type AiProposalLineRow,
  type AiReport,
  type ManualReportOptions,
  type Tx,
} from '@buhuchet/db';
import {
  formatDateRu,
  periodFull,
  periodStartOf,
  REPORT_MESSAGES,
  REPORT_STATUSES,
  revisionDue,
  type Translate,
} from '@buhuchet/domain';
import { REPORT_NOTE_MAX } from '@buhuchet/shared';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { assigneeScopeOf, reportScopeOf, withReportErrors } from '../../reports/common';
import {
  inCallerContext,
  propose,
  type AiKindContext,
  type AiLineCheck,
  type AiProposalKind,
} from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { AI_PROPOSAL_LINES_MAX, aiText, contractorsOf, sameName } from './propose-common';
import { dueReasonOf } from './propose-report-due';
import {
  changedTo,
  checkReports,
  dateArg,
  pickReports,
  reportArgs,
  reportLine,
  skipText,
  statusName,
  titleOf,
} from './report-common';

/*
 * Новый отчёт (доработки 25.12.2026, П14; прототип v221 `AI_ROW.rep_make`): уточнённый — новая версия сданного,
 * разовый — отчёт за период, которого у контрагента нет. Создают `createRevision` и `createManualReport` — тот же
 * код, что кнопки экрана. Отмены нет: созданное убирают на экране.
 */

/** Разовый отчёт строки: всё, что нужно `createManualReport`. */
interface ExtraReport {
  contractorId: string;
  reportTypeCode: string;
  month: string;
  due: string;
  reasonCode: string;
}
const extraOf = (l: Pick<AiProposalLineRow, 'after'>) =>
  (l.after.extra ?? null) as ExtraReport | null;

/** Виды, подключённые в организации: сами контрагенты и места окна здесь не нужны. */
const connectedTypes = async (tx: Tx, today: string): Promise<ManualReportOptions['types']> =>
  (await manualReportOptions(tx, sql`false`, today)).types;

/** Почему такой разовый отчёт не создать. */
function extraWhy(
  type: ManualReportOptions['types'][number] | undefined,
  has: readonly AiReport[],
  extra: Pick<ExtraReport, 'contractorId' | 'month'>,
  t: Tr,
): string | null {
  if (!type) return t('ai.rep.why.type');
  if (type.oneOff) return t('ai.rep.why.event');
  const start = periodStartOf(type.period, extra.month);
  return has.some(
    ({ record: r }) =>
      r.contractorId === extra.contractorId &&
      r.reportTypeCode === type.code &&
      r.periodStart === start &&
      r.eventDate === null &&
      r.placeId === null,
  )
    ? t('ai.rep.why.exists')
    : null;
}

/** Действующие отчёты контрагентов в любом статусе — чтобы не создать второй такой же. */
const reportsOf = (tx: Tx, contractorIds: readonly string[], scope: SQL | undefined) =>
  aiFindReports(tx, { contractorIds, statuses: REPORT_STATUSES }, scope);

/** Срок уточнённого отчёта: на нерабочем дне — сразу на рабочий, как при создании. */
async function revisionDueOf(tx: Tx, r: AiReport, today: string): Promise<string> {
  const due = revisionDue(r.record.dueDate, today);
  return (await manualDueShift(tx, r.record.reportTypeCode, due)) ?? due;
}

export const reportMakeKind: AiProposalKind = {
  code: 'rep_make',
  who: 'staff',
  act: 'rep_make',
  section: 'rep',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.col.report', 'ai.rep.col.make', 'ai.col.due'],
  async check(ctx, lines) {
    const revisions = lines.filter((l) => !extraOf(l));
    const checks = new Map<AiProposalLineRow, AiLineCheck>();
    const revisionChecks = await checkReports(ctx, revisions, (r) =>
      r.record.status === 'submitted'
        ? { why: null }
        : { ...changedTo(`«${statusName(r.record.status, ctx.t)}»`, ctx.t) },
    );
    revisions.forEach((l, i) => checks.set(l, revisionChecks[i]!));
    const extras = lines.filter((l) => extraOf(l));
    if (extras.length) for (const [l, c] of await checkExtras(ctx, extras)) checks.set(l, c);
    return lines.map((l) => checks.get(l)!);
  },
  async apply({ tx, caller, today }, line) {
    const { subject } = caller.access!;
    const extra = extraOf(line);
    if (!extra) {
      const scope = reportScopeOf(subject);
      return withReportErrors(async () => {
        const was = await lockReport(tx, line.entityId!, scope);
        const made = await createRevision(tx, was.id, { version: was.version, today, scope });
        return { resultId: made.id };
      });
    }
    const type = (await connectedTypes(tx, today)).find((x) => x.code === extra.reportTypeCode);
    const reason = await dueChangeReason(tx, extra.reasonCode);
    if (!type || type.oneOff) {
      apiFail(409, 'report_type_not_connected', 'Вид отчёта не подключён в справочнике');
    }
    if (!reason?.active) apiFail(400, 'reason_invalid', REPORT_MESSAGES.reason_invalid);
    return withReportErrors(async () => {
      const made = await createManualReport(
        tx,
        {
          ...extra,
          eventDate: null,
          reasonName: (line.after.reason as string | undefined) || reason.name,
        },
        { today, scope: assigneeScopeOf(subject) },
      );
      return { resultId: made.id };
    });
  },
  open: (l) => (l.resultId ? { k: 'report', id: l.resultId } : null),
};

async function checkExtras(
  { tx, caller, t, today }: AiKindContext,
  lines: readonly AiProposalLineRow[],
): Promise<[AiProposalLineRow, AiLineCheck][]> {
  const ids = [...new Set(lines.map((l) => extraOf(l)!.contractorId))];
  const scope = assigneeScopeOf(caller.access!.subject);
  const options = await manualReportOptions(tx, scope, today);
  const visible = new Set(options.contractors.map((c) => c.id));
  const has = await reportsOf(tx, ids, scope);
  return lines.map((l) => {
    const extra = extraOf(l)!;
    const type = options.types.find((x) => x.code === extra.reportTypeCode);
    return [
      l,
      {
        why: visible.has(extra.contractorId) ? extraWhy(type, has, extra, t) : t('ai.prop.cp_gone'),
      },
    ];
  });
}

export const proposeNewReportsTool = defineAiTool({
  name: 'propose_new_reports',
  who: 'staff',
  section: 'rep',
  act: 'rep_make',
  title: 'ai.tool.propose_new_reports',
  description:
    'Предложить новый отчёт. revision — уточнённый к уже сданному: контрагент по ИНН, вид и месяц сданного. extra — разовый: отчёт за период, которого у контрагента нет, — нужны вид, месяц и срок. Обычные отчёты платформа создаёт сама. Сотрудник примет строки сам.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          ...reportArgs,
          kind: z.enum(['revision', 'extra']).describe('Уточнённый или разовый'),
          due: dateArg.optional().describe('Срок разового отчёта, ГГГГ-ММ-ДД'),
          reason: aiText(REPORT_NOTE_MAX)
            .min(1)
            .optional()
            .describe('Почему нужен разовый отчёт: «Запрос органа»'),
        }),
      )
      .min(1)
      .max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t, today } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const { picked, skipped } = await pickReports(
        { tx, caller, t },
        rows.filter((r) => r.kind === 'revision'),
        REPORT_STATUSES,
        (r) => r.record.act !== 'pay',
      );
      const lines: AiProposalLineInput[] = [];
      const titles: string[] = [];
      for (const { report } of picked) {
        if (report.record.status !== 'submitted') {
          skipped.push(skipText(report, t('ai.rep.why.revision'), t));
          continue;
        }
        const n = report.record.revision + 1;
        titles.push(t('ai.rep.title.revision', { что: titleOf(report) }));
        lines.push(
          reportLine(report, t, {
            cells: [
              t('ai.rep.revision', { n }),
              formatDateRu(await revisionDueOf(tx, report, today)),
            ],
            before: { status: 'submitted' },
            after: { revision: n },
          }),
        );
      }
      const hasRevision = lines.length > 0;

      const extras = rows.filter((r) => r.kind === 'extra');
      const scope = assigneeScopeOf(caller.access!.subject);
      const cpOf = await contractorsOf(
        tx,
        extras.map((r) => r.inn),
        scope,
        t,
      );
      const types = extras.length ? await connectedTypes(tx, today) : [];
      const has = await reportsOf(
        tx,
        extras.flatMap((r) => {
          const cp = cpOf(r.inn);
          return typeof cp === 'string' ? [] : [cp.id];
        }),
        scope,
      );
      const seen = new Set<string>();
      for (const row of extras) {
        const cp = cpOf(row.inn);
        if (typeof cp === 'string') {
          skipped.push(cp);
          continue;
        }
        const skip = (почему: string) =>
          skipped.push(t('ai.rep.skip.why', { кто: cp.name, что: row.report ?? '—', почему }));
        const named = types.filter((x) =>
          [x.name, x.shortName, x.code].some((n) => row.report && sameName(n, row.report)),
        );
        const type = named.length === 1 ? named[0] : undefined;
        if (!row.month || !row.due) {
          skip(t(row.month ? 'ai.rep.skip.due' : 'ai.rep.skip.month'));
          continue;
        }
        const month = `${row.month}-01`;
        const why = extraWhy(type, has, { contractorId: cp.id, month }, t);
        const reason = await dueReasonOf(tx, row.reason ?? 'Другое', t);
        if (why || !type || typeof reason === 'string') {
          skip(why ?? (reason as string));
          continue;
        }
        const start = periodStartOf(type.period, month);
        const key = `${cp.id}:${type.code}:${start}`;
        const name = `${type.shortName || type.name}, ${periodFull({ period: type.period, start }, t as Translate)}`;
        if (seen.has(key)) {
          skip(t('ai.rep.skip.repeat'));
          continue;
        }
        seen.add(key);
        titles.push(t('ai.rep.title.extra', { что: `${type.shortName || type.name}, ${cp.name}` }));
        lines.push({
          entity: 'report',
          entityId: null,
          cells: [
            cp.name,
            name,
            t('ai.rep.extra'),
            formatDateRu((await manualDueShift(tx, type.code, row.due)) ?? row.due),
          ],
          after: {
            extra: {
              contractorId: cp.id,
              reportTypeCode: type.code,
              month,
              due: row.due,
              reasonCode: reason.reasonCode,
            } satisfies ExtraReport,
            reason: reason.comment || undefined,
          },
        });
      }
      return {
        title: titles.length === 1 ? titles[0]! : t('ai.rep.title.make_n', { n: lines.length }),
        lines,
        skipped,
        ...(hasRevision && { note: t('ai.rep.note.revision') }),
      };
    });
    return propose(ctx, reportMakeKind, draft);
  },
});
