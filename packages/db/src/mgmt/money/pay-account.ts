import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import type { ListTexts } from '../../list';
import { oneOffServicePayments, projectPayments } from '../../schema';
import { firmAccountColumns, firmAccounts, type FirmAccountColumns } from './accounts';

/*
 * «Куда поступили» в окнах оплаты услуги и проекта и «С какого счёта» у бонуса (ТЗ «Доработки 01.01.2027»,
 * П2; прототип modules/mgmt-money.js — `maAccFld`, `maAccVal`, `maBackAcc`).
 */

/** Выбранный в окне счёт — колонками записи; не выбран — оплата останется «Без счёта». */
export const payAccountOf = async (
  tx: Tx,
  key: string | undefined,
  t: ListTexts,
): Promise<FirmAccountColumns | undefined> =>
  key ? firmAccountColumns(await firmAccounts(tx, t), key) : undefined;

/** Счёт записи одной строкой — для сравнения повтора запроса: тот же ключ с другим счётом — не повтор. */
export const accountRef = (t: typeof oneOffServicePayments | typeof projectPayments) =>
  sql<string>`coalesce(${t.accountKind}, '') || ':' || coalesce(${t.accountId}::text, '')`;
export const accountRefOf = (a: FirmAccountColumns | undefined): string =>
  `${a?.accountKind ?? ''}:${a?.accountId ?? ''}`;

const columns = (r: {
  kind: string | null;
  id: string | null;
  label: string;
}): FirmAccountColumns => ({
  accountKind: r.kind as FirmAccountColumns['accountKind'],
  accountId: r.id,
  accountLabel: r.label,
});

/** Возврат по услуге уходит с того счёта, куда пришла последняя оплата (прототип `maBackAcc`). */
export async function lastServiceAccount(
  tx: Tx,
  serviceId: string,
): Promise<FirmAccountColumns | undefined> {
  const [row] = await tx
    .select({
      kind: oneOffServicePayments.accountKind,
      id: oneOffServicePayments.accountId,
      label: oneOffServicePayments.accountLabel,
    })
    .from(oneOffServicePayments)
    .where(
      and(
        eq(oneOffServicePayments.serviceId, serviceId),
        isNull(oneOffServicePayments.deletedAt),
        sql`not ${oneOffServicePayments.back}`,
        isNotNull(oneOffServicePayments.accountKind),
      ),
    )
    .orderBy(desc(oneOffServicePayments.createdAt))
    .limit(1);
  return row && columns(row);
}

/** То же у проекта. */
export async function lastProjectAccount(
  tx: Tx,
  projectId: string,
): Promise<FirmAccountColumns | undefined> {
  const [row] = await tx
    .select({
      kind: projectPayments.accountKind,
      id: projectPayments.accountId,
      label: projectPayments.accountLabel,
    })
    .from(projectPayments)
    .where(
      and(
        eq(projectPayments.projectId, projectId),
        isNull(projectPayments.deletedAt),
        sql`not ${projectPayments.back}`,
        isNotNull(projectPayments.accountKind),
      ),
    )
    .orderBy(desc(projectPayments.createdAt))
    .limit(1);
  return row && columns(row);
}
