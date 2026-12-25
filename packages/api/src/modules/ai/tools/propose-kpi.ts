import {
  kpiContractorOf,
  kpiContractorRecords,
  loadKpiData,
  type AiCaller,
  type AiProposalLineInput,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  cellState,
  indicatorValueText,
  monthLabel,
  monthOf,
  type IndicatorType,
} from '@buhuchet/domain';
import { z } from 'zod';
import { canEditValues, kpiScopeOf } from '../../kpi/common';
import { saveKpiValues } from '../../kpi/month';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../proposals';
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
 * «Внести показатели за месяц» (П6; прототип `aiTools.kpi`, `AI_ROW.kpi`). Пишет `saveKpiValues` — тот же код,
 * что «Ввод за месяц»: значение, которое уже изменил другой, не затирается.
 */

/** Данные строки: показатель, месяц и как его показывать. */
interface KpiLine {
  contractorId: string;
  indicatorId: string;
  month: string;
  value: number;
  type: IndicatorType;
  unit: string;
}

const valueText = (i: { type: IndicatorType; unit: string }, v: number | null, t: Tr) =>
  v === null ? t('ai.prop.kpi.none') : indicatorValueText(i, v);

/** Что внесено сейчас; контрагента нет или значения не изменить — `null`. */
async function valuesNow(
  tx: Tx,
  caller: AiCaller,
  rows: readonly KpiLine[],
): Promise<({ value: number | null } | null)[]> {
  const ids = [...new Set(rows.map((r) => r.contractorId))];
  const { subject } = caller.access!;
  const records = new Map(
    (await kpiContractorRecords(tx, { scope: kpiScopeOf(subject), ids })).map((r) => [r.id, r]),
  );
  const months = rows.map((r) => r.month).sort();
  const data = await loadKpiData(tx, {
    contractorIds: [...records.keys()],
    from: months[0]!,
    to: months.at(-1)!,
  });
  return rows.map((r) => {
    const record = records.get(r.contractorId);
    if (!record || !canEditValues(subject, record)) return null;
    return { value: data.valueRow(r.contractorId, r.indicatorId, r.month)?.value ?? null };
  });
}

/** Записать одно значение поверх `prev`: другое значение на месте — отказ «изменилось». */
const writeValue = (
  { deps, tx, caller }: AiKindContext,
  { contractorId, indicatorId, month }: KpiLine,
  value: number | null,
  prev: number | null,
) =>
  saveKpiValues(
    tx,
    { subject: caller.access!.subject, current: monthOf(bishkekDate(deps.clock.now())) },
    [{ contractorId, indicatorId, month, value, prev }],
  );

export const kpiKind: AiProposalKind = {
  code: 'kpi',
  who: 'staff',
  act: 'kpi',
  section: 'kpi',
  bell: 'reports',
  head: ['ai.col.cp', 'ai.prop.col.indicator', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check({ tx, caller, t }, lines) {
    const rows = lines.map((l) => l.after as unknown as KpiLine);
    return (await valuesNow(tx, caller, rows)).map((x, i) => {
      if (!x) return { why: t('ai.prop.cp_gone') };
      return x.value === (lines[i]!.before?.value ?? null)
        ? { why: null }
        : {
            why: t('ai.prop.changed_now', { сейчас: valueText(rows[i]!, x.value, t) }),
            changed: true,
          };
    });
  },
  async apply(ctx, line) {
    const r = line.after as unknown as KpiLine;
    const was = (line.before?.value ?? null) as number | null;
    await writeValue(ctx, r, r.value, was);
    return { resultId: r.contractorId, undo: { from: { value: was }, to: { value: r.value } } };
  },
  undo: {
    now: ({ tx, caller }, lines) =>
      valuesNow(
        tx,
        caller,
        lines.map((l) => l.after as unknown as KpiLine),
      ),
    async revert(ctx, { after, undo }) {
      const [now, back] = [undo.to.value, undo.from.value] as (number | null)[];
      await writeValue(ctx, after as unknown as KpiLine, back ?? null, now ?? null);
    },
  },
  open: (l) => ({ k: 'cp_kpi', id: l.after.contractorId as string }),
};

export const proposeKpiTool = defineAiTool({
  name: 'propose_indicators',
  who: 'staff',
  section: 'kpi',
  act: 'kpi',
  title: 'ai.tool.propose_indicators',
  description:
    'Предложить значения показателей контрагентов за месяц (выручка, фонд оплаты труда, число сотрудников и другие, которые ведёт организация), например из файла или письма. Контрагент — по ИНН, показатель — по названию, как на платформе. Строки, которые не подошли, вернутся с причиной. Сотрудник увидит «Было / Станет» и примет строки сам.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          indicator: aiText(200).min(1).describe('Название показателя'),
          month: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .describe('Месяц ГГГГ-ММ'),
          value: z
            .number()
            .min(-10_000_000_000)
            .max(10_000_000_000)
            .describe('Значение, до двух знаков после точки'),
        }),
      )
      .min(1)
      .max(AI_PROPOSAL_LINES_MAX),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t, today } = ctx;
    const { subject } = caller.access!;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const scope = kpiScopeOf(subject);
      const cpOf = await contractorsOf(
        tx,
        rows.map((r) => r.inn),
        scope,
        t,
      );
      const ids = [
        ...new Set(
          rows.flatMap((r) => {
            const cp = cpOf(r.inn);
            return typeof cp === 'string' ? [] : [cp.id];
          }),
        ),
      ];
      const records = new Map(
        (await kpiContractorRecords(tx, { scope, ids })).map((r) => [r.id, r]),
      );
      const months = rows.map((r) => r.month).sort();
      const data = await loadKpiData(tx, {
        contractorIds: ids,
        from: months[0]!,
        to: months.at(-1)!,
      });
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      const twice = onlyOnce(lines);
      for (const row of rows) {
        const cp = cpOf(row.inn);
        if (typeof cp === 'string') {
          skipped.push(cp);
          continue;
        }
        const what = `${cp.name}: ${row.indicator}, ${monthLabel(row.month)}`;
        const skip = (key: string) => skipped.push(t(key, { что: what }));
        const record = records.get(cp.id);
        const indicator = data.indicators.find(
          (i) => !i.archived && sameName(i.name, row.indicator),
        );
        const value = Math.round(row.value * 100);
        if (!record || !canEditValues(subject, record)) skip('ai.prop.skip.kpi_cp');
        else if (!indicator) skip('ai.prop.skip.kpi_name');
        else if (row.month > monthOf(today)) skip('ai.prop.skip.kpi_future');
        else if (indicator.type === 'int' && value % 100 !== 0) skip('ai.prop.skip.kpi_int');
        else {
          const was = data.valueRow(cp.id, indicator.id, row.month)?.value ?? null;
          const state = cellState(
            data.book,
            data.book.indicators.find((x) => x.id === indicator.id)!,
            kpiContractorOf(record),
            row.month,
          );
          const key = `${cp.id}:${indicator.id}:${row.month}`;
          if (state === 'off' && was === null) skip('ai.prop.skip.kpi_off');
          else if (twice(key, key, () => skip('ai.prop.skip.kpi_twice'))) continue;
          else if (was === value) skip('ai.prop.skip.kpi_same');
          else {
            const after: KpiLine = {
              contractorId: cp.id,
              indicatorId: indicator.id,
              month: row.month,
              value,
              type: indicator.type,
              unit: indicator.unit,
            };
            lines.push({
              entity: 'indicator_value',
              entityId: key,
              cells: [
                cp.name,
                `${indicator.name}, ${monthLabel(row.month)}`,
                valueText(indicator, was, t),
                valueText(indicator, value, t),
              ],
              before: { value: was },
              after: { ...after },
            });
          }
        }
      }
      return { lines, skipped };
    });
    const one = new Set(draft.lines.map((l) => `${l.cells[0]} ${l.after.month as string}`)).size;
    const first = draft.lines[0];
    return propose(ctx, kpiKind, {
      title:
        one === 1 && first
          ? t('ai.prop.title.kpi_one', {
              кто: first.cells[0]!,
              месяц: monthLabel(first.after.month as string),
            })
          : t('ai.prop.title.kpi', { n: draft.lines.length }),
      ...draft,
    });
  },
});
