import {
  FIRM_CASH,
  FIRM_OWNER,
  formatText,
  localPhoneText,
  type FirmAccountKind,
} from '@buhuchet/domain';
import { asc, eq, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import { bankNamesOf } from '../../fees/fees';
import type { ListTexts } from '../../list';
import { banks, orgAccounts } from '../../schema';
import { phoneCodeList } from '../../staff/staff';
import { FirmRefusedError } from './errors';

/*
 * Счета фирмы (ТЗ «Доработки 01.01.2027», П2; прототип modules/mgmt-core.js — `maAccs`, `maAcc`): счета и
 * кошельки из реквизитов организации, «Наличные», «У владельца». Счёт в записях — вид, номер и подпись.
 */

export interface FirmAccountInfo {
  /** `cash`, `owner` или id счёта организации. */
  key: string;
  kind: 'acc' | 'phone' | 'cash' | 'owner';
  name: string;
  sub: string;
  mainTax: boolean;
  /** Счёт для оплат обслуживания «по умолчанию». */
  mainFee: boolean;
}

/** Ссылка на счёт в записи. */
export interface FirmAccountColumns {
  accountKind: FirmAccountKind;
  accountId: string | null;
  accountLabel: string;
}

/** Все счета фирмы: сначала из реквизитов (по порядку добавления), затем «Наличные» и «У владельца». */
export async function firmAccounts(tx: Tx, t: ListTexts): Promise<FirmAccountInfo[]> {
  const rows = await tx
    .select({
      id: orgAccounts.id,
      kind: orgAccounts.kind,
      accountNo: orgAccounts.accountNo,
      phone: orgAccounts.phone,
      bank: banks.name,
      phoneBanks: orgAccounts.phoneBanks,
      purpose: orgAccounts.purpose,
      mainTax: orgAccounts.mainTax,
      mainFee: orgAccounts.mainFee,
    })
    .from(orgAccounts)
    .leftJoin(banks, eq(banks.code, orgAccounts.bankCode))
    .orderBy(asc(orgAccounts.createdAt), asc(orgAccounts.id));
  const phones = rows.some((a) => a.kind === 'phone') ? await phoneCodeList(tx) : [];
  const names = await bankNamesOf(
    tx,
    rows.flatMap((a) => a.phoneBanks),
  );
  // «Основной» для обслуживания — как `fpTo` прототипа: отмеченный, иначе первый, куда платят за обслуживание.
  const main =
    rows.find((a) => a.mainFee) ?? rows.find((a) => a.purpose !== 'tax') ?? rows[0] ?? null;
  return [
    ...rows.map((a): FirmAccountInfo => {
      const phone = a.kind === 'phone';
      const banksText = a.phoneBanks.map((c) => names.get(c) ?? c).join(', ');
      return {
        key: a.id,
        kind: phone ? 'phone' : 'acc',
        name: phone
          ? formatText(t('ma.acc.wallet'), { number: localPhoneText(a.phone ?? '', phones) })
          : (a.bank ?? a.accountNo ?? ''),
        sub: phone
          ? banksText || t('ma.acc.wallet_sub')
          : formatText(t('ma.acc.acc_sub'), { number: a.accountNo ?? '' }),
        mainTax: a.mainTax,
        mainFee: a === main,
      };
    }),
    ...([FIRM_CASH, FIRM_OWNER] as const).map((key): FirmAccountInfo => ({
      key,
      kind: key,
      name: t(`ma.acc.${key}`),
      sub: t(`ma.acc.${key}_sub`),
      mainTax: false,
      mainFee: false,
    })),
  ];
}

/** Название счёта по ключу: счёт удалён — как он назывался в записи. */
export const firmAccountName = (
  accounts: readonly FirmAccountInfo[],
  key: string,
  label: string,
  t: ListTexts,
): string => accounts.find((a) => a.key === key)?.name ?? (label || t('ma.acc.deleted'));

/** Ссылка на счёт для записи; чужой или удалённый — отказ. */
export function firmAccountColumns(
  accounts: readonly FirmAccountInfo[],
  key: string,
  field = 'account',
): FirmAccountColumns {
  const a = accounts.find((x) => x.key === key);
  if (!a) throw new FirmRefusedError('firm_account_invalid', 400, field);
  return a.kind === 'cash' || a.kind === 'owner'
    ? { accountKind: a.kind, accountId: null, accountLabel: '' }
    : { accountKind: 'account', accountId: a.key, accountLabel: a.name.slice(0, 200) };
}

/** Счёт записи ключом: пусто — «Без счёта». */
export const accountKeySql = (kind: AnyColumn, id: AnyColumn): SQL<string> =>
  sql<string>`case when ${kind} is null then '' when ${kind} = 'account' then ${id}::text else ${kind} end`;
