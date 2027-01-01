import {
  formatText,
  monthLabel,
  monthLabelGen,
  OPEN_REPORT_STATUSES,
  periodEnd,
  placeArea,
  placeClosed,
  placeReportOff,
  RecordChangedError,
  RecordNotFoundError,
  type ContractorPlace,
  type IsoDate,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import { monthLock } from '../mgmt/closing/month-lock';
import { createDueReports, placePastReports, type PlacePastItem } from '../reports/reports';
import {
  assignments,
  contractorPlaces,
  contractors,
  reports,
  reportTypes,
  taxOffices,
} from '../schema';
import { setReportStatuses } from './contractor-service';

/** Место учёта из базы: с версией и номером (доработки 11.12.2026, места учёта). */
export interface ContractorPlaceRow extends ContractorPlace {
  contractorId: string;
  version: number;
}

const monthOf = (d: string): YearMonth => d.slice(0, 7);

/** Места учёта контрагентов по порядку «с месяца» (нет мест — пустой список). */
export async function placesOf(
  tx: Tx,
  contractorIds: readonly string[],
): Promise<Map<string, ContractorPlaceRow[]>> {
  const out = new Map<string, ContractorPlaceRow[]>(contractorIds.map((id) => [id, []]));
  const ids = [...new Set(contractorIds)];
  // Пачками: у postgres.js не больше 65 535 параметров в запросе.
  for (let i = 0; i < ids.length; i += 10_000) {
    const rows = await tx
      .select()
      .from(contractorPlaces)
      .where(inArray(contractorPlaces.contractorId, ids.slice(i, i + 10_000)))
      .orderBy(
        asc(contractorPlaces.contractorId),
        asc(contractorPlaces.fromMonth),
        asc(contractorPlaces.createdAt),
      );
    for (const r of rows)
      out.get(r.contractorId)!.push({
        id: r.id,
        contractorId: r.contractorId,
        taxOffice: r.taxOfficeCode,
        name: r.name,
        from: monthOf(r.fromMonth),
        to: r.toMonth ? monthOf(r.toMonth) : null,
        types: r.reportTypes,
        version: r.version,
      });
  }
  return out;
}

/** Что нужно окну места учёта и проверке сервера (прототип `plDlg`): УГНС, занятые районы, виды по месту. */
export interface PlaceContext {
  /** Действующие УГНС справочника. */
  activeOffices: Set<string>;
  /** Основное УГНС и УГНС других действующих мест контрагента (кроме правимого места). */
  busyOffices: Set<string>;
  /** Назначенные контрагенту виды с признаком «Сдаётся по месту учёта». */
  allowedTypes: Set<string>;
  /** Короткие названия видов для истории («Соцфонд, НсП мес.»). */
  typeShort: Map<string, string>;
  /** Район УГНС для истории и метки отчёта («Первомайский р-н»). */
  officeArea: Map<string, string>;
  /** Полное название УГНС с кодом для истории («004 · Первомайский р-н, Бишкек»). */
  officeLabel: Map<string, string>;
  /** УГНС правимого места (снятое с действия в справочнике остаётся допустимым). */
  currentOffice?: string;
}

export async function placeContext(
  tx: Tx,
  contractor: { id: string; taxOfficeCode: string | null },
  options: { placeId: string | null; today: IsoDate },
): Promise<PlaceContext> {
  const [offices, types, places] = await Promise.all([
    tx
      .select({
        code: taxOffices.code,
        name: taxOffices.name,
        shortName: taxOffices.shortName,
        gnsCode: taxOffices.gnsCode,
        active: taxOffices.active,
      })
      .from(taxOffices),
    tx
      .select({ code: reportTypes.code, short: reportTypes.shortName })
      .from(assignments)
      .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
      .where(
        and(
          eq(assignments.contractorId, contractor.id),
          isNull(assignments.endedOn),
          eq(reportTypes.active, true),
          sql`${reportTypes.byPlace} <> ''`,
        ),
      ),
    placesOf(tx, [contractor.id]),
  ]);
  const others = (places.get(contractor.id) ?? []).filter(
    (p) => p.id !== options.placeId && !placeClosed(p, options.today),
  );
  const current = (places.get(contractor.id) ?? []).find((p) => p.id === options.placeId);
  return {
    activeOffices: new Set(offices.filter((o) => o.active).map((o) => o.code)),
    // УГНС самого места: снятое с действия в справочнике остаётся допустимым при правке.
    ...(current ? { currentOffice: current.taxOffice } : {}),
    busyOffices: new Set(
      [contractor.taxOfficeCode, ...others.map((p) => p.taxOffice)].filter((c): c is string => !!c),
    ),
    allowedTypes: new Set(types.map((t) => t.code)),
    typeShort: new Map(types.map((t) => [t.code, t.short])),
    officeArea: new Map(offices.map((o) => [o.code, placeArea(o, o.code)])),
    officeLabel: new Map(
      offices.map((o) => [o.code, `${o.gnsCode ? `${o.gnsCode} · ` : ''}${o.shortName || o.name}`]),
    ),
  };
}

/** Тексты истории и «Истории статусов» места учёта (словарь сервера). */
export interface PlaceTexts {
  /** «Добавлено место учёта: {place} с {from}; сдаёт: {types}». */
  added: string;
  /** «Место учёта {area}: {changes}». */
  changed: string;
  /** Части «что изменено»: УГНС, название, с, по, действует, сдаёт. */
  parts: { office: string; name: string; from: string; to: string; open: string; types: string };
  /** «нет» — у места нет видов. */
  none: string;
  /** Причина «Не требуется» отчёта места: «место учёта {area}: вне срока действия» / «вид снят». */
  offRange: string;
  offDropped: string;
  /** Причина в «Истории статусов» отчёта за прошлый период: «Создан за прошлый период по месту учёта {area}». */
  pastReason: string;
}

export interface PlaceInput {
  taxOffice: string;
  name: string;
  from: YearMonth;
  to: YearMonth | null;
  types: readonly string[];
}

/**
 * «Сохранить» в окне места учёта (доработки 11.12.2026, места учёта, П1, П3; прототип `plDlg`): новое место или
 * правка с версией. У правки несданные отчёты места за периоды вне срока действия и снятых видов со сроком
 * сегодня и позже — «Не требуется» с причиной; затем недостающие отчёты создаются тем же путём, что ночная
 * задача. Контрагент уже взят FOR UPDATE, проверка полей — до вызова (`placeProblem`).
 */
export async function savePlace(
  tx: Tx,
  ctx: {
    orgId: string;
    contractorId: string;
    archived: boolean;
    placeId: string | null;
    version: number | null;
    input: PlaceInput;
    today: IsoDate;
    texts: PlaceTexts;
    names: Pick<PlaceContext, 'typeShort' | 'officeArea' | 'officeLabel'>;
    /** «Создать отчёты и за прошлые периоды» (П3; прототип v210 `plPastMake`). */
    past?: boolean;
  },
): Promise<{ placeId: string; created: number; notRequired: number }> {
  const { input, texts, names } = ctx;
  const typesText = (types: readonly string[]) =>
    types.map((t) => names.typeShort.get(t) ?? t).join(', ') || texts.none;
  const area = (code: string) => names.officeArea.get(code) ?? code;
  const label = (code: string) => names.officeLabel.get(code) ?? code;
  const values = {
    taxOfficeCode: input.taxOffice,
    name: input.name,
    fromMonth: `${input.from}-01`,
    toMonth: input.to ? `${input.to}-01` : null,
    reportTypes: [...input.types],
  };
  let placeId: string;
  let history: string;
  let notRequired = 0;
  if (!ctx.placeId) {
    const [row] = await tx
      .insert(contractorPlaces)
      .values({
        ...values,
        orgId: ctx.orgId,
        contractorId: ctx.contractorId,
        createdBy: sql`app.current_user_id()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .returning({ id: contractorPlaces.id });
    placeId = row!.id;
    history = formatText(texts.added, {
      place: `${label(input.taxOffice)}${input.name ? ` · ${input.name}` : ''}`,
      from: monthLabelGen(input.from),
      types: typesText(input.types),
    });
  } else {
    const [old] = await tx
      .select()
      .from(contractorPlaces)
      .where(
        and(
          eq(contractorPlaces.id, ctx.placeId),
          eq(contractorPlaces.contractorId, ctx.contractorId),
        ),
      )
      .for('update');
    if (!old) throw new RecordNotFoundError('contractor_place', ctx.placeId);
    if (ctx.version !== null && old.version !== ctx.version)
      throw new RecordChangedError('contractor_place', ctx.placeId, old.version);
    placeId = old.id;
    const oldTo = old.toMonth ? old.toMonth.slice(0, 7) : null;
    const changes: string[] = [];
    if (old.taxOfficeCode !== input.taxOffice)
      changes.push(formatText(texts.parts.office, { office: label(input.taxOffice) }));
    if (old.name !== input.name) changes.push(texts.parts.name);
    if (old.fromMonth.slice(0, 7) !== input.from)
      changes.push(formatText(texts.parts.from, { month: monthLabelGen(input.from) }));
    if (oldTo !== input.to)
      changes.push(
        input.to
          ? formatText(texts.parts.to, { month: monthLabel(input.to).toLowerCase() })
          : texts.parts.open,
      );
    const dropped = new Set(old.reportTypes.filter((t) => !input.types.includes(t)));
    if (dropped.size || input.types.some((t) => !old.reportTypes.includes(t)))
      changes.push(formatText(texts.parts.types, { types: typesText(input.types) }));
    await tx
      .update(contractorPlaces)
      .set({
        ...values,
        updatedBy: sql`app.current_user_id()`,
        updatedAt: sql`now()`,
        version: sql`${contractorPlaces.version} + 1`,
      })
      .where(eq(contractorPlaces.id, placeId));
    // Закрытие места или снятый вид: несданные отчёты места — «Не требуется» (прототип `plDlg`).
    const rows = await tx
      .select({
        id: reports.id,
        status: reports.status,
        typeCode: reports.reportTypeCode,
        period: reports.period,
        periodStart: reports.periodStart,
        eventDate: reports.eventDate,
        dueDate: reports.dueDate,
        submittedOn: reports.submittedOn,
      })
      .from(reports)
      .where(
        and(
          eq(reports.placeId, placeId),
          eq(reports.superseded, false),
          inArray(reports.status, [...OPEN_REPORT_STATUSES]),
          (await monthLock(tx)).openSql('rep', reports.dueDate),
        ),
      )
      .orderBy(reports.periodStart, reports.id)
      .for('update');
    const place = { from: input.from, to: input.to };
    const byReason = new Map<'out_of_range' | 'type_dropped', typeof rows>();
    for (const r of rows) {
      const why = placeReportOff(
        {
          typeCode: r.typeCode,
          first: r.periodStart.slice(0, 7),
          last: periodEnd({ period: r.period, start: r.periodStart, event: r.eventDate }).slice(
            0,
            7,
          ),
          due: r.dueDate,
          open: r.submittedOn === null,
        },
        place,
        dropped,
        ctx.today,
      );
      if (why) byReason.set(why, [...(byReason.get(why) ?? []), r]);
    }
    for (const [why, list] of byReason) {
      await setReportStatuses(
        tx,
        list,
        'not_required',
        formatText(why === 'type_dropped' ? texts.offDropped : texts.offRange, {
          area: area(input.taxOffice),
        }),
        null,
      );
      notRequired += list.length;
    }
    history = changes.length
      ? formatText(texts.changed, { area: area(input.taxOffice), changes: changes.join('; ') })
      : '';
  }
  if (history)
    await writeHistory(tx, {
      entity: 'contractor',
      entityId: ctx.contractorId,
      action: 'update',
      changes: [{ field: 'place', to: { text: history, notRequired } }],
      contractorId: ctx.contractorId,
    });
  const placeReports = async () =>
    (
      await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(reports)
        .where(eq(reports.placeId, placeId))
    )[0]!.n;
  const before = await placeReports();
  if (!ctx.archived && input.types.length)
    await createDueReports(tx, { today: ctx.today, contractorIds: [ctx.contractorId] });
  if (!ctx.archived && ctx.past && input.types.length)
    await placePastReports(tx, {
      contractorId: ctx.contractorId,
      placeId,
      place: { from: input.from, to: input.to, types: input.types },
      today: ctx.today,
      create: { placeId, reason: formatText(texts.pastReason, { area: area(input.taxOffice) }) },
    });
  return { placeId, created: (await placeReports()) - before, notRequired };
}

/**
 * Блок «Прошлые периоды» окна места учёта (П3; прототип v210 `plPastBox`): что создаст галочка при этих «с»,
 * «по» и видах. Только читает; контрагент — в области `scope`, не разовый и не архивный, место — его.
 * null — контрагента (места) нет или он вне области.
 */
export async function placePastPreview(
  tx: Tx,
  options: {
    contractorId: string;
    scope: SQL | undefined;
    placeId: string | null;
    place: { from: YearMonth; to: YearMonth | null; types: readonly string[] };
    today: IsoDate;
  },
): Promise<PlacePastItem[] | null> {
  const [cp] = await tx
    .select({ id: contractors.id, status: contractors.serviceStatus, kind: contractors.kind })
    .from(contractors)
    .where(and(eq(contractors.id, options.contractorId), options.scope));
  if (!cp) return null;
  if (options.placeId) {
    const [own] = await tx
      .select({ id: contractorPlaces.id })
      .from(contractorPlaces)
      .where(
        and(
          eq(contractorPlaces.id, options.placeId),
          eq(contractorPlaces.contractorId, options.contractorId),
        ),
      );
    if (!own) return null;
  }
  if (cp.status === 'archived' || cp.kind === 'oneoff') return [];
  return placePastReports(tx, {
    contractorId: options.contractorId,
    placeId: options.placeId,
    place: options.place,
    today: options.today,
  });
}

/** Место учёта для карточки контрагента (прототип `plKv`). */
export interface ContractorPlaceView {
  id: string;
  taxOffice: { code: string; name: string };
  area: string;
  name: string;
  from: YearMonth;
  to: YearMonth | null;
  types: string[];
  typesText: string;
  closed: boolean;
  version: number;
}

/**
 * Места учёта и виды для окна места (прототип `plKv`, `plTypes`): УГНС с кодом ГНС, район, «Сдаёт здесь»,
 * закрыто ли (по сегодняшнему дню Бишкека); виды — назначенные контрагенту с признаком «Сдаётся по месту учёта».
 */
export async function contractorPlacesView(
  tx: Tx,
  contractorId: string,
  today: IsoDate,
): Promise<{
  places: ContractorPlaceView[];
  placeTypes: { code: string; name: string; short: string; byPlace: 'yes' | 'opt' }[];
}> {
  const [places, types, offices] = await Promise.all([
    placesOf(tx, [contractorId]),
    tx
      .select({
        code: reportTypes.code,
        name: reportTypes.name,
        short: reportTypes.shortName,
        byPlace: sql<'yes' | 'opt'>`${reportTypes.byPlace}`,
      })
      .from(assignments)
      .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
      .where(
        and(
          eq(assignments.contractorId, contractorId),
          isNull(assignments.endedOn),
          eq(reportTypes.active, true),
          sql`${reportTypes.byPlace} <> ''`,
        ),
      )
      .orderBy(asc(reportTypes.sortOrder), asc(reportTypes.code)),
    tx
      .select({
        code: taxOffices.code,
        name: taxOffices.name,
        shortName: taxOffices.shortName,
        gnsCode: taxOffices.gnsCode,
      })
      .from(taxOffices),
  ]);
  const own = places.get(contractorId) ?? [];
  if (own.length === 0 && types.length === 0) return { places: [], placeTypes: [] };
  const office = new Map(offices.map((o) => [o.code, o]));
  const short = new Map<string, string>();
  if (own.length) {
    const named = await tx
      .select({ code: reportTypes.code, short: reportTypes.shortName })
      .from(reportTypes)
      .where(inArray(reportTypes.code, [...new Set(own.flatMap((p) => p.types))].concat('')));
    for (const r of named) short.set(r.code, r.short);
  }
  return {
    places: own.map((p) => {
      const o = office.get(p.taxOffice) ?? null;
      return {
        id: p.id,
        taxOffice: {
          code: p.taxOffice,
          name: o ? `${o.gnsCode ? `${o.gnsCode} · ` : ''}${o.shortName || o.name}` : p.taxOffice,
        },
        area: placeArea(o, p.taxOffice),
        name: p.name,
        from: p.from,
        to: p.to,
        types: [...p.types],
        typesText: p.types.map((t) => short.get(t) ?? t).join(', '),
        closed: placeClosed(p, today),
        version: p.version,
      };
    }),
    placeTypes: types,
  };
}
