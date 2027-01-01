import type { IsoDate, Translate, YearMonth, ClosingSheetState } from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../client';

/*
 * Что закрытие берёт у соседних частей «Учёта»: деньги фирмы (поток 1), прибыль и плановые платежи (поток 4),
 * зарплата (поток 2). Единственное место, где закрытие их зовёт.
 */
export interface MonthBooks {
  profit: {
    inc: number;
    exp: number;
    net: number;
    income: { contractorId: string | null; name: string; sum: number }[];
    expenses: { id: string; name: string; sum: number }[];
  };
  money: {
    in: number;
    out: number;
    b0: number;
    b1: number;
    noAccount: { count: number; sum: number };
  };
}

export async function monthBooks(
  _tx: Tx,
  _month: YearMonth,
  _o: { today: IsoDate; t: Translate },
): Promise<MonthBooks> {
  return {
    profit: { inc: 0, exp: 0, net: 0, income: [], expenses: [] },
    money: { in: 0, out: 0, b0: 0, b1: 0, noAccount: { count: 0, sum: 0 } },
  };
}

/** Только для условий: сверка банковских счетов, документ начисления, неотмеченные плановые платежи. */
export interface MonthChecks {
  reconciled: { key: string; name: string; date: IsoDate | null }[];
  pay: { people: number; sheet: ClosingSheetState };
  plannedDue: number;
}
export async function monthChecks(
  _tx: Tx,
  _month: YearMonth,
  _o: { today: IsoDate; t: Translate },
): Promise<MonthChecks> {
  return { reconciled: [], pay: { people: 0, sheet: 'none' }, plannedDue: 0 };
}

/** «Вести учёт с»: месяц; настройку ещё не прошли — null. */
export async function accountingSince(tx: Tx): Promise<YearMonth | null> {
  const [r] = await tx.execute<{ since: string | null }>(
    sql`select to_char(since, 'YYYY-MM') as since from firm_settings where org_id = app.current_org_id()`,
  );
  return r?.since ?? null;
}
