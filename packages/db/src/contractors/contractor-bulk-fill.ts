import {
  RecordNotFoundError,
  type CpFillChange,
  type CpFillSubject,
  type IsoDate,
  type Translate,
} from '@buhuchet/domain';
import { and, asc, inArray, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { addTariff, feeSubjectsWithPayments, type FeePaymentRow } from '../fees/fees';
import { contractors } from '../schema';
import { syncServiceStatuses, type ServiceTexts } from './contractor-service';
import { startDateFacts } from './contractor-start';
import { updateContractor, type ContractorFields } from './contractors';

/*
 * «Заполнить по списку» у выбранных контрагентов (доработки 10.12.2026, параметры оплаты, блок 1, пункт 3;
 * прототип v202 `cpFillDlg`): контрагенты окна с текущими значениями и запись. Что меняется, что неверно и
 * кто пропускается, решают правила `cpFillPlan` домена; права, функции и область проверяет метод API. Каждое
 * изменение — тем же действием, что в карточке («Изменить контрагента», «Новая ставка»), с пометкой
 * «массовое изменение»; отменить разом нельзя.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Контрагент окна: название и ИНН строки таблицы, версия для правки полей. */
export interface BulkFillContractor extends CpFillSubject {
  name: string;
  inn: string;
  version: number;
  responsibleId: string | null;
  /** Оплаты за обслуживание — для «Деньги» (долг и аванс до и после). */
  feePayments?: FeePaymentRow[];
  /** Ответственный за сданный отчёт, который мешает новой дате начала: название — только тому, кто его видит. */
  startReportResponsible?: string | null;
  createdOn: IsoDate;
}

/**
 * Контрагенты окна по номерам — в порядке номеров `ids` (порядок списка «Контрагенты»): все в области
 * `scope` (кого-то нет или он вне области — «не найден», весь запрос отказывает). С `lock` — строки
 * заблокированы до конца транзакции одним запросом в порядке номера. `fee` — с платой за обслуживание и
 * оплатами (тому, кто её видит); `starts` — новые даты начала: что им мешает (прототип `cpStartWhy`).
 */
export async function bulkFillContractors(
  tx: Tx,
  ids: readonly string[],
  scope: SQL | undefined,
  o: {
    lock: boolean;
    fee: boolean;
    starts?: ReadonlyMap<string, IsoDate>;
    today: IsoDate;
    t: Translate | null;
  },
): Promise<BulkFillContractor[]> {
  const wanted = [...new Set(ids)];
  const bad = wanted.find((id) => !UUID_RE.test(id));
  if (bad) throw new RecordNotFoundError('contractor', bad);
  if (wanted.length === 0) return [];
  const query = tx
    .select({
      id: contractors.id,
      name: contractors.name,
      inn: contractors.inn,
      version: contractors.version,
      kind: contractors.kind,
      serviceStatus: contractors.serviceStatus,
      start: contractors.startDate,
      phone: contractors.phone,
      head: contractors.head,
      contact: contractors.contact,
      note: contractors.note,
      contractNo: contractors.contractNo,
      contractDate: contractors.contractDate,
      feeDay: contractors.feeDay,
      responsibleId: contractors.responsibleEmployeeId,
    })
    .from(contractors)
    .where(and(inArray(contractors.id, wanted), scope))
    .orderBy(asc(contractors.id));
  const rows = o.lock ? await query.for('update') : await query;
  if (rows.length !== wanted.length) {
    const found = new Set(rows.map((r) => r.id));
    throw new RecordNotFoundError(
      'contractor',
      wanted.find((id) => !found.has(id))!,
    );
  }
  const fees = o.fee ? await feeSubjectsWithPayments(tx, wanted) : null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: BulkFillContractor[] = [];
  for (const id of wanted) {
    const r = byId.get(id)!;
    const f = fees?.get(id);
    const c: BulkFillContractor = {
      id,
      name: r.name,
      inn: r.inn,
      version: r.version,
      responsibleId: r.responsibleId,
      archived: r.serviceStatus === 'archived',
      oneOff: r.kind === 'oneoff',
      start: r.start,
      phone: r.phone,
      head: r.head,
      contact: r.contact,
      note: r.note,
      contractNo: r.contractNo,
      contractDate: r.contractDate,
      feeDay: r.feeDay,
      createdOn: f?.subject.createdOn ?? r.start,
      ...(f ? { fee: f.subject, feePayments: f.payments } : {}),
    };
    // Что мешает новой дате — только тем, кому она меняется (разовые и архивные её не меняют).
    const next = o.starts?.get(id);
    if (next && o.t && !c.archived && !c.oneOff && next !== c.start && next <= o.today) {
      const facts = await startDateFacts(tx, id, next, o.today, o.t);
      c.startFacts = facts;
      c.startReportResponsible = facts.reportResponsibleId;
    }
    out.push(c);
  }
  return out;
}

/**
 * Записать изменения плана (контрагенты заблокированы `bulkFillContractors` с `lock` в этой же транзакции):
 * у каждого по порядку выбранных — поля карточки одной правкой «Изменить контрагента» (дата начала — с
 * причиной окна и досчитанным за добавленные месяцы), затем ставка — как «Новая ставка» (на месяц, где ставка
 * уже есть, — её правка; срок досчитанного — ближайший день оплаты). В истории — «массовое изменение».
 */
export async function applyBulkFill(
  tx: Tx,
  input: {
    orgId: string;
    contractors: readonly BulkFillContractor[];
    change: ReadonlyMap<string, CpFillChange>;
    /** «Причина» окна — одна на всех. */
    reason: string;
    /** Примечание ставки без причины (прототип: «Заполнено по списку»). */
    note: string;
    today: IsoDate;
    scope: SQL | undefined;
    serviceTexts: ServiceTexts;
  },
): Promise<void> {
  const ctx = { today: input.today, scope: input.scope, bulk: true };
  const started: string[] = [];
  for (const c of input.contractors) {
    const ch = input.change.get(c.id);
    if (!ch) continue;
    const patch: Partial<ContractorFields> & { startReason?: string } = {};
    if (ch.phone) patch.phone = ch.phone.to;
    if (ch.head) patch.head = ch.head.to;
    if (ch.contact) patch.contact = ch.contact.to;
    if (ch.note) patch.note = ch.note.to;
    if (ch.contractNo) patch.contractNo = ch.contractNo.to;
    if (ch.contractDate) patch.contractDate = ch.contractDate.to;
    if (ch.fday) patch.feeDay = ch.fday.to;
    if (ch.start) {
      patch.startDate = ch.start.to;
      patch.startReason = input.reason;
      started.push(c.id);
    }
    if (Object.keys(patch).length) {
      await updateContractor(
        tx,
        input.orgId,
        c.id,
        c.version,
        patch,
        input.scope,
        undefined,
        input.today,
        { bulk: true },
      );
    }
    if (ch.tariff) {
      const x = ch.tariff;
      await addTariff(
        tx,
        c.id,
        {
          amount: x.amount,
          period: x.period,
          from: x.from,
          reason: input.reason,
          note: input.reason || input.note,
          fromStart: x.pre,
        },
        ctx,
      );
    }
  }
  // Начало было в будущем, а стало в прошлом — «Обслуживается» сразу (как «Изменить контрагента»).
  if (started.length) {
    await syncServiceStatuses(tx, { today: input.today, texts: input.serviceTexts, ids: started });
  }
}
