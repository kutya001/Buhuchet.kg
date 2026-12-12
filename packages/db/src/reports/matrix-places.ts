import {
  OPEN_REPORT_STATUSES,
  periodFull,
  periodLabel,
  placeArea,
  placeOpenIn,
  type IsoDate,
  type ReportPeriod,
  type ReportStatus,
  type Translate,
} from '@buhuchet/domain';
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { Tx } from '../client';
import { placesOf } from '../contractors/contractor-places';
import { contractors, reports, taxOffices } from '../schema';

/*
 * «Кто что сдаёт» по районам (доработки 11.12.2026, места учёта, П4; прототип v210 `mxPlRows`, `mxPlChip`, `mxPlPop`):
 * у вида, который контрагент сдаёт и по дополнительному месту, действующему в текущем месяце, — строки по районам:
 * основное УГНС и каждое такое место, в строке — ближайший несданный отчёт района, иначе последний; «Не требуется»
 * и прежние версии не в счёт. Клетка показывает число строк и цвет худшего статуса, нажатие — список.
 */

/** Отчёт строки района: номер, статус, период словами, срок, просрочен ли. */
export interface MatrixPlaceReport {
  id: string;
  status: ReportStatus;
  period: string;
  due: IsoDate;
  overdue: boolean;
}

/** Строка района клетки: место (null — основное УГНС), район, название места, отчёт. */
export interface MatrixPlaceRow {
  placeId: string | null;
  area: string;
  name: string;
  report: MatrixPlaceReport | null;
}

/** Порядок «худшего»: просрочен, «Требует исправления», «К сдаче», «В работе», «Сдан» (прототип `MX_PL_RANK`). */
const RANK: Partial<Record<ReportStatus, number>> = {
  needs_fix: 4,
  todo: 3,
  in_progress: 2,
};
export const matrixPlaceRank = (r: MatrixPlaceReport | null): number =>
  !r ? 0 : r.overdue ? 5 : (RANK[r.status] ?? 1);

/** Худший отчёт строк клетки (прототип `mxPlChip`): по нему цвет числа. */
export function matrixPlaceWorst(rows: readonly MatrixPlaceRow[]): MatrixPlaceReport | null {
  let worst: MatrixPlaceReport | null = null;
  for (const x of rows) if (matrixPlaceRank(x.report) > matrixPlaceRank(worst)) worst = x.report;
  return worst;
}

const OPEN = new Set<string>(OPEN_REPORT_STATUSES);
const lower = (p: string) => (/^[А-ЯЁ]/.test(p) ? p[0]!.toLowerCase() + p.slice(1) : p);

/**
 * Строки районов по клеткам «контрагент|вид» (ключ `${contractorId}|${typeCode}`); клетки без дополнительного
 * места, действующего в месяце `today`, в ответ не попадают.
 */
export async function matrixPlaces(
  tx: Tx,
  options: {
    contractorIds: readonly string[];
    typeCodes: readonly string[];
    today: IsoDate;
    t: Translate;
  },
): Promise<Map<string, MatrixPlaceRow[]>> {
  const out = new Map<string, MatrixPlaceRow[]>();
  const month = options.today.slice(0, 7);
  const places = await placesOf(tx, options.contractorIds);
  const cells: { contractorId: string; typeCode: string }[] = [];
  for (const [contractorId, list] of places) {
    const open = list.filter((p) => placeOpenIn(p, month));
    for (const typeCode of options.typeCodes)
      if (open.some((p) => p.types.includes(typeCode))) cells.push({ contractorId, typeCode });
  }
  if (!cells.length) return out;
  const cpIds = [...new Set(cells.map((x) => x.contractorId))];
  const [cps, offices, rows] = await Promise.all([
    tx
      .select({
        id: contractors.id,
        office: contractors.taxOfficeCode,
        status: contractors.serviceStatus,
      })
      .from(contractors)
      .where(inArray(contractors.id, cpIds)),
    tx
      .select({ code: taxOffices.code, name: taxOffices.name, shortName: taxOffices.shortName })
      .from(taxOffices),
    tx
      .select({
        id: reports.id,
        contractorId: reports.contractorId,
        typeCode: reports.reportTypeCode,
        placeId: reports.placeId,
        status: reports.status,
        act: reports.act,
        period: reports.period,
        periodStart: reports.periodStart,
        eventDate: reports.eventDate,
        due: reports.dueDate,
      })
      .from(reports)
      .where(
        and(
          inArray(reports.contractorId, cpIds),
          inArray(reports.reportTypeCode, [...new Set(cells.map((x) => x.typeCode))]),
          eq(reports.superseded, false),
          ne(reports.status, 'not_required'),
        ),
      ),
  ]);
  const cpOf = new Map(cps.map((c) => [c.id, c]));
  const officeOf = new Map(offices.map((o) => [o.code, o]));
  const area = (code: string | null) =>
    code ? placeArea(officeOf.get(code) ?? null, code) : options.t('report.matrix.pl_no_office');
  const pick = (contractorId: string, typeCode: string, placeId: string | null) => {
    const own = rows.filter(
      (r) => r.contractorId === contractorId && r.typeCode === typeCode && r.placeId === placeId,
    );
    const open = own
      .filter((r) => OPEN.has(r.status))
      .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id < b.id ? -1 : 1));
    const r =
      open[0] ??
      own.sort((a, b) =>
        a.periodStart > b.periodStart ? -1 : a.periodStart < b.periodStart ? 1 : 0,
      )[0];
    if (!r) return null;
    const ref = { period: r.period as ReportPeriod, start: r.periodStart, event: r.eventDate };
    return {
      id: r.id,
      status: r.status,
      // Строчными, как `phuman` прототипа: «сентябрь 2026».
      period: r.eventDate ? periodLabel(ref, options.t) : lower(periodFull(ref, options.t)),
      due: r.due,
      // Как «Просрочен» списка (`overdueOf`): со сдачей, не сдан, срок прошёл, контрагент не приостановлен.
      overdue:
        cpOf.get(contractorId)?.status !== 'paused' &&
        r.act !== 'pay' &&
        OPEN.has(r.status) &&
        r.due < options.today,
    } satisfies MatrixPlaceReport;
  };
  for (const { contractorId, typeCode } of cells) {
    const extra = places
      .get(contractorId)!
      .filter((p) => placeOpenIn(p, month) && p.types.includes(typeCode));
    out.set(`${contractorId}|${typeCode}`, [
      {
        placeId: null,
        area: area(cpOf.get(contractorId)?.office ?? null),
        name: '',
        report: pick(contractorId, typeCode, null),
      },
      ...extra.map((p) => ({
        placeId: p.id,
        area: area(p.taxOffice),
        name: p.name,
        report: pick(contractorId, typeCode, p.id),
      })),
    ]);
  }
  return out;
}
