import type { FirmAccountRef, Translate } from '@buhuchet/domain';
import { asc, eq } from 'drizzle-orm';
import type { Tx } from '../../client';
import { banks, orgAccounts } from '../../schema';

/**
 * Где лежат деньги фирмы (прототип `maAccs`): счета из «Реквизитов организации» по порядку, касса и «у
 * владельца». `t` — тексты словаря, взятые до транзакции (`serverTexts`).
 */
export async function firmAccounts(tx: Tx, t: Translate): Promise<FirmAccountRef[]> {
  const rows = await tx
    .select({
      id: orgAccounts.id,
      kind: orgAccounts.kind,
      phone: orgAccounts.phone,
      accountNo: orgAccounts.accountNo,
      bank: banks.name,
    })
    .from(orgAccounts)
    .leftJoin(banks, eq(banks.code, orgAccounts.bankCode))
    .orderBy(asc(orgAccounts.createdAt), asc(orgAccounts.id));
  return [
    ...rows.map((r) => ({
      kind: 'account' as const,
      id: r.id,
      label:
        r.kind === 'phone'
          ? t('ma.account.phone', { phone: r.phone ?? '' })
          : (r.bank ?? r.accountNo ?? ''),
    })),
    { kind: 'cash', id: null, label: t('ma.account.cash') },
    { kind: 'owner', id: null, label: t('ma.account.owner') },
  ];
}
