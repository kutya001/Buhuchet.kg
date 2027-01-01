import {
  addDays,
  formatDateRu,
  formatSomWithUnit,
  payTermAt,
  type HistoryValue,
  type IsoDate,
  type YearMonth,
} from '@buhuchet/domain';
import { and, desc, eq, exists, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { writeHistory } from '../../history';
import {
  auditLog,
  employees,
  firmSettings,
  payDismissals,
  payTerms,
  payWorkers,
  rolePermissions,
  roles,
} from '../../schema';
import { ensureFirmBooks } from '../money/books';
import { monthOfDate } from './book';
import { me, type PayTexts } from './common';
import { PayrollError } from './errors';
import { payMonthText } from './views';

/** «День выплаты зарплаты»: на это число следующего месяца зарплата встаёт в платёжный календарь. */
export async function savePayDay(tx: Tx, payDay: number, today: IsoDate): Promise<void> {
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31)
    throw new PayrollError('pay_day_invalid', 400, 'payDay');
  // Настройки фирмы вместе со статьями расходов заводит одно место.
  await ensureFirmBooks(tx, today);
  const [was] = await tx
    .select({ payDay: firmSettings.payDay, orgId: firmSettings.orgId })
    .from(firmSettings)
    .for('update');
  if (!was || was.payDay === payDay) return;
  await tx
    .update(firmSettings)
    .set({
      payDay,
      updatedAt: sql`now()`,
      updatedBy: me,
      version: sql`${firmSettings.version} + 1`,
    })
    .where(eq(firmSettings.orgId, was.orgId));
  await writeHistory(tx, {
    entity: 'firm_settings',
    entityId: was.orgId,
    action: 'update',
    changes: [{ field: 'payDay', from: was.payDay, to: payDay }],
  });
}

/** За сколько дней напоминают о конце стажировки (П7). */
const INTERN_NOTICE_DAYS = 7;

/** Стажёры, у которых стажировка кончается не позже чем через 7 дней. Звать под `withPayAccess`. */
export async function internshipsEnding(
  tx: Tx,
  today: IsoDate,
): Promise<{ personId: string; short: string; until: IsoDate }[]> {
  const until = addDays(today, INTERN_NOTICE_DAYS);
  const [candidates, all] = await Promise.all([
    tx
      .selectDistinct({
        personId: payTerms.personId,
        short: sql<string>`coalesce(${employees.shortName}, ${payWorkers.name})`,
      })
      .from(payTerms)
      .leftJoin(employees, eq(employees.id, payTerms.employeeId))
      .leftJoin(payWorkers, eq(payWorkers.id, payTerms.workerId))
      .where(
        and(
          isNull(payTerms.deletedAt),
          eq(payTerms.kind, 'st'),
          isNotNull(payTerms.internshipUntil),
          lte(payTerms.internshipUntil, until),
          sql`not exists (select 1 from ${payDismissals} d where d.person_id = ${payTerms.personId} and d.deleted_at is null)`,
        ),
      ),
    tx
      .select({
        personId: payTerms.personId,
        from: payTerms.fromDate,
        kind: payTerms.kind,
        until: payTerms.internshipUntil,
      })
      .from(payTerms)
      .where(isNull(payTerms.deletedAt))
      .orderBy(payTerms.fromDate),
  ]);
  return candidates.flatMap((c) => {
    // Стажёр, которого уже приняли на работу, в напоминание не попадает.
    const now = payTermAt(
      all.filter((x) => x.personId === c.personId),
      monthOfDate(today),
    );
    return now?.kind === 'st' && now.until && now.until <= until
      ? [{ personId: c.personId!, short: c.short, until: now.until }]
      : [];
  });
}

/** Учётные записи тех, кто видит зарплату всех: владелец и роли с правом payView. */
export async function payReaders(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ userId: employees.userId })
    .from(employees)
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .where(
      and(
        eq(employees.active, true),
        isNotNull(employees.userId),
        or(
          eq(roles.isOwner, true),
          exists(
            tx
              .select({ one: sql`1` })
              .from(rolePermissions)
              .where(
                and(
                  eq(rolePermissions.roleId, roles.id),
                  eq(rolePermissions.permissionId, 'payView'),
                ),
              ),
          ),
        ),
      ),
    );
  return rows.flatMap((r) => (r.userId ? [r.userId] : []));
}

/* ── История документа, ведомости, сотрудника ── */

const MONEY_FIELDS: ReadonlySet<string> = new Set([
  'gross',
  'net',
  'paid',
  'listSum',
  'personPaid',
  'payCancelled',
  'socPaid',
  'taxPaid',
  'withheld',
  'premium',
  'correction',
  'averageEarnings',
  'ytdGross',
  'ytdSocial',
  'ytdTax',
  'salary',
  'cp',
  'rep',
  'extraDeduction',
  'sickAmount',
]);
const MONTH_FIELDS: ReadonlySet<string> = new Set(['month', 'overpaidMonth', 'premiumUntil']);
/** Поля, у которых «было» — имя человека, а «стало» — сумма. */
const NAMED_FIELDS: ReadonlySet<string> = new Set(['personPaid', 'payCancelled']);
/** Поля со словами в строке истории: остальные — служебные, в тексте их нет. */
const HISTORY_FIELDS: Readonly<Record<string, string>> = {
  month: 'month',
  gross: 'gross',
  net: 'net',
  accruedOn: 'accrued',
  off: 'off',
  met: 'met',
  fixed: 'fixed',
  paid: 'paid',
  listSum: 'list_sum',
  outKind: 'out_kind',
  paidOn: 'date',
  account: 'account',
  personPaid: 'person',
  payCancelled: 'cancelled',
  socPaid: 'soc',
  taxPaid: 'tax',
  withheld: 'withheld',
  overpaidMonth: 'over_month',
  name: 'name',
  requisites: 'requisites',
  trialUntil: 'trial',
  dismissedOn: 'dismissed',
  compensationDays: 'compensation',
  vacationLeft: 'vacation',
  averageEarnings: 'average',
  ytdGross: 'ytd_gross',
  ytdSocial: 'ytd_soc',
  ytdTax: 'ytd_tax',
  premium: 'premium',
  correction: 'correction',
  payDay: 'pay_day',
  from: 'from',
  hired: 'hired',
  kind: 'kind',
  position: 'position',
  rate: 'rate',
  salary: 'salary',
  fee: 'fee',
  cp: 'cp',
  rep: 'rep',
  extraDeduction: 'deduction',
  contract: 'contract',
  premiumUntil: 'premium_until',
  absence: 'absence',
  absenceFrom: 'absence_from',
  absenceTo: 'absence_to',
  sickAmount: 'sick',
};
const DATE = /^\d{4}-\d\d-\d\d$/;

/** Поля с кодом: слово берётся из словаря. */
const CODE_FIELDS: Readonly<Record<string, string>> = {
  kind: 'mac.kind',
  absence: 'pay.abs',
  outKind: 'pay.out',
};

const shown = (field: string, v: HistoryValue, t: PayTexts): string =>
  v === null || v === ''
    ? '—'
    : CODE_FIELDS[field]
      ? t(`${CODE_FIELDS[field]}.${String(v)}`)
      : MONEY_FIELDS.has(field) && typeof v === 'number'
        ? formatSomWithUnit(v)
        : MONTH_FIELDS.has(field)
          ? payMonthText(String(v).slice(0, 7) as YearMonth).toLowerCase()
          : typeof v === 'string' && DATE.test(v)
            ? formatDateRu(v)
            : Array.isArray(v)
              ? v.join(', ') || '—'
              : typeof v === 'object'
                ? ''
                : String(v);

/** История записи словами: новые сверху. Чужую организацию и чужую зарплату закрывает база. */
export async function payHistoryOf(
  tx: Tx,
  entity: 'pay_sheet' | 'pay_list' | 'pay_terms',
  entityId: string,
  t: PayTexts,
): Promise<{ id: string; at: Date; who: string | null; text: string }[]> {
  const rows = await tx
    .select({
      id: auditLog.id,
      at: auditLog.at,
      action: auditLog.action,
      changes: auditLog.changes,
      reason: auditLog.reason,
      who: employees.shortName,
    })
    .from(auditLog)
    .leftJoin(employees, eq(employees.userId, auditLog.actorUserId))
    .where(and(eq(auditLog.entity, entity), eq(auditLog.entityId, entityId)))
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(100);
  return rows.map((r) => {
    const fix = r.changes.find((c) => c.field === 'fix')?.to;
    const head =
      fix === 'started' || fix === 'cancelled'
        ? t(`pay.hist.fix_${fix}`)
        : t(`pay.hist.${r.action === 'create' || r.action === 'delete' ? r.action : 'update'}`);
    const parts = r.changes.flatMap(({ field, from, to }) => {
      const key = HISTORY_FIELDS[field];
      if (!key) return [];
      const a = from === undefined ? null : shown(field, from, t);
      const b = to === undefined ? null : shown(field, to, t);
      const value = NAMED_FIELDS.has(field)
        ? `${a} ${b}`
        : a !== null && b !== null && a !== b
          ? `${a} → ${b}`
          : (b ?? a ?? '');
      return [t('pay.hist.part', { name: t(`pay.hist.f.${key}`), value })];
    });
    const text = [parts.length ? `${head}: ${parts.join(', ')}` : head, r.reason]
      .filter(Boolean)
      .join('. ');
    return { id: String(r.id), at: r.at, who: r.who, text };
  });
}
