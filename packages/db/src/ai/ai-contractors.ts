import type { AssignmentEnRate } from '@buhuchet/domain';
import { and, asc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import type { PickFields } from '../reports/report-pick';
import {
  aiProposalLines,
  assignments,
  contractorBases,
  contractorBenefits,
  contractorGkedExtra,
  contractors,
} from '../schema';
import type { AiProposalLineRow } from './ai-proposals';

/*
 * Контрагенты для действий ИИ и «Проверь мою базу» (доработки 25.12.2026, П14–П16): только чтение и всегда с
 * областью сотрудника. Пишут функции экранов — `updateContractor`, `assignContractors`, `createAssignment`…
 */

export type AiContractorRow = typeof contractors.$inferSelect;

/** Контрагенты строк предложения в области сотрудника: нет в ответе — не видит или удалён. */
export async function aiContractorRows(
  tx: Tx,
  ids: readonly string[],
  scope: SQL | undefined,
): Promise<Map<string, AiContractorRow>> {
  if (!ids.length) return new Map();
  const rows = await tx
    .select()
    .from(contractors)
    .where(and(inArray(contractors.id, [...new Set(ids)]), scope));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Постоянные контрагенты не в архиве: сначала закреплённые за сотрудником, внутри — по названию. */
export async function aiRegularContractors(
  tx: Tx,
  scope: SQL | undefined,
  employeeId: string,
): Promise<AiContractorRow[]> {
  return tx
    .select()
    .from(contractors)
    .where(and(eq(contractors.kind, 'regular'), ne(contractors.serviceStatus, 'archived'), scope))
    .orderBy(
      sql`(${contractors.responsibleEmployeeId} is distinct from ${employeeId}::uuid)`,
      sql`${contractors.name} collate app.ru_natural`,
      contractors.id,
    );
}

/** Действующее назначение контрагента. */
export interface AiAssignment {
  id: string;
  contractorId: string;
  reportTypeCode: string;
  enRates: AssignmentEnRate[];
  version: number;
}

/** Действующие назначения контрагентов одним запросом. */
export async function aiAssignments(
  tx: Tx,
  contractorIds: readonly string[],
): Promise<Map<string, AiAssignment[]>> {
  const out = new Map<string, AiAssignment[]>(contractorIds.map((id) => [id, []]));
  for (const ids of chunks(contractorIds)) {
    const rows = await tx
      .select({
        id: assignments.id,
        contractorId: assignments.contractorId,
        reportTypeCode: assignments.reportTypeCode,
        enRates: assignments.enRates,
        version: assignments.version,
      })
      .from(assignments)
      .where(and(inArray(assignments.contractorId, ids), isNull(assignments.endedOn)))
      .orderBy(asc(assignments.createdAt), asc(assignments.id));
    for (const r of rows) out.get(r.contractorId)!.push(r);
  }
  return out;
}

/** Поля для подбора отчётов сразу у многих контрагентов; строки единого налога — из `aiAssignments`. */
export async function aiPickFields(
  tx: Tx,
  rows: readonly AiContractorRow[],
): Promise<Map<string, PickFields>> {
  const extra = new Map<string, string[]>();
  const benefits = new Map<
    string,
    { code: string; validFrom: string | null; validTo: string | null }[]
  >();
  const bases = new Map<string, string[]>();
  const add = <T>(to: Map<string, T[]>, id: string, x: T) => {
    const list = to.get(id);
    if (list) list.push(x);
    else to.set(id, [x]);
  };
  for (const ids of chunks(rows.map((r) => r.id))) {
    for (const x of await tx
      .select({ id: contractorGkedExtra.contractorId, gked: contractorGkedExtra.gked })
      .from(contractorGkedExtra)
      .where(inArray(contractorGkedExtra.contractorId, ids))
      .orderBy(asc(contractorGkedExtra.sortOrder))) {
      add(extra, x.id, x.gked);
    }
    for (const { id, ...b } of await tx
      .select({
        id: contractorBenefits.contractorId,
        code: contractorBenefits.benefitCode,
        validFrom: contractorBenefits.validFrom,
        validTo: contractorBenefits.validTo,
      })
      .from(contractorBenefits)
      .where(inArray(contractorBenefits.contractorId, ids))
      .orderBy(asc(contractorBenefits.benefitCode))) {
      add(benefits, id, b);
    }
    for (const x of await tx
      .select({ id: contractorBases.contractorId, code: contractorBases.baseCode })
      .from(contractorBases)
      .where(inArray(contractorBases.contractorId, ids))
      .orderBy(asc(contractorBases.baseCode))) {
      add(bases, x.id, x.code);
    }
  }
  return new Map(
    rows.map((r) => [
      r.id,
      {
        formCode: r.formCode,
        regimeCode: r.regimeCode,
        regime2Code: r.regime2Code,
        gked: r.gked,
        gkedExtra: extra.get(r.id) ?? [],
        taxOfficeCode: r.taxOfficeCode,
        address: r.registration.address ?? '',
        bizSize: r.bizSize,
        benefits: benefits.get(r.id) ?? [],
        bases: bases.get(r.id) ?? [],
        enRates: [],
        singleTax: [],
      },
    ]),
  );
}

/** Строку дополнили в форме (П15): новые данные ложатся поверх прежних, решения по строке ещё нет. */
export async function setAiLineData(
  tx: Tx,
  line: Pick<AiProposalLineRow, 'id'>,
  data: Record<string, unknown>,
): Promise<void> {
  await tx
    .update(aiProposalLines)
    .set({ after: sql`${aiProposalLines.after} || ${JSON.stringify(data)}::jsonb` })
    .where(and(eq(aiProposalLines.id, line.id), eq(aiProposalLines.state, 'wait')));
}

/** Пачками: у postgres.js не больше 65 535 параметров в запросе. */
function* chunks(ids: readonly string[], size = 10_000) {
  for (let i = 0; i < ids.length; i += size) yield ids.slice(i, i + size);
}
