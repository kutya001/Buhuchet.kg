import {
  cpResumeFrom,
  RecordNotFoundError,
  type CpParam,
  type CpParamSubject,
  type CpParamValues,
  type HistoryChange,
  type IsoDate,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { enableContractorPage, disableContractorPage } from '../contractor-page/contractor-page';
import { changeService, type ServiceTexts } from './contractor-service';
import { assignContractors } from './contractors';
import { updateWithHistory } from '../history';
import { syncMoneyHolders } from '../money/money-tax';
import { contractorPages, contractors } from '../schema';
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
  return rows.map((r) => ({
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
  }));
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

  const resp = list.filter((x) => has(x, 'resp')).map((c) => c.id);
  if (resp.length && values.resp) {
    await assignContractors(tx, resp, values.resp, input.scope, { bulk: true });
  }
}
