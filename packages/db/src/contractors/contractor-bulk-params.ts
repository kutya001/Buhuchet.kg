import {
  CP_FEE_PARAMS,
  cpResumeFrom,
  RecordNotFoundError,
  type CpParam,
  type CpParamSubject,
  type CpParamValues,
  type HistoryChange,
  type IsoDate,
  type StartDateFacts,
  type Translate,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { enableContractorPage, disableContractorPage } from '../contractor-page/contractor-page';
import {
  addTariff,
  feeSubjectsWithPayments,
  markFeeOff,
  markFeeOwn,
  setFeeFirstMonth,
  type FeeOffTexts,
  type FeePaymentRow,
  type FeeSubject,
} from '../fees/fees';
import { changeService, syncServiceStatuses, type ServiceTexts } from './contractor-service';
import { startDateFacts } from './contractor-start';
import { assignContractors, updateContractor } from './contractors';
import { updateWithHistory } from '../history';
import { syncMoneyHolders } from '../money/money-tax';
import { contractorBenefits, contractorGkedExtra, contractorPages, contractors } from '../schema';
import { infoOf } from './contractor-info';
import { servicePeriodsOf } from './service-periods';

/*
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamsDlg`): контрагенты окна и запись изменений. Что меняется и кто пропускается, решают правила
 * `cpParamsPlan` домена; права, функции и область проверяет метод API. Каждое изменение — своей
 * записью истории контрагента с пометкой «массовое изменение» (поле `bulk`), как `log(…, ' · массовое
 * изменение')` прототипа; отменить разом нельзя.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Пометка записи истории «массовое изменение». */
const BULK: HistoryChange[] = [{ field: 'bulk', to: true }];

/** Контрагент окна: название для «Пропускаются» и версия для правки полей денег. */
export interface BulkParamContractor extends CpParamSubject {
  name: string;
  version: number;
  /** Плата за обслуживание и что мешает новой дате начала — когда выбран параметр оплаты. */
  fee?: FeeSubject & { startFacts?: StartDateFacts | null };
  /** Оплаты за обслуживание — для «Деньги» (долг и аванс до и после). */
  feePayments?: FeePaymentRow[];
  /** Ответственный за сданный отчёт, который мешает новой дате начала: название — только тому, кто его видит. */
  startReportResponsible?: string | null;
  /** Виды деятельности — для сверки режима, вместе со сведениями (`info`). */
  gked?: { main: string | null; extra: string[] };
}

/**
 * Что загрузить для параметров оплаты (доработки 10.12.2026, блок 1, пункт 4): плату за обслуживание с
 * оплатами; с `start` — ещё что мешает новой дате начала (прототип `cpStartWhy`).
 */
export interface BulkFeeLoad {
  start?: { date: IsoDate; today: IsoDate; t: Translate };
}

/**
 * Контрагенты окна по номерам: все в области `scope` (кого-то нет или он вне области — «не найден»,
 * весь запрос отказывает). С `lock` — строки заблокированы до конца транзакции одним запросом в
 * порядке номера: одновременные изменения не встанут друг другу поперёк.
 */
export async function bulkParamContractors(
  tx: Tx,
  ids: readonly string[],
  scope: SQL | undefined,
  lock: boolean,
  fee?: BulkFeeLoad,
  /** Сведения «Действует с» — когда выбран их параметр. */
  info = false,
): Promise<BulkParamContractor[]> {
  const wanted = [...new Set(ids)];
  const bad = wanted.find((id) => !UUID_RE.test(id));
  if (bad) throw new RecordNotFoundError('contractor', bad);
  if (wanted.length === 0) return [];
  const query = tx
    .select({
      id: contractors.id,
      name: contractors.name,
      version: contractors.version,
      startDate: contractors.startDate,
      regimeCode: contractors.regimeCode,
      regime2Code: contractors.regime2Code,
      formCode: contractors.formCode,
      taxOfficeCode: contractors.taxOfficeCode,
      bizSize: contractors.bizSize,
      gked: contractors.gked,
      kind: contractors.kind,
      serviceStatus: contractors.serviceStatus,
      paysTo: contractors.paysTo,
      oneSum: contractors.oneSum,
      needReceiptFile: contractors.needReceiptFile,
      needPayFile: contractors.needPayFile,
      responsibleId: contractors.responsibleEmployeeId,
    })
    .from(contractors)
    .where(and(inArray(contractors.id, wanted), scope))
    .orderBy(asc(contractors.id));
  const rows = lock ? await query.for('update') : await query;
  if (rows.length !== wanted.length) {
    const found = new Set(rows.map((r) => r.id));
    throw new RecordNotFoundError(
      'contractor',
      wanted.find((id) => !found.has(id))!,
    );
  }
  const pages = await tx
    .select({ id: contractorPages.contractorId })
    .from(contractorPages)
    .where(and(inArray(contractorPages.contractorId, wanted), eq(contractorPages.enabled, true)));
  const on = new Set(pages.map((p) => p.id));
  const periods = await servicePeriodsOf(tx, wanted);
  const fees = fee ? await feeSubjectsWithPayments(tx, wanted) : null;
  const children = info ? await infoChildren(tx, wanted) : null;
  const out: BulkParamContractor[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    version: r.version,
    archived: r.serviceStatus === 'archived',
    oneOff: r.kind === 'oneoff',
    paysTo: r.paysTo,
    oneSum: r.oneSum,
    needReceiptFile: r.needReceiptFile,
    needPayFile: r.needPayFile,
    pageOn: on.has(r.id),
    periods: periods.get(r.id)!.map((p) => ({ from: p.from, to: p.to })),
    responsibleId: r.responsibleId,
    ...(children
      ? {
          info: {
            ...infoOf({ ...r, benefits: children.benefits.get(r.id) ?? [] }),
            start: r.startDate,
          },
          gked: { main: r.gked, extra: children.gked.get(r.id) ?? [] },
        }
      : {}),
  }));
  if (!fees) return out;
  for (const c of out) {
    const f = fees.get(c.id)!;
    c.fee = f.subject;
    c.feePayments = f.payments;
    // Что мешает новой дате — только тем, кому она меняется (разовые и архивные пропускаются раньше).
    const start = fee?.start;
    if (!start || c.archived || c.oneOff || f.subject.start === start.date) continue;
    const facts = await startDateFacts(tx, c.id, start.date, start.today, start.t);
    c.fee = { ...f.subject, startFacts: facts };
    c.startReportResponsible = facts.reportResponsibleId;
  }
  return out;
}

/** Льготы и дополнительные ГКЭД контрагентов окна — одним чтением на всех. */
async function infoChildren(tx: Tx, ids: readonly string[]) {
  const byId = <T>(rows: readonly (T & { id: string })[]) => {
    const out = new Map<string, T[]>();
    for (const r of rows) out.set(r.id, [...(out.get(r.id) ?? []), r]);
    return out;
  };
  const benefits = await tx
    .select({
      id: contractorBenefits.contractorId,
      code: contractorBenefits.benefitCode,
      validFrom: contractorBenefits.validFrom,
      validTo: contractorBenefits.validTo,
    })
    .from(contractorBenefits)
    .where(inArray(contractorBenefits.contractorId, [...ids]))
    .orderBy(asc(contractorBenefits.benefitCode));
  const extra = await tx
    .select({ id: contractorGkedExtra.contractorId, gked: contractorGkedExtra.gked })
    .from(contractorGkedExtra)
    .where(inArray(contractorGkedExtra.contractorId, [...ids]))
    .orderBy(asc(contractorGkedExtra.sortOrder));
  const gked = new Map([...byId(extra)].map(([id, l]) => [id, l.map((x) => x.gked)]));
  return { benefits: byId(benefits), gked };
}

const FEE_PARAMS: readonly CpParam[] = CP_FEE_PARAMS;

/** Свежая версия контрагента: предыдущие изменения этой же записи её подняли. */
async function versionOf(tx: Tx, id: string): Promise<number> {
  const [row] = await tx
    .select({ version: contractors.version })
    .from(contractors)
    .where(eq(contractors.id, id));
  if (!row) throw new RecordNotFoundError('contractor', id);
  return row.version;
}

/**
 * Записать изменения плана (контрагенты заблокированы `bulkParamContractors` с `lock` в этой же
 * транзакции): поля денег — с версией и переносом денег на новый счёт, страница — со своим кодом у
 * каждого, обслуживание — как «Приостановить» и «Возобновить» карточки (отчёты, статус, «История
 * статусов»), ответственный — как «Назначить ответственного» (отчёты, задачи и деньги переходят).
 */
export async function applyBulkParams(
  tx: Tx,
  input: {
    contractors: readonly BulkParamContractor[];
    change: ReadonlyMap<string, readonly CpParam[]>;
    values: CpParamValues;
    /** «Приостановить с месяца». */
    pauseFrom: YearMonth;
    today: IsoDate;
    scope: SQL | undefined;
    serviceTexts: ServiceTexts;
    newCode: () => string;
    /** Для параметров оплаты (доработки 10.12.2026, блок 1, пункт 4). */
    fee?: {
      orgId: string;
      /** «Причина» окна — одна на всех выбранных. */
      reason: string;
      /** Примечание новой ставки без причины (прототип: «Массовое изменение»). */
      note: string;
      offTexts: FeeOffTexts;
    };
  },
): Promise<void> {
  const { values, change } = input;
  const month = input.today.slice(0, 7);
  const list = input.contractors.filter((c) => change.has(c.id));
  const has = (c: BulkParamContractor, p: CpParam) => change.get(c.id)!.includes(p);

  const moved: string[] = [];
  for (const c of list) {
    const patch: {
      paysTo?: 'emp' | 'org';
      oneSum?: boolean;
      needReceiptFile?: boolean;
      needPayFile?: boolean;
    } = {};
    if (has(c, 'pays')) patch.paysTo = values.pays;
    if (has(c, 'one')) patch.oneSum = values.one;
    if (has(c, 'needf')) patch.needReceiptFile = values.needf;
    if (has(c, 'needpf')) patch.needPayFile = values.needpf;
    if (Object.keys(patch).length === 0) continue;
    await updateWithHistory(tx, {
      table: contractors,
      entity: 'contractor',
      id: c.id,
      version: c.version,
      patch,
      contractorId: c.id,
      changes: BULK,
    });
    if (patch.paysTo) moved.push(c.id);
  }
  await syncMoneyHolders(tx, moved);

  for (const c of list.filter((x) => has(x, 'page'))) {
    if (values.page === 'on') await enableContractorPage(tx, c.id, input.newCode(), BULK);
    else await disableContractorPage(tx, c.id, null, BULK);
  }

  for (const c of list.filter((x) => has(x, 'svc'))) {
    await changeService(
      tx,
      c.id,
      values.svc === 'pause'
        ? { kind: 'pause', from: input.pauseFrom, resume: null, reason: '' }
        : { kind: 'resume', from: cpResumeFrom(c.periods, month) },
      {
        today: input.today,
        scope: input.scope,
        version: null,
        texts: input.serviceTexts,
        bulk: true,
      },
    );
  }

  // Параметры оплаты (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `cpFeeDefs` `run`): у каждого
  // контрагента по порядку окна, каждое — тем же действием, что в карточке (досчитанное получает срок «ближайший
  // день оплаты», в истории — долг «было → стало»), с пометкой «массовое изменение».
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-162 — прототип пишет параметры оплаты одной строкой истории с общим долгом.
  const ctx = { today: input.today, scope: input.scope, bulk: true };
  const started: string[] = [];
  const fee = input.fee;
  const feeList = list.filter((c) => FEE_PARAMS.some((p) => has(c, p)));
  if (feeList.length && !fee) throw new Error('applyBulkParams: параметры оплаты без `fee`');
  for (const c of feeList) {
    if (!fee) break;
    if (has(c, 'start') && values.start) {
      await updateContractor(
        tx,
        fee.orgId,
        c.id,
        await versionOf(tx, c.id),
        { startDate: values.start, startReason: fee.reason },
        input.scope,
        undefined,
        input.today,
        { bulk: true },
      );
      started.push(c.id);
    }
    if (has(c, 'fee') && values.fee) {
      const x = values.fee;
      await addTariff(
        tx,
        c.id,
        {
          amount: x.amount,
          period: x.period,
          from: x.from,
          reason: fee.reason,
          note: fee.reason || fee.note,
          fromStart: x.fromStart,
        },
        ctx,
      );
    }
    if (has(c, 'first') && values.first) {
      await setFeeFirstMonth(tx, c.id, values.first, { ...ctx, reason: fee.reason });
    }
    if (has(c, 'fday') && values.fday !== undefined) {
      await updateWithHistory(tx, {
        table: contractors,
        entity: 'contractor',
        id: c.id,
        version: await versionOf(tx, c.id),
        patch: { feeDay: values.fday },
        contractorId: c.id,
        changes: BULK,
      });
    }
    if (has(c, 'off') && values.off) {
      await markFeeOff(
        tx,
        c.id,
        {
          months: [{ month: values.off.month, on: values.off.on }],
          reason: fee.reason,
          reports: values.off.reports,
          drop: values.off.drop,
        },
        { ...ctx, texts: fee.offTexts },
      );
    }
    if (has(c, 'own') && values.own) {
      await markFeeOwn(
        tx,
        c.id,
        { month: values.own.month, amount: values.own.amount, reason: fee.reason },
        ctx,
      );
    }
  }
  // Начало было в будущем, а стало в прошлом — «Обслуживается» сразу (как «Изменить контрагента»).
  if (started.length) {
    await syncServiceStatuses(tx, { today: input.today, texts: input.serviceTexts, ids: started });
  }

  // Ответственный — последним: с областью «Свои» после передачи другому контрагент уже не «свой», и правки
  // оплаты по нему не нашлись бы.
  const resp = list.filter((x) => has(x, 'resp')).map((c) => c.id);
  if (resp.length && values.resp) {
    await assignContractors(tx, resp, values.resp, input.scope, { bulk: true });
  }
}
