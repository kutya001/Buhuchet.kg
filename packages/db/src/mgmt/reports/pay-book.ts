import type { BookPayMonth, BookPayTax, IsoDate, YearMonth } from '@buhuchet/domain';
import type { Tx } from '../../client';
import { payMonths, payTaxDue } from '../payroll';

/*
 * Зарплата для «Календаря», «Долгов» и «Отчётов»: итоги месяцев и налог — из вкладки «Зарплата». Без «Видеть
 * зарплату всех» приходят суммы без имён (`rows: null`).
 */
export async function loadPayBook(
  tx: Tx,
  o: { from: YearMonth; to: YearMonth; today: IsoDate; names: boolean },
): Promise<{ months: BookPayMonth[]; tax: BookPayTax[] }> {
  const months = await payMonths(tx, o);
  return {
    months: months.map((m) => ({
      month: m.month,
      approved: m.state === 'ok',
      people: m.people,
      gross: m.gross - m.internGross,
      internGross: m.internGross,
      net: m.net,
      soc: m.soc,
      firm: m.firm,
      tax: m.tax,
      top: m.top,
      paid: m.paid,
      left: m.left,
      over: m.over,
      rows:
        m.state === 'ok' && m.rows
          ? m.rows.map(({ personId, ...r }) => ({ id: personId, ...r }))
          : null,
    })),
    tax: await payTaxDue(tx, o.today),
  };
}
