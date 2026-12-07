import type { IsoDate, ReportLineDef, Translate } from '@buhuchet/domain';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { reportTaxSource } from '../reports/report-submit';
import {
  assignments,
  contractorBases,
  contractorBenefits,
  contractors,
  ownershipForms,
  reports,
  taxOffices,
} from '../schema';

/*
 * Что нужно строке «Взнос ИП за себя» окон «Сумма к уплате» и «Сдан» (доработки 04.12.2026, ТЗ
 * «Доработки 04.12.2026: взнос ИП за себя…», П1–П4; прототип v192 modules/kpi-tax.js: ipsOn, ipsCalc,
 * ipsPolis, ipsNotes): отчёт и его период, контрагент (ИП ли он, УГНС, льготы и статусы, основания,
 * режимы), назначен ли полис и строки окна суммы. Справочник — `ipSelfDict`, правила — домен
 * (`reports/ip-self.ts`).
 */

export interface ReportIpSelfSource {
  contractorId: string;
  typeCode: string;
  status: (typeof reports.$inferSelect)['status'];
  superseded: boolean;
  period: (typeof reports.$inferSelect)['period'];
  periodStart: IsoDate;
  /** Форма собственности контрагента — ИП (у формы «Декларация за» — ИП). */
  ip: boolean;
  /** УГНС контрагента: код и краткое название; не указан — null. */
  office: { code: string; shortName: string } | null;
  /** Коды льгот и статусов контрагента (резидент ПВТ или ПКИ — среди них). */
  benefits: string[];
  /** Коды оснований («Есть наёмные сотрудники» — `employees`). */
  bases: string[];
  /** Режимы контрагента: основной и второй. */
  regimes: string[];
  /** Назначен ли действующий «Взносы ИП (полис)» (прототип ipsPolis). */
  polis: boolean;
  /** Строки окна суммы (платежи «Подоходный налог» и «Страховые взносы» — куда «Подставить в сумму»). */
  lineDefs: ReportLineDef[];
}

/**
 * Отчёт для строки «Взнос ИП за себя»; null — отчёта нет или он вне области `scope` (`reportScope`).
 * Работает в контексте организации (RLS).
 */
export async function reportIpSelfSource(
  tx: Tx,
  id: string,
  scope: SQL | undefined,
  t: Translate,
): Promise<ReportIpSelfSource | null> {
  const source = await reportTaxSource(tx, id, scope, t);
  if (!source) return null;
  const [[row], benefits, bases, polis] = await Promise.all([
    tx
      .select({
        status: reports.status,
        superseded: reports.superseded,
        declarationFor: ownershipForms.declarationFor,
        regime: contractors.regimeCode,
        regime2: contractors.regime2Code,
        officeCode: taxOffices.code,
        officeShort: taxOffices.shortName,
      })
      .from(reports)
      .innerJoin(contractors, eq(contractors.id, reports.contractorId))
      .leftJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
      .leftJoin(taxOffices, eq(taxOffices.code, contractors.taxOfficeCode))
      .where(eq(reports.id, id)),
    tx
      .select({ code: contractorBenefits.benefitCode })
      .from(contractorBenefits)
      .where(eq(contractorBenefits.contractorId, source.contractorId)),
    tx
      .select({ code: contractorBases.baseCode })
      .from(contractorBases)
      .where(eq(contractorBases.contractorId, source.contractorId)),
    tx
      .select({ code: assignments.reportTypeCode })
      .from(assignments)
      .where(
        and(
          eq(assignments.contractorId, source.contractorId),
          eq(assignments.reportTypeCode, 'socip'),
          isNull(assignments.endedOn),
        ),
      )
      .limit(1),
  ]);
  if (!row) return null;
  return {
    contractorId: source.contractorId,
    typeCode: source.typeCode,
    status: row.status,
    superseded: row.superseded,
    period: source.period,
    periodStart: source.periodStart,
    ip: row.declarationFor === 'ip',
    office:
      row.officeCode !== null ? { code: row.officeCode, shortName: row.officeShort ?? '' } : null,
    benefits: benefits.map((b) => b.code),
    bases: bases.map((b) => b.code),
    regimes: [row.regime, row.regime2].filter((r): r is string => r !== null),
    polis: polis.length > 0,
    lineDefs: source.lineDefs,
  };
}
