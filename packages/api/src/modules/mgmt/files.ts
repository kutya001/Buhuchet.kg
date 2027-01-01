import { firmExpenses, payTerms } from '@buhuchet/db/schema';
import { hasPermission } from '@buhuchet/domain';
import { and, eq, isNull } from 'drizzle-orm';
import type { FileListSource } from '../files/sources';

/**
 * Файлы «Управленческого учёта» (доработки 01.01.2027): счёт и чек расхода фирмы — с правом «Видеть деньги и
 * отчёты фирмы», договор работника — «Видеть зарплату всех» (и политика базы `pay_terms`). В «Файловом менеджере»
 * их нет: его видят и те, кому деньги фирмы закрыты.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-254
export const firmExpenseFiles: FileListSource = {
  async resolve(tx, subject, id) {
    if (id === null || !hasPermission(subject, 'maView')) return null;
    const [row] = await tx
      .select({ id: firmExpenses.id })
      .from(firmExpenses)
      .where(and(eq(firmExpenses.id, id), isNull(firmExpenses.deletedAt)));
    if (!row) return null;
    return {
      contractor: null,
      editable: hasPermission(subject, 'maEdit'),
      history: () => ({ entity: 'firm_expense', entityId: id, contractorId: null }),
    };
  },
  list: () => null,
};

export const payTermFiles: FileListSource = {
  async resolve(tx, subject, id) {
    if (id === null || !hasPermission(subject, 'payView')) return null;
    const [row] = await tx
      .select({ id: payTerms.id })
      .from(payTerms)
      .where(and(eq(payTerms.id, id), isNull(payTerms.deletedAt)));
    if (!row) return null;
    return {
      contractor: null,
      editable: hasPermission(subject, 'payRun'),
      history: () => ({ entity: 'pay_terms', entityId: id, contractorId: null }),
    };
  },
  list: () => null,
};
