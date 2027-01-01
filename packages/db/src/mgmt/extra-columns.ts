import {
  formatPhone,
  localPhoneText,
  requisiteText,
  type IsoDate,
  type Translate,
  type Tyiyn,
} from '@buhuchet/domain';
import { and, asc, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { bankNamesOf } from '../fees/fees';
import type { RowColumn } from '../row-list';
import {
  contractors,
  employees,
  employeeWallets,
  feePayments,
  firmExpensePayments,
  firmExpenses,
  firmSuppliers,
  ownershipForms,
  payTerms,
  payWorkers,
  roles,
  taxRegimes,
} from '../schema';
import { phoneCodeList } from '../staff/staff';

/*
 * «Учёт»: дополнительные столбцы таблиц (доработки 01.01.2027, О7; прототип v229 modules/mgmt-cols.js —
 * `maColsCp`, `maColsSup`, `maColsEmp`). Сначала скрыты, включаются кнопкой «Столбцы». Общие для
 * «Операций», «Поставщиков», «Долгов», календаря и отчётов. Столбцы сотрудника читает и отдаёт сервер
 * только тому, у кого есть «Видеть зарплату всех»: зовущий проверяет право до `personExtras`.
 */

export const CONTRACTOR_EXTRA_KEYS = [
  'c_inn',
  'c_ph',
  'c_resp',
  'c_form',
  'c_reg',
  'c_ctr',
  'c_cont',
  'c_from',
  'c_last',
] as const;
export const SUPPLIER_EXTRA_KEYS = ['s_inn', 's_ph', 's_rq', 's_last', 's_adv'] as const;
export const PERSON_EXTRA_KEYS = ['e_post', 'e_role', 'e_kind', 'e_ph', 'e_rq'] as const;
export type ExtraKey =
  | (typeof CONTRACTOR_EXTRA_KEYS)[number]
  | (typeof SUPPLIER_EXTRA_KEYS)[number]
  | (typeof PERSON_EXTRA_KEYS)[number];
export type ExtraCells = Partial<Record<ExtraKey, string | Tyiyn | null>>;

export const EXTRA_TYPES: Partial<Record<ExtraKey, RowColumn['type']>> = {
  c_resp: 'enum',
  c_form: 'enum',
  c_reg: 'enum',
  c_from: 'date',
  c_last: 'date',
  s_last: 'date',
  s_adv: 'money',
  e_role: 'enum',
  e_kind: 'enum',
};

/** Описания столбцов для `rowList`; подписи — ключи словаря `mac.*`. */
export function extraColumnDefs(keys: readonly ExtraKey[]): Record<string, RowColumn> {
  return Object.fromEntries(
    keys.map((k) => {
      const type = EXTRA_TYPES[k] ?? 'text';
      return [
        k,
        {
          type,
          label: `mac.${k}`,
          sqlType: type === 'date' ? 'date' : type === 'money' ? 'bigint' : 'text',
        } satisfies RowColumn,
      ];
    }),
  );
}

const unique = (ids: Iterable<string | null | undefined>) => [
  ...new Set([...ids].filter((x): x is string => !!x)),
];
const orNull = (s: string | null) => s || null;

export async function contractorExtras(
  tx: Tx,
  ids: Iterable<string | null | undefined>,
  t: Translate,
): Promise<Map<string, ExtraCells>> {
  const list = unique(ids);
  if (!list.length) return new Map();
  const [rows, last, codes] = await Promise.all([
    tx
      .select({
        id: contractors.id,
        inn: contractors.inn,
        phone: contractors.phone,
        responsible: employees.fullName,
        form: ownershipForms.name,
        regime: taxRegimes.name,
        contractNo: contractors.contractNo,
        contractDate: sql<string | null>`to_char(${contractors.contractDate}, 'DD.MM.YYYY')`,
        contact: contractors.contact,
        from: contractors.startDate,
      })
      .from(contractors)
      .leftJoin(employees, eq(employees.id, contractors.responsibleEmployeeId))
      .leftJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
      .leftJoin(taxRegimes, eq(taxRegimes.code, contractors.regimeCode))
      .where(inArray(contractors.id, list)),
    tx
      .select({ id: feePayments.contractorId, on: max(feePayments.paidOn) })
      .from(feePayments)
      .where(
        and(
          inArray(feePayments.contractorId, list),
          isNull(feePayments.deletedAt),
          eq(feePayments.back, false),
        ),
      )
      .groupBy(feePayments.contractorId),
    phoneCodeList(tx),
  ]);
  const lastOf = new Map(last.map((x) => [x.id, x.on]));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        c_inn: orNull(r.inn),
        c_ph: r.phone ? formatPhone(r.phone, codes) : null,
        c_resp: r.responsible,
        c_form: r.form,
        c_reg: r.regime,
        c_ctr:
          r.contractNo && r.contractDate
            ? t('cp.contract', { no: r.contractNo, date: r.contractDate })
            : orNull(r.contractNo),
        c_cont: orNull(r.contact),
        c_from: r.from,
        c_last: lastOf.get(r.id) ?? null,
      },
    ]),
  );
}

export async function supplierExtras(
  tx: Tx,
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, ExtraCells>> {
  const list = unique(ids);
  if (!list.length) return new Map();
  const [rows, last, advances] = await Promise.all([
    tx.select().from(firmSuppliers).where(inArray(firmSuppliers.id, list)),
    // «Последняя оплата» — деньгами: зачёт аванса оплатой не считается.
    tx
      .select({ id: firmExpenses.supplierId, on: max(firmExpensePayments.paidOn) })
      .from(firmExpensePayments)
      .innerJoin(firmExpenses, eq(firmExpenses.id, firmExpensePayments.expenseId))
      .where(
        and(
          inArray(firmExpenses.supplierId, list),
          isNull(firmExpenses.deletedAt),
          isNull(firmExpensePayments.deletedAt),
          eq(firmExpensePayments.fromAdvance, false),
        ),
      )
      .groupBy(firmExpenses.supplierId),
    // Аванс: переплаченное по счетам минус уже зачтённое (прототип `maSupAdv`).
    tx
      .select({
        id: firmExpenses.supplierId,
        sum: sql<string>`greatest(0, sum(${firmExpensePayments.amount}) - ${firmExpenses.amount}) - coalesce(sum(${firmExpensePayments.amount}) filter (where ${firmExpensePayments.fromAdvance}), 0)`,
      })
      .from(firmExpensePayments)
      .innerJoin(firmExpenses, eq(firmExpenses.id, firmExpensePayments.expenseId))
      .where(
        and(
          inArray(firmExpenses.supplierId, list),
          isNull(firmExpenses.deletedAt),
          isNull(firmExpensePayments.deletedAt),
        ),
      )
      .groupBy(firmExpenses.id),
  ]);
  const lastOf = new Map(last.map((x) => [x.id, x.on]));
  const advanceOf = new Map<string | null, number>();
  for (const x of advances) advanceOf.set(x.id, (advanceOf.get(x.id) ?? 0) + Number(x.sum));
  return new Map(
    rows.map((s) => [
      s.id,
      {
        s_inn: orNull(s.inn),
        s_ph: orNull(s.phone),
        s_rq: orNull(s.requisites),
        s_last: lastOf.get(s.id) ?? null,
        s_adv: Math.max(0, advanceOf.get(s.id) ?? 0) || null,
      },
    ]),
  );
}

/** Сотрудники и люди без входа. Звать только с правом «Видеть зарплату всех». */
export async function personExtras(
  tx: Tx,
  ids: Iterable<string | null | undefined>,
  today: IsoDate,
  t: Translate,
): Promise<Map<string, ExtraCells>> {
  const list = unique(ids);
  if (!list.length) return new Map();
  const [staff, workers, terms, wallets, codes] = await Promise.all([
    tx
      .select({ id: employees.id, phone: employees.phone, role: roles.name })
      .from(employees)
      .leftJoin(roles, eq(roles.id, employees.roleId))
      .where(inArray(employees.id, list)),
    tx
      .select({ id: payWorkers.id, requisites: payWorkers.requisites })
      .from(payWorkers)
      .where(inArray(payWorkers.id, list)),
    // Действующие условия: последние с датой не позже сегодня, иначе первые будущие.
    tx
      .selectDistinctOn([payTerms.personId], {
        id: payTerms.personId,
        kind: payTerms.kind,
        position: payTerms.position,
      })
      .from(payTerms)
      .where(and(inArray(payTerms.personId, list), isNull(payTerms.deletedAt)))
      .orderBy(
        payTerms.personId,
        desc(sql`${payTerms.fromDate} <= ${today}`),
        sql`case when ${payTerms.fromDate} <= ${today} then ${payTerms.fromDate} end desc nulls last`,
        asc(payTerms.fromDate),
      ),
    tx
      .select()
      .from(employeeWallets)
      .where(inArray(employeeWallets.employeeId, list))
      .orderBy(desc(employeeWallets.isMain), asc(employeeWallets.createdAt)),
    phoneCodeList(tx),
  ]);
  const walletOf = new Map<string, (typeof wallets)[number]>();
  for (const w of wallets) if (!walletOf.has(w.employeeId)) walletOf.set(w.employeeId, w);
  const main = [...walletOf.values()];
  const banks = await bankNamesOf(
    tx,
    main.flatMap((w) => (w.kind === 'phone' ? w.phoneBanks : w.bankCode ? [w.bankCode] : [])),
  );
  const walletText = (id: string) => {
    const w = walletOf.get(id);
    return w
      ? requisiteText(
          {
            kind: w.kind,
            bankNames: (w.kind === 'phone' ? w.phoneBanks : w.bankCode ? [w.bankCode] : []).map(
              (c) => banks.get(c) ?? c,
            ),
            accountNo: w.accountNo,
            bik: null,
            phoneText: w.phone ? localPhoneText(w.phone, codes) : '',
            holderName: w.holderName,
          },
          'employee',
          t,
        )
      : null;
  };
  const termOf = new Map(terms.map((x) => [x.id, x]));
  const work = (id: string): ExtraCells => {
    const term = termOf.get(id);
    return {
      e_post: orNull(term?.position ?? ''),
      e_kind: term ? t(`mac.kind.${term.kind}`) : null,
    };
  };
  return new Map([
    ...staff.map((e): [string, ExtraCells] => [
      e.id,
      {
        ...work(e.id),
        e_role: e.role,
        e_ph: e.phone ? formatPhone(e.phone, codes) : null,
        e_rq: walletText(e.id),
      },
    ]),
    ...workers.map((w): [string, ExtraCells] => [
      w.id,
      { ...work(w.id), e_role: t('mac.no_login'), e_ph: null, e_rq: orNull(w.requisites) },
    ]),
  ]);
}
