import {
  activeSingleTax,
  REGIME_WARNING_BASES,
  REGIME_WARNING_REGIMES,
  SINGLE_TAX_REGIME,
  type IsoDate,
  type RegimeWarningSubject,
} from '@buhuchet/domain';
import { and, asc, eq, exists, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { draftSingleTaxRates, pickFieldsOf } from '../reports/report-pick';
import { assignments, contractorBases, contractors, taxRegimes } from '../schema';
import { getContractor } from './contractors';

/*
 * Кому проверять режим импортёра и экспортёра (доработки 19.12.2026, П10; прототип v211 regWarn):
 * постоянные контрагенты с основанием «Импорт из ЕАЭС», «Импорт из третьих стран» или «Экспорт в ЕАЭС»
 * и режимом «Патент», «Единый налог» или «Зона торговли» (основным или дополнительным). Само правило —
 * `regimeWarning` из @buhuchet/domain; здесь — что прочитать: режимы с названиями, основания и строки ЕНС,
 * как у «Подбора отчётов» (действующее назначение единого налога, иначе подобранные по ГКЭД).
 */

export interface RegimeWarningRow extends RegimeWarningSubject {
  id: string;
}

/**
 * Контрагенты, у которых предупреждение возможно, с данными для правила. `scope` — область сотрудника
 * (как у списка), `ids` — только эти контрагенты.
 */
export async function regimeWarningSubjects(
  tx: Tx,
  options: { scope: SQL | undefined; today: IsoDate; ids?: readonly string[] },
): Promise<RegimeWarningRow[]> {
  if (options.ids && options.ids.length === 0) return [];
  const rows = await tx
    .select({
      id: contractors.id,
      regimeCode: contractors.regimeCode,
      regime2Code: contractors.regime2Code,
    })
    .from(contractors)
    .where(
      and(
        eq(contractors.kind, 'regular'),
        or(
          inArray(contractors.regimeCode, [...REGIME_WARNING_REGIMES]),
          inArray(contractors.regime2Code, [...REGIME_WARNING_REGIMES]),
        ),
        exists(
          tx
            .select({ one: sql`1` })
            .from(contractorBases)
            .where(
              and(
                eq(contractorBases.contractorId, contractors.id),
                inArray(contractorBases.baseCode, [...REGIME_WARNING_BASES]),
              ),
            ),
        ),
        options.scope,
        options.ids ? inArray(contractors.id, [...options.ids]) : undefined,
      ),
    )
    .orderBy(asc(contractors.id));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [names, bases, enRows] = await Promise.all([
    tx
      .select({ code: taxRegimes.code, name: taxRegimes.name })
      .from(taxRegimes)
      .where(inArray(taxRegimes.code, [...REGIME_WARNING_REGIMES])),
    tx
      .select({ contractorId: contractorBases.contractorId, code: contractorBases.baseCode })
      .from(contractorBases)
      .where(inArray(contractorBases.contractorId, ids)),
    tx
      .select({
        contractorId: assignments.contractorId,
        reportTypeCode: assignments.reportTypeCode,
        endedOn: assignments.endedOn,
        enRates: assignments.enRates,
      })
      .from(assignments)
      .where(and(inArray(assignments.contractorId, ids), isNull(assignments.endedOn)))
      .orderBy(asc(assignments.createdAt)),
  ]);
  const out: RegimeWarningRow[] = [];
  for (const r of rows) {
    const regimes = [r.regimeCode, r.regime2Code]
      .map((code) => (code ? names.find((n) => n.code === code) : undefined))
      .filter((n): n is { code: string; name: string } => !!n);
    let enCodes: string[] = [];
    if (regimes.some((x) => x.code === SINGLE_TAX_REGIME)) {
      const single = activeSingleTax(enRows.filter((a) => a.contractorId === r.id));
      enCodes = single.length
        ? single.map((e) => e.code)
        : await draftEnCodes(tx, r.id, options.today);
    }
    out.push({
      id: r.id,
      kind: 'regular',
      bases: bases.filter((b) => b.contractorId === r.id).map((b) => b.code),
      regimes,
      enCodes,
    });
  }
  return out;
}

/** Строки ЕНС по ГКЭД, статусам и месту деятельности — у контрагента без назначения единого налога. */
async function draftEnCodes(tx: Tx, id: string, today: IsoDate): Promise<string[]> {
  const record = await getContractor(tx, id, { scope: undefined, today });
  if (!record) return [];
  return (await draftSingleTaxRates(tx, pickFieldsOf(record, []))).map((e) => e.code);
}
