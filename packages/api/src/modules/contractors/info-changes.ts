import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  activeAssignments,
  connectedReportTypes,
  contractorInfoRows,
  contractorPlanFacts,
  decidePlanned,
  duePlanned,
  employeeNamesByUser,
  flushInfoLog,
  getContractor,
  inactiveInfo,
  infoNames,
  infoNote,
  infoOf,
  infoPatch,
  lockContractor,
  lockPlanned,
  markReportsWait,
  orgIds,
  placesOf,
  plannedChanges,
  plannedMonth,
  readContractorFields,
  removePickedTypes,
  reportPickDict,
  reportPickSubject,
  savePlanned,
  setInfoMonth,
  setPlannedProblem,
  setPlannedReports,
  updateContractor,
  withOrgContext,
  writeContractorNotes,
  writeInfoNote,
  type ContractorFields,
  type BulkParamContractor,
  type PlannedChangeRow,
  type Tx,
  reregLinks,
} from '@buhuchet/db';
import {
  bishkekDate,
  firstPeriodFrom,
  formatText,
  hasPermission,
  infoAt,
  infoChangeText,
  infoDiff,
  infoJournal,
  infoKindsOf,
  infoValueText,
  infoWhatText,
  insidePeriod,
  isTypeOff,
  monthLabel,
  monthLabelGen,
  monthOf,
  periodLabel,
  placeClosed,
  REPORT_MESSAGES,
  reportPickChanges,
  sinceMode,
  sinceProblem,
  type AccessSubject,
  type ContractorGkedConfirmation,
  type ContractorInfo,
  cpInfoFields,
  isInfoParam,
  type CpInfoParam,
  type CpParam,
  type CpParamValues,
  type InfoKind,
  type ContractorInfoValues,
  type InfoNames,
  type IsoDate,
  type PlannedReports,
  type SinceMode,
  type Translate,
  type YearMonth,
} from '@buhuchet/domain';
import {
  ContractorInfoOut,
  PlannedReportsRequest,
  SincePreview,
  SincePreviewRequest,
  Uuid,
  type ContractorInfoPatch,
  type SinceSaved,
} from '@buhuchet/shared';
import type { SQL } from 'drizzle-orm';
import type { ApiDeps, Job } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { reportScopeOf } from '../reports/common';
import { notFound } from './card';
import {
  error,
  gkedBlockText,
  gkedCheckOf,
  gkedChecker,
  scopeSqlOf,
  subjectOf,
  todayOf,
  translateOf,
} from './common';
import { recordInfo } from './info-view';
import {
  assignPickedTypes,
  checkAddedTypes,
  gkedCodesOf,
  pickFieldsFrom,
  pickScopeOf,
  sameSet,
} from './report-pick';
import { officeBenefitsOf, redueTexts } from './save';
import { socfundContext, socfundInputOf, socfundPatch, socfundSubjectOf } from './socfund-view';

/*
 * «Действует с» для режима, формы собственности, УГНС, размера бизнеса и льгот (доработки 26.12.2026, П5;
 * прототип modules/cp-plan.js). Будущий месяц — запланированная перемена, её применяет задача по расписанию;
 * прошлый — сведения сразу, с отметкой месяца в журнале, созданные отчёты не меняются; «сейчас» — как раньше.
 * Право — «Создавать и изменять контрагентов», выбор отчётов — «Назначать отчёты».
 */

/** Карточка со сведениями перемены. */
export const withInfo = (f: ContractorFields, v: ContractorInfoValues): ContractorFields => ({
  ...f,
  ...infoPatch(v),
});

/** Отказ в месяце: раньше начала обслуживания или дальше двух лет. */
export function checkSince(month: YearMonth, today: IsoDate, start: IsoDate, t: Translate) {
  const problem = sinceProblem(month, monthOf(today), start);
  if (problem === 'before_start') {
    const from = monthLabel(monthOf(start));
    apiFail(400, 'since_before_start', t('err.since_before_start', { month: from }), {
      field: 'since',
      month: from,
    });
  }
  if (problem) apiFail(400, 'since_too_far', t('err.since_too_far'), { field: 'since' });
}

/** Уже созданные отчёты с месяца и периоды, внутрь которых попала перемена (прототип `cpSinceCalc`). */
async function sinceReports(
  tx: Tx,
  contractorId: string,
  month: YearMonth,
  mode: SinceMode,
  subject: AccessSubject,
  t: Translate,
) {
  if (mode === 'now') return { inside: [], made: [], hidden: 0 };
  const facts = await contractorPlanFacts(tx, contractorId, `${month}-01`, {
    reports: mode === 'past',
    scope: hasPermission(subject, 'repView') ? reportScopeOf(subject) : false,
  });
  const inside = facts.types.flatMap((x) => {
    const p = insidePeriod(x.period, month);
    return p ? [`${x.name} ${periodLabel(p, t)}`] : [];
  });
  const made = facts.reports
    .filter((r) => r.visible)
    .map((r) => ({
      id: r.id,
      title: `${r.title} · ${periodLabel({ period: r.period, start: r.periodStart, ...(r.eventDate ? { event: r.eventDate } : {}) }, t)}`,
      dueDate: r.dueDate,
      status: r.status,
    }));
  return { inside, made, hidden: facts.reports.length - made.length };
}

/** «назначить НДС; снять Единый налог» (прототип `cpPlanPickTxt`). */
export function plannedReportsText(
  r: PlannedReports,
  names: ReadonlyMap<string, string>,
  t: Translate,
): string {
  const list = (codes: readonly string[]) => codes.map((c) => names.get(c) ?? c).join(', ');
  return (
    [
      r.add.length ? t('since.reports.add', { names: list(r.add) }) : '',
      r.remove.length ? t('since.reports.remove', { names: list(r.remove) }) : '',
    ]
      .filter(Boolean)
      .join('; ') || t('since.reports.same')
  );
}

/* ── Запись ── */

export interface InfoWriter {
  orgId: string;
  today: IsoDate;
  t: Translate;
}

/**
 * Сменить сведения у контрагента (строку уже заблокировали): статусы по УГНС, тариф Соцфонда и сроки — как
 * «Изменить». `month` — месяц журнала, `redue` — пересчитать сроки открытых отчётов.
 */
async function changeInfo(
  tx: Tx,
  who: InfoWriter,
  row: NonNullable<Awaited<ReturnType<typeof lockContractor>>>,
  fields: ContractorInfoValues,
  o: {
    month: YearMonth | null;
    redue: boolean;
    bulk?: boolean;
    note?: string;
    confirmation?: ContractorGkedConfirmation;
  },
): Promise<void> {
  const { t, today } = who;
  const before = await readContractorFields(tx, row);
  const next = withInfo(before, fields);
  const office = await officeBenefitsOf(
    tx,
    before.benefits,
    { from: before.taxOfficeCode, to: next.taxOfficeCode },
    t,
    fields.benefits ? next.benefits : undefined,
  );
  const benefits = fields.benefits || office.notes.length ? office.benefits : before.benefits;
  const [sf, types] = [
    await socfundContext(tx, next.gked, next.formCode),
    (await activeAssignments(tx, row.id)).codes,
  ];
  const flags = before.socfundFlags ?? {};
  const socfund = socfundPatch(
    socfundSubjectOf({ ...next, benefits: benefits.map((b) => b.code), flags }, sf.form, types),
    before.socfundTariff ?? null,
    socfundInputOf(undefined, flags),
    sf.dict,
    benefits,
  );
  const confirmation = await gkedConfirmationFor(tx, { ...next, benefits }, before, o.confirmation);
  if (o.month) await setInfoMonth(tx, o.month);
  await updateContractor(
    tx,
    who.orgId,
    row.id,
    row.version,
    {
      ...infoPatch(fields),
      ...(socfund.benefits !== before.benefits ? { benefits: socfund.benefits } : {}),
      socfundFlags: socfund.socfundFlags,
      socfundTariff: socfund.socfundTariff,
      ...(confirmation ? { gkedConfirmation: confirmation } : {}),
    },
    undefined,
    o.redue ? { today, texts: redueTexts(t) } : undefined,
    undefined,
    { bulk: o.bulk ?? false, ...(o.note ? { changes: [infoNote(o.note)] } : {}) },
  );
  if (o.month) {
    await flushInfoLog(tx);
    await setInfoMonth(tx, null);
  }
  await writeContractorNotes(tx, row.id, office.notes);
}

/**
 * Право на режим подтвердили, когда планировали перемену, и сведения с тех пор те же. Не спрашивали или вид
 * деятельности сменился — карточка остаётся без подтверждения и попросит его сама.
 */
async function gkedConfirmationFor(
  tx: Tx,
  next: ContractorFields,
  before: ContractorFields,
  planned: ContractorGkedConfirmation | undefined,
) {
  if (!planned) return null;
  const { check, ok, sig } = await gkedCheckOf(tx, {
    ...next,
    gkedConfirmation: before.gkedConfirmation,
  });
  return check.confirm.length && !ok && planned.sig === sig ? planned : null;
}

/** «Режим «…» выключен в справочнике». */
function offText(off: { kind: InfoKind; code: string }, names: InfoNames, t: Translate): string {
  const dict: Readonly<Record<string, string>> = {
    regime: names.regimes,
    form: names.forms,
    office: names.offices,
    size: {},
    benefits: names.benefits,
  }[off.kind];
  const key = {
    regime: 'since.why.regime',
    form: 'since.why.form',
    office: 'since.why.office',
    size: 'since.why.other',
    benefits: 'since.why.benefit',
  } as const;
  return t(key[off.kind], { name: dict[off.code] ?? off.code });
}

/**
 * Почему выбранные сведения не подходят контрагентам «Изменить параметры» (прототип `cpInfoDefs.skip`): режим
 * запрещён для вида деятельности, налоговый орган уже указан местом учёта. Справочники — одним чтением на всех.
 */
export async function bulkInfoBlocks(
  tx: Tx,
  cs: readonly BulkParamContractor[],
  chosen: readonly CpParam[],
  values: CpParamValues,
  o: { today: IsoDate; t: Translate },
): Promise<void> {
  const { t } = o;
  const picked: ContractorInfoValues = {
    ...(values.regime && values.regime !== '-' ? { regimeCode: values.regime } : {}),
    ...(values.form ? { formCode: values.form } : {}),
    ...(values.office ? { taxOfficeCode: values.office } : {}),
    ...(values.benOn ? { benefits: [{ code: values.benOn, from: null, to: null }] } : {}),
  };
  const names = await infoNames(tx, [picked]);
  // Такое значение в окне выбрать нельзя: выключили, пока оно было открыто, или его нет вовсе.
  const known = { ...names.regimes, ...names.forms, ...names.offices, ...names.benefits };
  const codes = [picked.regimeCode, picked.formCode, picked.taxOfficeCode, values.benOn];
  if (codes.some((x) => x && !(x in known))) {
    apiFail(400, 'validation_failed', 'Нет такого значения', { field: 'values' });
  }
  const [off] = await inactiveInfo(tx, picked);
  if (off) apiFail(400, 'value_inactive', offText(off, names, t), { field: 'values' });
  const after = (c: BulkParamContractor) => {
    const v: ContractorInfo = { ...c.info!, ...cpInfoFields(chosen, values, c.info!) };
    return { ...infoFieldsOf(v), gked: c.gked!.main, gkedExtra: c.gked!.extra };
  };
  if (picked.regimeCode) {
    const checked = cs.map(after);
    const check = await gkedChecker(tx, checked);
    cs.forEach((c, i) => {
      const text = gkedBlockText(check(checked[i]!).check, t);
      if (text) c.info!.blocked = { ...c.info!.blocked, regime: text };
    });
  }
  if (values.office) {
    const places = await placesOf(
      tx,
      cs.map((c) => c.id),
    );
    for (const c of cs) {
      const taken = (places.get(c.id) ?? []).some(
        (p) => p.taxOffice === values.office && !placeClosed(p, o.today),
      );
      if (taken) c.info!.blocked = { ...c.info!.blocked, office: t('since.why.place') };
    }
  }
}

/** Сведения — полями карточки. */
const infoFieldsOf = (v: ContractorInfo) => ({
  regimeCode: v.regimeCode,
  regime2Code: v.regime2Code,
  formCode: v.formCode,
  benefits: v.benefits,
});

const PARAM_KIND = {
  regime: 'regime',
  form: 'form',
  office: 'office',
  size: 'size',
  benOn: 'benefits',
  benOff: 'benefits',
} as const satisfies Record<CpInfoParam, InfoKind>;

/** «Было → станет» сведений контрагента для шага «Проверьте, что изменится» (прототип `txt`). */
export async function bulkInfoRows(
  tx: Tx,
  list: readonly { info: ContractorInfo; params: readonly CpParam[] }[],
  values: CpParamValues,
  t: Translate,
) {
  const next = list.map((x) =>
    x.params
      .filter(isInfoParam)
      .map((param) => ({ param, v: cpInfoFields([param], values, x.info) })),
  );
  const names = await infoNames(tx, [
    ...list.map((x) => x.info),
    ...next.flatMap((x) => x.map((y) => y.v)),
  ]);
  return list.map((x, i) =>
    next[i]!.map(({ param, v }) => ({
      param,
      was: infoValueText(PARAM_KIND[param], x.info, names, t),
      now: infoValueText(PARAM_KIND[param], v, names, t),
    })),
  );
}

/**
 * Почему перемену нельзя применить (прототип `cpPlanWhy`): значение отключено в справочнике, режим запрещён
 * для вида деятельности, новый налоговый орган уже место учёта, назначаемый вид отчёта выключен.
 */
export async function infoProblem(
  tx: Tx,
  id: string,
  before: ContractorFields,
  fields: ContractorInfoValues,
  o: { reports?: PlannedReports | null; today: IsoDate; t: Translate },
): Promise<string | null> {
  const { t } = o;
  const was = infoOf(before);
  const had = new Set([
    was.regimeCode,
    was.regime2Code,
    was.formCode,
    was.taxOfficeCode,
    ...was.benefits.map((b) => b.code),
  ]);
  const off = (await inactiveInfo(tx, fields)).find((x) => !had.has(x.code));
  if (off) return offText(off, await infoNames(tx, [fields]), t);
  if (fields.taxOfficeCode && fields.taxOfficeCode !== before.taxOfficeCode) {
    const places = (await placesOf(tx, [id])).get(id) ?? [];
    if (places.some((p) => p.taxOffice === fields.taxOfficeCode && !placeClosed(p, o.today)))
      return t('since.why.place');
  }
  if (fields.regimeCode) {
    const block = gkedBlockText((await gkedCheckOf(tx, withInfo(before, fields))).check, t);
    if (block) return block;
  }
  if (o.reports?.add.length) {
    const connected = await connectedReportTypes(tx);
    const dict = await reportPickDict(tx, []);
    for (const code of o.reports.add) {
      const type = dict.types.find((x) => x.code === code);
      if (!type || isTypeOff(type) || !connected.includes(code))
        return t('since.why.type', { name: type?.shortName ?? code });
    }
  }
  return null;
}

/** Запланировать перемену, с записью в истории (прототип `cpSinceDo`). */
export async function planInfo(
  tx: Tx,
  id: string,
  before: ContractorInfo,
  fields: ContractorInfoValues,
  month: YearMonth,
  o: {
    edit: string | null;
    bulk?: boolean;
    /** Право на режим подтверждено сейчас; массовое окно его не спрашивает. */
    confirmation?: ContractorGkedConfirmation;
    t: Translate;
  },
): Promise<PlannedChangeRow> {
  const { t } = o;
  const plan = await savePlanned(tx, id, {
    fields,
    month,
    edit: o.edit,
    gkedConfirmation: o.confirmation ?? null,
  });
  const names = await infoNames(tx, [before, fields]);
  const text = t(o.edit ? 'since.hist.replanned' : 'since.hist.planned', {
    month: monthLabelGen(month),
    what: infoChangeText(before, fields, names, t),
  });
  await writeInfoNote(tx, id, o.bulk ? t('since.hist.bulk', { text }) : text);
  return plan;
}

/** «Действует с октября 2026: Режим: … → …» — пометка записи истории о перемене с прошлого месяца. */
export async function pastNote(
  tx: Tx,
  id: string,
  before: ContractorInfo,
  fields: ContractorInfoValues,
  month: YearMonth,
  t: Translate,
): Promise<string> {
  const rows = (await contractorInfoRows(tx, [id])).get(id) ?? [];
  const was = infoAt(rows, before, month);
  const names = await infoNames(tx, [was, fields]);
  return t('since.hist.past', {
    month: monthLabelGen(month),
    what: infoChangeText(was, fields, names, t),
  });
}

/** Массовая смена сведений одного контрагента (прототип `cpInfoDefs`, `cpSinceDo` с `mass`). */
export async function bulkInfo(
  tx: Tx,
  who: InfoWriter,
  id: string,
  fields: ContractorInfoValues,
  month: YearMonth,
): Promise<void> {
  const row = await lockContractor(tx, id, undefined);
  if (!row) notFound();
  const before = infoOf(await readContractorFields(tx, row));
  const mode = sinceMode(month, monthOf(who.today));
  if (mode === 'plan') {
    await planInfo(tx, id, before, fields, month, { edit: null, bulk: true, t: who.t });
    return;
  }
  await changeInfo(tx, who, row, fields, {
    month: mode === 'past' ? month : null,
    redue: mode === 'now',
    bulk: true,
    ...(mode === 'past' ? { note: await pastNote(tx, id, before, fields, month, who.t) } : {}),
  });
  if (row.kind === 'regular') await markReportsWait(tx, id, fields, month);
}

/** После сохранения с месяцем: что открыть карточке. */
export async function sinceSaved(
  tx: Tx,
  id: string,
  subject: AccessSubject,
  o: { mode: 'plan' | 'past'; month: YearMonth; planId: string | null; t: Translate },
): Promise<SinceSaved> {
  const { inside, made, hidden } = await sinceReports(tx, id, o.month, o.mode, subject, o.t);
  return { mode: o.mode, month: o.month, planId: o.planId, inside, made, hidden };
}

/* ── Применение в наступивший месяц ── */

/**
 * Месяц наступил (прототип `cpPlanApply`): сведения и отчёты меняются, как выбрано заранее. Строка
 * контрагента и перемены заблокированы, применённая перемена второй раз не берётся, поэтому повторный запуск
 * ничего не удваивает. Снятый вид заканчивается накануне, из его отчётов удаляются только нетронутые «К сдаче»
 * с этого месяца; назначенный начинается с первого периода, который начался не раньше месяца.
 */
async function applyPlanned(
  tx: Tx,
  who: InfoWriter & { now: Date; texts: Awaited<ReturnType<typeof serverTexts>> },
  due: { id: string; contractorId: string },
): Promise<'applied' | 'failed' | 'gone'> {
  const { t, today } = who;
  const row = await lockContractor(tx, due.contractorId, undefined);
  const plan = row && (await lockPlanned(tx, row.id, due.id));
  if (!plan || plan.status !== 'waiting' || row.serviceStatus === 'archived') return 'gone';
  const month = plannedMonth(plan);
  if (month > monthOf(today)) return 'gone';
  const before = await readContractorFields(tx, row);
  const label = { month: monthLabelGen(month) };
  const why = await infoProblem(tx, row.id, before, plan.fields, {
    reports: plan.reports,
    today,
    t,
  });
  if (why) {
    if (plan.reason !== why) {
      await setPlannedProblem(tx, plan.id, why);
      const names = await infoNames(tx, [plan.fields]);
      const what = infoWhatText(plan.fields, names, t);
      await writeInfoNote(tx, row.id, t('since.hist.bad', { ...label, what, why }));
    }
    return 'failed';
  }
  const names = await infoNames(tx, [infoOf(before), plan.fields]);
  await changeInfo(tx, who, row, plan.fields, {
    month,
    redue: true,
    ...(plan.gkedConfirmation ? { confirmation: plan.gkedConfirmation } : {}),
  });
  const parts = [infoChangeText(infoOf(before), plan.fields, names, t)];
  if (plan.reports && row.kind === 'regular') {
    parts.push(await applyPlannedReports(tx, who, row.id, plan.reports, month));
  } else if (row.kind !== 'regular') {
    await setPlannedReports(tx, { id: plan.id }, { add: [], remove: [] });
  }
  await decidePlanned(tx, [plan.id], 'applied', who.now);
  await writeInfoNote(
    tx,
    row.id,
    t('since.hist.applied', { month: monthLabel(month), what: parts.join('; ') }),
  );
  return 'applied';
}

async function applyPlannedReports(
  tx: Tx,
  who: InfoWriter & { texts: Awaited<ReturnType<typeof serverTexts>> },
  id: string,
  pick: PlannedReports,
  month: YearMonth,
): Promise<string> {
  const { t, today } = who;
  const from: IsoDate = `${month}-01`;
  const active = await activeAssignments(tx, id);
  const remove = pick.remove.filter((c) => active.codes.includes(c));
  const { deleted } = await removePickedTypes(tx, id, remove, {
    today,
    from,
    drop: { cur: true, past: false },
    reason: () => t('since.hist.removed', { month: monthLabelGen(month) }),
    deleteReason: t('cp.pick.history.report_deleted'),
  });
  const row = await lockContractor(tx, id, undefined);
  const fields = await readContractorFields(tx, row!);
  const pickFields = pickFieldsFrom(fields, active.singleTax);
  const dict = await reportPickDict(tx, gkedCodesOf(pickFields));
  const add = pick.add.filter((c) => !active.codes.includes(c));
  await assignPickedTypes(
    tx,
    { orgId: who.orgId, contractorId: id },
    dict.types.filter((x) => add.includes(x.code)),
    pickFields,
    {
      today,
      scope: undefined,
      texts: who.texts,
      fromMonth: (type) => firstPeriodFrom(type.period, month),
    },
  );
  const names = new Map(dict.types.map((x) => [x.code, x.shortName]));
  return (
    t('since.hist.applied_reports', { text: plannedReportsText(pick, names, t) }) +
    (deleted ? t('since.hist.applied_deleted', { n: deleted }) : '')
  );
}

/**
 * «Запланированные изменения» (доработки 26.12.2026, П5): месяц наступил — сведения и отчёты контрагента
 * меняются, как выбрано заранее. Раньше создания отчётов (`reports.create-due` в :05), чтобы первый отчёт
 * нового месяца создался уже по новым сведениям. Каждая перемена — своей транзакцией: упавшая не мешает
 * остальным.
 */
export const plannedChangesJob: Job = {
  name: 'contractors.planned-changes',
  cron: '3 0,6,12,18 * * *',
  lookbackMinutes: 6 * 60,
  async run(ctx) {
    const now = ctx.clock.now();
    const today = bishkekDate(now);
    const texts = await serverTexts(ctx);
    const t: Translate = (key, params) => formatText(texts(key), params);
    const failed: string[] = [];
    let firstError: unknown;
    let applied = 0;
    const attempt = async <T>(orgId: string, what: string, run: () => Promise<T>) => {
      try {
        return await run();
      } catch (err) {
        failed.push(what);
        firstError ??= err;
        ctx.logger.error(
          { job: 'contractors.planned-changes', orgId, what, err },
          'запланированное изменение не применено',
        );
        return null;
      }
    };
    for (const orgId of await orgIds(ctx.db)) {
      const org = { orgId, kind: 'job' } as const;
      const list = await attempt(orgId, orgId, () =>
        withOrgContext(ctx.db, org, (tx) => duePlanned(tx, today)),
      );
      for (const due of list ?? []) {
        const done = await attempt(orgId, due.id, () =>
          withOrgContext(ctx.db, org, (tx) =>
            applyPlanned(tx, { orgId, today, now, t, texts }, due),
          ),
        );
        if (done === 'applied') applied += 1;
      }
    }
    if (failed.length) {
      throw new Error(`contractors.planned-changes: не применены: ${failed.length}`, {
        cause: firstError,
      });
    }
    return applied;
  },
};

/* ── Методы API ── */

const idParam = z.object({ id: Uuid });
const planParam = z.object({ id: Uuid, planId: Uuid });
const readResponses = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет права', content: error },
  404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
} as const;
const infoBody = { 'application/json': { schema: ContractorInfoOut } };

/** «режим» — названием, остальное — «размер бизнеса — Малый» (прототип `cpPlanHtml`). */
const planLine = (v: ContractorInfoValues, names: InfoNames, t: Translate) =>
  infoKindsOf(v)
    .map((k) =>
      k === 'regime'
        ? infoValueText(k, v, names, t)
        : t('since.plan.item', {
            kind: t(`since.kind.${k}`).replace(/^./, (x) => x.toLowerCase()),
            value: infoValueText(k, v, names, t),
          }),
    )
    .join('; ');

/** Плашки перемен и «Сведения по месяцам» карточки. */
export async function infoView(tx: Tx, id: string, t: Translate, scope: SQL | undefined) {
  const all = await plannedChanges(tx, id);
  const waiting = all.filter((p) => p.status === 'waiting');
  const journal = infoJournal((await contractorInfoRows(tx, [id])).get(id) ?? []);
  const names = await infoNames(tx, [
    ...waiting.map((p) => p.fields),
    ...journal.flatMap((r) => [r.was, r.now]),
  ]);
  const people = await employeeNamesByUser(
    tx,
    journal.flatMap((r) => (r.by ? [r.by] : [])),
  );
  const types = waiting.some((p) => p.reports)
    ? new Map((await reportPickDict(tx, [])).types.map((x) => [x.code, x.shortName]))
    : new Map<string, string>();
  const applied = all.filter((p) => p.status === 'applied').map(plannedMonth);
  return {
    rereg: await reregLinks(tx, id, scope),
    plans: waiting.map((p) => ({
      id: p.id,
      month: plannedMonth(p),
      what: planLine(p.fields, names, t),
      problem: p.reason,
      reportsText: p.reports ? plannedReportsText(p.reports, types, t) : null,
      reports: p.reports,
      fields: infoPatch(p.fields),
      version: p.version,
    })),
    waitFrom: applied.sort().at(-1) ?? null,
    journal: journal.map((r) => ({
      month: r.month,
      kind: r.kind,
      was: infoValueText(r.kind, r.was, names, t),
      now: infoValueText(r.kind, r.now, names, t),
      by: r.by ? (people.get(r.by) ?? null) : null,
      at: r.at.toISOString(),
    })),
  };
}

export const contractorInfoRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/info',
  tags: ['contractors'],
  summary: 'Запланированные изменения и «Сведения по месяцам» контрагента',
  middleware: [requirePermission('cpView')] as const,
  request: { params: idParam },
  responses: {
    200: { description: 'Перемены и журнал', content: infoBody },
    ...readResponses,
  },
});

export function contractorInfoHandler(
  deps: ApiDeps,
): RouteHandler<typeof contractorInfoRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const r = await getContractor(tx, id, {
        scope: scopeSqlOf(subjectOf(c)),
        today: todayOf(deps),
      });
      return r ? infoView(tx, id, t, scopeSqlOf(subjectOf(c))) : notFound();
    });
    return c.json(out, 200);
  };
}

/** Сведения окна поверх карточки. */
const infoFromPatch = (before: ContractorInfo, p: z.output<typeof ContractorInfoPatch>) => {
  const { benefits, ...rest } = p;
  return {
    ...before,
    ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
    ...(benefits
      ? { benefits: benefits.map((b) => ({ code: b.code, from: b.validFrom, to: b.validTo })) }
      : {}),
  } as ContractorInfo;
};

export const sincePreviewRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/since',
  tags: ['contractors'],
  summary: '«Что изменится» с выбранного месяца: сведения, созданные отчёты, запланированное',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: {
    params: idParam,
    body: { required: true, content: { 'application/json': { schema: SincePreviewRequest } } },
  },
  responses: {
    200: {
      description: 'Что изменится',
      content: { 'application/json': { schema: SincePreview } },
    },
    ...readResponses,
    400: { description: 'Месяц раньше начала обслуживания или дальше двух лет', content: error },
  },
});

export function sincePreviewHandler(deps: ApiDeps): RouteHandler<typeof sincePreviewRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { month, fields, planId } = c.req.valid('json');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const r = await getContractor(tx, id, { scope: scopeSqlOf(subject), today });
      if (!r) notFound();
      const mode = sinceMode(month, monthOf(today));
      if (mode !== 'now') checkSince(month, today, r.startDate, t);
      const current = recordInfo(r);
      const diff = infoDiff(current, infoFromPatch(current, fields));
      const was =
        mode === 'past'
          ? infoAt((await contractorInfoRows(tx, [id])).get(id) ?? [], current, month)
          : current;
      const others = (await plannedChanges(tx, id)).filter(
        (p) => p.status === 'waiting' && p.id !== planId,
      );
      const names = await infoNames(tx, [was, diff, ...others.map((p) => p.fields)]);
      const facts = await sinceReports(tx, id, month, mode, subject, t);
      return {
        mode,
        rows: infoKindsOf(diff).map((kind) => {
          const p = others.find((x) => infoKindsOf(x.fields).includes(kind));
          const other = p && {
            month: plannedMonth(p),
            value: infoValueText(kind, p.fields, names, t),
          };
          return {
            kind,
            was: infoValueText(kind, was, names, t),
            now: infoValueText(kind, diff, names, t),
            replaces: mode === 'plan' && other ? other : null,
            keeps: mode !== 'plan' && other ? other : null,
          };
        }),
        inside: facts.inside,
        made: facts.made.length + facts.hidden,
      };
    });
    return c.json(out, 200);
  };
}

const planResponses = {
  200: { description: 'Перемены и журнал', content: infoBody },
  ...readResponses,
  ...versionedSaveResponses,
  409: {
    description:
      'Изменение уже применено или отменено; отчёты изменил другой пользователь; контрагент в архиве',
    content: error,
  },
} as const;

/** Контрагент и его ждущая перемена, заблокированные до конца транзакции. */
async function planToChange(
  tx: Tx,
  ids: { id: string; planId: string },
  scope: SQL | undefined,
  t: Translate,
) {
  const row = await lockContractor(tx, ids.id, scope);
  if (!row) notFound();
  if (row.serviceStatus === 'archived') {
    apiFail(409, 'contractor_archived', t('err.contractor_archived'));
  }
  const plan = await lockPlanned(tx, ids.id, ids.planId);
  if (plan?.status !== 'waiting') {
    apiFail(409, 'planned_change_done', t('err.planned_change_done'));
  }
  return { row, plan };
}

export const plannedReportsRoute = createRoute({
  method: 'put',
  path: '/contractors/{id}/planned-changes/{planId}/reports',
  tags: ['contractors'],
  summary: 'Отчёты для запланированного изменения: их снимут и назначат с того же месяца',
  middleware: [requirePermission('cpView'), requirePermission('assign')] as const,
  request: {
    params: planParam,
    body: { required: true, content: { 'application/json': { schema: PlannedReportsRequest } } },
  },
  responses: {
    ...planResponses,
    200: { description: 'Перемены и журнал', content: infoBody },
    400: { description: 'Вид не подходит контрагенту с новыми сведениями', content: error },
  },
});

export function plannedReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof plannedReportsRoute, AppEnv> {
  return async (c) => {
    const ids = c.req.valid('param');
    const body = c.req.valid('json');
    const today = todayOf(deps);
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const { row, plan } = await planToChange(tx, ids, pickScopeOf(subjectOf(c)), t);
      if (row.kind !== 'regular') {
        apiFail(409, 'contractor_oneoff', REPORT_MESSAGES.contractor_oneoff);
      }
      if (plan.version !== body.version) {
        apiFail(409, 'planned_change_done', t('err.planned_change_done'));
      }
      const active = await activeAssignments(tx, ids.id);
      if (!sameSet(active.codes, body.assigned)) {
        apiFail(409, 'report_pick_changed', t('err.report_pick_changed'));
      }
      const fields = withInfo(await readContractorFields(tx, row), plan.fields);
      const pickFields = pickFieldsFrom(fields, active.singleTax);
      const connected = await connectedReportTypes(tx);
      const s = await reportPickSubject(tx, pickFields, connected);
      const dict = await reportPickDict(tx, gkedCodesOf(pickFields));
      const change = reportPickChanges(active.codes, [...new Set(body.codes)]);
      checkAddedTypes(change.add, { dict, connected, subject: s, today, t });
      await setPlannedReports(tx, { id: plan.id }, change);
      const names = new Map(dict.types.map((x) => [x.code, x.shortName]));
      await writeInfoNote(
        tx,
        ids.id,
        t('since.hist.picked', {
          month: monthLabelGen(plannedMonth(plan)),
          text: plannedReportsText(change, names, t),
        }),
      );
      return infoView(tx, ids.id, t, scopeSqlOf(subjectOf(c)));
    });
    return c.json(out, 200);
  };
}

export const cancelPlannedRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/planned-changes/{planId}/cancel',
  tags: ['contractors'],
  summary: 'Отменить запланированное изменение: действуют прежние сведения',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: { params: planParam },
  responses: planResponses,
});

export function cancelPlannedHandler(
  deps: ApiDeps,
): RouteHandler<typeof cancelPlannedRoute, AppEnv> {
  return async (c) => {
    const ids = c.req.valid('param');
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const { plan } = await planToChange(tx, ids, scopeSqlOf(subjectOf(c)), t);
      await decidePlanned(tx, [plan.id], 'cancelled');
      const names = await infoNames(tx, [plan.fields]);
      await writeInfoNote(
        tx,
        ids.id,
        t('since.hist.cancelled', {
          month: monthLabelGen(plannedMonth(plan)),
          what: infoWhatText(plan.fields, names, t),
        }),
      );
      return infoView(tx, ids.id, t, scopeSqlOf(subjectOf(c)));
    });
    return c.json(out, 200);
  };
}

export const keepReportsRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/planned-changes/keep',
  tags: ['contractors'],
  summary: '«Менять не нужно»: после смены сведений отчёты остаются прежними',
  middleware: [requirePermission('cpView'), requirePermission('assign')] as const,
  request: { params: idParam },
  responses: planResponses,
});

export function keepReportsHandler(deps: ApiDeps): RouteHandler<typeof keepReportsRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const t = await translateOf(deps);
    const out = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const row = await lockContractor(tx, id, pickScopeOf(subjectOf(c)));
      if (!row) notFound();
      if ((await plannedChanges(tx, id)).some((p) => p.status === 'applied')) {
        await setPlannedReports(tx, { appliedOf: id }, { add: [], remove: [] });
        await writeInfoNote(tx, id, t('since.hist.kept'));
      }
      return infoView(tx, id, t, scopeSqlOf(subjectOf(c)));
    });
    return c.json(out, 200);
  };
}
