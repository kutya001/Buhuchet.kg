import type { IsoDate } from '../common/dates';
import type { YearMonth } from '../common/months';
import type { ReportStatus } from '../reports/rules';

/**
 * Места учёта контрагента (доработки 11.12.2026, места учёта, П1–П4; прототип v208 `cp-places.js`, `plsFor`,
 * `plArea`): обособленное подразделение в другом районе стоит на учётной регистрации в УГНС своего района с тем
 * же ИНН (НК КР ст. 29, 114); отчёты видов с признаком «Сдаётся по месту учёта» создаются по каждому месту
 * отдельно. Основное место — УГНС контрагента, у его отчётов места нет.
 */

/** «Название» места — до 80 знаков (прототип `maxlength="80"`). */
export const PLACE_NAME_MAX = 80;

/**
 * Признак вида «Сдаётся по месту учёта» (П2): `yes` — по каждому месту, галочка в окне места стоит сразу;
 * `opt` — по выбору (имущество и земля есть не в каждом районе); пусто — только по основному УГНС.
 */
export const BY_PLACE_VALUES = ['', 'yes', 'opt'] as const;
export type ByPlace = (typeof BY_PLACE_VALUES)[number];

/** Место учёта контрагента. */
export interface ContractorPlace {
  id: string;
  taxOffice: string;
  name: string;
  from: YearMonth;
  /** «По месяц»: пусто — действует. */
  to: YearMonth | null;
  types: readonly string[];
}

/** Место действует в месяце `m`. */
export const placeOpenIn = (p: Pick<ContractorPlace, 'from' | 'to'>, m: YearMonth): boolean =>
  p.from <= m && (p.to === null || m <= p.to);

/** Место закрыто: «по месяц» раньше месяца `today` (прототип `plClosed`). */
export const placeClosed = (p: Pick<ContractorPlace, 'to'>, today: IsoDate): boolean =>
  p.to !== null && p.to < today.slice(0, 7);

/**
 * Места, где вид `typeCode` сдаётся за период с `first` по `last` месяц (прототип `plsFor`): место действует
 * хотя бы один месяц периода и вид отмечен у места.
 */
export function placesForPeriod<P extends Pick<ContractorPlace, 'from' | 'to' | 'types'>>(
  places: readonly P[],
  typeCode: string,
  first: YearMonth,
  last: YearMonth,
): P[] {
  return places.filter(
    (p) => p.types.includes(typeCode) && p.from <= last && (p.to === null || first <= p.to),
  );
}

/**
 * Короткое имя района для метки отчёта (прототип `plArea`): «Первомайский р-н, Бишкек» → «Первомайский р-н»;
 * без краткого названия — полное.
 */
export function placeArea(
  office: { shortName: string; name: string } | null,
  code: string,
): string {
  if (!office) return code;
  // Всё до последней запятой — без регулярного выражения (CodeQL: медленный разбор длинной строки).
  const full = office.shortName || office.name;
  const cut = full.lastIndexOf(',');
  return cut < 0 ? full : full.slice(0, cut);
}

/** Название вида с районом у отчёта дополнительного места (прототип `repTitle`): «Соцфонд · Первомайский р-н». */
export const reportTitleWithPlace = (typeName: string, area: string | null): string =>
  area ? `${typeName} · ${area}` : typeName;

/** Ошибка окна места учёта (прототип `plDlg`): поле и код текста. */
export type PlaceProblem =
  | {
      field: 'taxOffice';
      code: 'place_office_required' | 'place_office_taken' | 'place_office_unknown';
    }
  | { field: 'from'; code: 'place_from_required' }
  | { field: 'to'; code: 'place_to_before_from' }
  | { field: 'name'; code: 'place_name_too_long' }
  | { field: 'types'; code: 'place_types_required' | 'place_type_not_allowed' };

/**
 * Проверка окна «Добавить место учёта» / «Место учёта» (прототип `plDlg`, П1): УГНС обязательно, действующее и не
 * основное и не УГНС другого действующего места; «С месяца» обязательно; «По месяц» не раньше; хотя бы один вид,
 * если у контрагента есть назначенные виды по месту учёта; отмечать можно только их.
 */
export function placeProblem(
  input: {
    taxOffice: string;
    name: string;
    from: YearMonth | '';
    to: YearMonth | null;
    types: readonly string[];
  },
  ctx: {
    /** Действующие УГНС справочника. */
    activeOffices: ReadonlySet<string>;
    /** Основное УГНС и УГНС других действующих мест контрагента. */
    busyOffices: ReadonlySet<string>;
    /** Виды, назначенные контрагенту и сдающиеся по месту учёта. */
    allowedTypes: ReadonlySet<string>;
    /** УГНС, которое у места уже было (неактивное в справочнике остаётся допустимым). */
    currentOffice?: string;
  },
): PlaceProblem | null {
  if (!input.taxOffice) return { field: 'taxOffice', code: 'place_office_required' };
  if (!ctx.activeOffices.has(input.taxOffice) && input.taxOffice !== ctx.currentOffice)
    return { field: 'taxOffice', code: 'place_office_unknown' };
  if (ctx.busyOffices.has(input.taxOffice))
    return { field: 'taxOffice', code: 'place_office_taken' };
  if (input.name.length > PLACE_NAME_MAX) return { field: 'name', code: 'place_name_too_long' };
  if (!input.from) return { field: 'from', code: 'place_from_required' };
  if (input.to !== null && input.to < input.from)
    return { field: 'to', code: 'place_to_before_from' };
  if (input.types.some((t) => !ctx.allowedTypes.has(t)))
    return { field: 'types', code: 'place_type_not_allowed' };
  if (ctx.allowedTypes.size > 0 && input.types.length === 0)
    return { field: 'types', code: 'place_types_required' };
  return null;
}

/** Отчёт места для решения «Не требуется» при закрытии места или снятом виде. */
export interface PlaceReportState {
  typeCode: string;
  /** Первый и последний месяц периода. */
  first: YearMonth;
  last: YearMonth;
  due: IsoDate;
  /** Несданный: «К сдаче», «В работе», «Требует исправления», без даты сдачи и не прежняя версия. */
  open: boolean;
}

/**
 * Получит ли отчёт места «Не требуется» после правки места (прототип `plDlg`, П3): несданный отчёт за период
 * после «по месяц», за период целиком раньше «с месяца» или вида, снятого у места, со сроком сегодня и позже.
 * Возвращает причину или null.
 */
export function placeReportOff(
  r: PlaceReportState,
  place: Pick<ContractorPlace, 'from' | 'to'>,
  dropped: ReadonlySet<string>,
  today: IsoDate,
): 'out_of_range' | 'type_dropped' | null {
  if (!r.open) return null;
  const outside = (place.to !== null && r.first > place.to) || r.last < place.from;
  if (!outside && !(dropped.has(r.typeCode) && r.due >= today)) return null;
  // Причина — как в прототипе: снятый вид называется первым, даже если отчёт и вне срока действия.
  return dropped.has(r.typeCode) ? 'type_dropped' : 'out_of_range';
}

/** Отчёт строки района в клетке «Кто что сдаёт»: статус и просрочен ли (П4). */
export interface PlaceRankReport {
  status: ReportStatus;
  overdue: boolean;
}

/**
 * Порядок «худшего» отчёта строк района (П4; прототип v210 `MX_PL_RANK`): просрочен 5, «Требует исправления» 4,
 * «К сдаче» 3, «В работе» 2, остальные 1, отчёта нет — 0.
 */
const PLACE_RANK: Partial<Record<ReportStatus, number>> = { needs_fix: 4, todo: 3, in_progress: 2 };
export const placeReportRank = (r: PlaceRankReport | null): number =>
  !r ? 0 : r.overdue ? 5 : (PLACE_RANK[r.status] ?? 1);

/** Худший отчёт строк клетки (прототип `mxPlChip`): по нему цвет числа; при равных — первый. */
export function placeWorstReport<R extends PlaceRankReport>(
  rows: readonly { report: R | null }[],
): R | null {
  let worst: R | null = null;
  for (const x of rows) if (placeReportRank(x.report) > placeReportRank(worst)) worst = x.report;
  return worst;
}
