import { FirmRefusedError, payAccountOf, type FirmAccountColumns, type Tx } from '@buhuchet/db';
import { refuseFirm } from './common';

/**
 * «Куда поступили» оплаты услуги и проекта, «С какого счёта» бонуса: счёт записи по выбору в окне.
 * Функция «Управленческий учёт» выключена — счёт не пишется, как в прототипе (`maAccVal`).
 */
export async function paymentAccount(
  tx: Tx,
  features: { mgmt: boolean },
  key: string | undefined,
  t: (key: string) => string,
): Promise<FirmAccountColumns | undefined> {
  if (!features.mgmt) return undefined;
  try {
    return await payAccountOf(tx, key, t);
  } catch (e) {
    if (e instanceof FirmRefusedError) return refuseFirm(e);
    throw e;
  }
}
