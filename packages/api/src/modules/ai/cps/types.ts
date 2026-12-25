import {
  aiAssignments,
  aiRegularContractors,
  assignableType,
  compatibilitySubject,
  findAssignment,
  singleTaxRateRows,
  type AiProposalLineInput,
  type AssignableType,
  type ReportTypeRecord,
} from '@buhuchet/db';
import {
  incompatibilityText,
  RecordChangedError,
  typeIncompatibility,
  defaultTypeRate,
  isSingleTaxType,
  type AccessSubject,
  type CompatibilityRate,
  type Translate,
} from '@buhuchet/domain';
import { AssignmentCreate, REPORT_DROP_DEFAULT } from '@buhuchet/shared';
import { and } from 'drizzle-orm';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { scopeSqlOf } from '../../contractors/common';
import { assignmentWriter, createAssignmentIn, endAssignmentIn } from '../../reports/assignments';
import { assigneeScopeOf } from '../../reports/common';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { aiText, contractorsOf, innArg, sameName } from '../tools/propose-common';
import { capLines, CP_LINES_MAX, OK, openCp, rowsOf, rowStop, titleOf } from './common';
import { cpPicker, picksOf } from './pick';

/*
 * «Назначить или снять вид отчёта» (П14; прототип v221 `AI_ROW.cp_types`): всегда ждёт «Принять». Назначает и
 * снимает код экрана «Отчёты» карточки: снятие убирает отчёты «К сдаче» без движения, сданные остаются.
 */

/** Контрагент виден в «Контрагентах» и его отчёты можно назначать. */
const scopeOf = (subject: AccessSubject) => and(scopeSqlOf(subject), assigneeScopeOf(subject));

/** Вид, срок которого задают только на экране: разовый и внутренний. */
const ownTerms = (type: Pick<ReportTypeRecord, 'oneOff' | 'kind'>, t: Tr): string | null =>
  type.oneOff || type.kind === 'internal' ? t('ai.cps.why.type_own') : null;

/** Ставка, как в окне «Назначить»: у единого налога её ставят строки ЕНС по ГКЭД. */
const rateOf = (type: Pick<ReportTypeRecord, 'code' | 'rates'>) =>
  isSingleTaxType(type.code) ? null : defaultTypeRate(type);

/** Почему вид не назначить этому контрагенту. */
async function addProblem(
  { tx, t, today }: Pick<AiKindContext, 'tx' | 't' | 'today'>,
  contractorId: string,
  type: AssignableType | null,
  rates: readonly CompatibilityRate[],
): Promise<string | null> {
  if (!type?.enabled || !type.active) return t('ai.cps.why.type_off');
  const own = ownTerms(type, t);
  if (own) return own;
  const why = typeIncompatibility(
    type,
    await compatibilitySubject(tx, contractorId),
    rates,
    today,
    t as Translate,
  );
  return why && incompatibilityText(why, t as Translate);
}

const writerOf = ({ deps, caller }: AiKindContext) =>
  assignmentWriter(deps, caller.orgId!, scopeOf(caller.access!.subject));

/** Действующее назначение вида у контрагента. */
const activeOf = async (ctx: Pick<AiKindContext, 'tx'>, contractorId: string, code: string) =>
  (await aiAssignments(ctx.tx, [contractorId]))
    .get(contractorId)!
    .find((a) => a.reportTypeCode === code) ?? null;

async function add(ctx: AiKindContext, input: AssignmentCreate) {
  const { assignment } = await createAssignmentIn(ctx.tx, await writerOf(ctx), input);
  return { id: assignment.id, version: assignment.version };
}

/** Снять; возвращает поля назначения — с ними его назначат обратно при отмене. */
async function end(ctx: AiKindContext, contractorId: string, code: string) {
  const now = await activeOf(ctx, contractorId, code);
  if (!now) throw new RecordChangedError('assignment', contractorId, 0);
  const who = await writerOf(ctx);
  const was = await findAssignment(ctx.tx, now.id, who.scope);
  await endAssignmentIn(ctx.tx, who, now.id, { version: now.version, drop: REPORT_DROP_DEFAULT });
  return {
    contractorId,
    reportTypeCode: code,
    // Прошлые отчёты снятие не трогает, поэтому назначение возвращается с текущего периода.
    fromMonth: was && was.fromMonth > ctx.today ? was.fromMonth : null,
    untilMonth: was?.untilMonth ?? null,
    responsibleEmployeeId: was?.responsibleEmployeeId ?? null,
    rate: was?.rate ?? null,
    enRates: was?.enRates ?? [],
    rateAdditions: was?.rateAdditions ?? [],
    dueDay: was?.dueDay ?? null,
    ownPeriod: was?.ownPeriod ?? null,
    ownDay: was?.ownDay ?? null,
    ownMonth: was?.ownMonth ?? null,
    ownDays: was?.ownDays ?? null,
    fixedAmount: was?.fixedAmount ?? null,
    note: was?.note ?? '',
  };
}

const codeOf = (l: { after: Record<string, unknown> }) => l.after.type as string;

export const cpTypesKind: AiProposalKind = {
  code: 'cp_types',
  who: 'staff',
  act: 'cp_types',
  section: 'cps',
  bell: 'other',
  head: ['ai.col.cp', 'ai.cps.col.type', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check(ctx, lines) {
    const { t, tx, caller } = ctx;
    const rows = await rowsOf(ctx, lines, scopeOf(caller.access!.subject));
    const active = await aiAssignments(tx, [...rows.keys()]);
    const rates = await singleTaxRateRows(tx);
    const out = [];
    for (const l of lines) {
      const row = rows.get(l.entityId ?? '');
      const stop = rowStop(row, t) ?? (row!.kind === 'oneoff' ? t('ai.cps.why.oneoff') : null);
      if (stop) {
        out.push({ why: stop });
        continue;
      }
      const code = codeOf(l);
      const on = active.get(row!.id)!.some((a) => a.reportTypeCode === code);
      if (on === l.after.on) {
        out.push({ why: t(on ? 'ai.cps.why.type_on' : 'ai.cps.why.type_ended'), changed: true });
        continue;
      }
      const why = l.after.on
        ? await addProblem(ctx, row!.id, await assignableType(tx, code), rates)
        : null;
      out.push(why ? { why } : OK);
    }
    return out;
  },
  async apply(ctx, line) {
    const id = line.entityId!;
    const code = codeOf(line);
    if (!line.after.on) {
      const input = await end(ctx, id, code);
      return {
        resultId: id,
        undo: { from: { input }, to: { id: null, version: null } },
      };
    }
    const input = AssignmentCreate.parse({
      contractorId: id,
      reportTypeCode: code,
      rate: line.after.rate ?? null,
      markPast: false,
    });
    return { resultId: id, undo: { from: { input: null }, to: await add(ctx, input) } };
  },
  undo: {
    async now(ctx, lines) {
      const rows = await rowsOf(ctx, lines, scopeOf(ctx.caller.access!.subject));
      const active = await aiAssignments(ctx.tx, [...rows.keys()]);
      return lines.map((l) => {
        const list = active.get(l.entityId ?? '');
        if (!list) return null;
        const a = list.find((x) => x.reportTypeCode === codeOf(l));
        return { id: a?.id ?? null, version: a?.version ?? null };
      });
    },
    async revert(ctx, line) {
      const input = line.undo.from.input as Record<string, unknown> | null;
      if (!input) {
        await end(ctx, line.entityId!, codeOf(line));
        return;
      }
      if (input.ownPeriod === 'D') {
        apiFail(409, 'ai_undo_term', ctx.t('ai.cps.why.type_days'));
      }
      await add(ctx, AssignmentCreate.parse({ ...input, markPast: false }));
    },
  },
  open: openCp,
};

const typesArg = (what: string) => z.array(aiText(300).min(1)).max(30).optional().describe(what);

export const proposeCpTypesTool = defineAiTool({
  name: 'propose_contractor_reports',
  who: 'staff',
  section: 'cps',
  act: 'cp_types',
  title: 'ai.tool.propose_contractor_reports',
  description:
    'Предложить, какие виды отчётов назначить контрагенту или снять. Виды — названия с платформы: «НДС», «Подоходный налог». Чтобы платформа сама подобрала недостающие обязательные и неподходящие отчёты, передай auto: true — для названных ИНН или, без rows, для всех контрагентов сотрудника. Всегда ждёт «Принять». Снятие убирает отчёты «К сдаче» текущего и будущих периодов, сданные остаются.',
  input: z.strictObject({
    auto: z
      .boolean()
      .default(false)
      .describe('Подобрать недостающие и неподходящие самой платформе'),
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          assign: typesArg('Какие виды отчётов назначить'),
          remove: typesArg('Какие виды отчётов снять'),
        }),
      )
      .max(CP_LINES_MAX)
      .default([]),
  }),
  describe: (a, t) =>
    a.auto
      ? t('ai.args.auto_types')
      : a.rows.length === 1
        ? t('ai.args.inn', { инн: a.rows[0]!.inn })
        : t('ai.args.rows', { n: a.rows.length }),
  async run({ rows, auto }, ctx) {
    const { deps, caller, t, today } = ctx;
    const { subject } = caller.access!;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const scope = scopeOf(subject);
      const cpOf = await contractorsOf(
        tx,
        rows.map((r) => r.inn),
        scope,
        t,
      );
      const skipped: string[] = [];
      const named = rows.flatMap((r) => {
        const cp = cpOf(r.inn);
        if (typeof cp !== 'string') return [{ ...r, id: cp.id }];
        skipped.push(cp);
        return [];
      });
      const records = rows.length
        ? await rowsOf(
            { tx, caller },
            named.map((r) => ({ entityId: r.id })),
            scope,
          )
        : new Map(
            (auto ? await aiRegularContractors(tx, scope, subject.employeeId) : []).map((r) => [
              r.id,
              r,
            ]),
          );
      const regular = [...records.values()].filter((r) => r.kind === 'regular');
      for (const r of records.values()) {
        if (r.kind !== 'regular')
          skipped.push(t('ai.cps.skip.cp', { кто: r.name, почему: t('ai.cps.why.oneoff') }));
      }
      const picks = await picksOf(tx, regular);
      const picker = await cpPicker(
        tx,
        [...picks.values()].map((p) => p.fields),
        { today, t: t as Translate },
      );
      const lines: AiProposalLineInput[] = [];
      const added = new Set<string>();
      const put = (cp: { id: string; name: string }, type: ReportTypeRecord, on: boolean) => {
        const key = `${cp.id}:${type.code}`;
        if (added.has(key)) return;
        added.add(key);
        lines.push({
          entity: 'contractor',
          entityId: cp.id,
          cells: [
            cp.name,
            type.name,
            t(on ? 'ai.cps.v.type_off' : 'ai.cps.v.type_on'),
            t(on ? 'ai.cps.v.type_on' : 'ai.cps.v.type_ended'),
          ],
          before: { on: !on },
          after: { type: type.code, on, ...(on ? { rate: rateOf(type) } : {}) },
        });
      };
      if (auto) {
        for (const cp of regular) {
          const { fields, assigned } = picks.get(cp.id)!;
          const codes = assigned.map((a) => a.reportTypeCode);
          for (const code of picker.missing(fields, codes)) {
            const type = picker.types.get(code)!;
            const own = ownTerms(type, t);
            if (!own) put(cp, type, true);
            else if (rows.length)
              skipped.push(
                t('ai.cps.skip.why', { кто: cp.name, что: type.shortName, почему: own }),
              );
          }
          for (const code of picker.extra(fields, codes)) {
            const type = picker.types.get(code);
            if (type) put(cp, type, false);
          }
        }
      }
      const rates = await singleTaxRateRows(tx);
      for (const r of named) {
        const cp = regular.find((x) => x.id === r.id);
        if (!cp) continue;
        const { fields, assigned } = picks.get(cp.id)!;
        const codes = new Set(assigned.map((a) => a.reportTypeCode));
        const wanted = [
          ...(r.assign ?? []).map((что) => ({ что, on: true })),
          ...(r.remove ?? []).map((что) => ({ что, on: false })),
        ];
        for (const { что, on } of wanted) {
          const all = [...picker.types.values()].filter(
            (x) => sameName(x.name, что) || sameName(x.shortName, что) || sameName(x.code, что),
          );
          // Одно краткое название бывает у месячного и квартального вида: берётся тот, что подходит.
          const fit = all.filter((x) =>
            on
              ? picker.connected.has(x.code) && !picker.extra(fields, [x.code]).length
              : codes.has(x.code),
          );
          const list = fit.length ? fit : all;
          if (!list.length) {
            skipped.push(t('ai.cps.skip.unknown', { кто: cp.name, что }));
            continue;
          }
          if (list.length > 1) {
            const виды = list.map((x) => x.name).join(', ');
            skipped.push(t('ai.cps.skip.type_many', { кто: cp.name, что, виды }));
            continue;
          }
          const type = list[0]!;
          const почему =
            codes.has(type.code) === on
              ? t(on ? 'ai.cps.v.type_on' : 'ai.cps.v.type_off')
              : on
                ? await addProblem(
                    { tx, t, today },
                    cp.id,
                    await assignableType(tx, type.code),
                    rates,
                  )
                : null;
          if (почему)
            skipped.push(t('ai.cps.skip.why', { кто: cp.name, что: type.shortName, почему }));
          else put(cp, type, on);
        }
      }
      capLines(lines, skipped, t);
      return { lines, skipped };
    });
    return propose(ctx, cpTypesKind, {
      title: draft.lines.length ? titleOf(draft.lines, 'ai.cps.title.cp_types', t) : '',
      ...draft,
    });
  },
});
