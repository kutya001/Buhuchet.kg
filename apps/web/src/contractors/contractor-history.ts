import { viaText } from '../status/via';
import {
  allocationText,
  bishkekDate,
  bishkekTime,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  isYearMonth,
  monthLabel,
  monthLabelGen,
  type FirstMonthMode,
  type UiTextKey,
} from '@buhuchet/domain';
import type { ContractorHistory } from '@buhuchet/shared';
import type { TimelineItem } from '@buhuchet/ui';
import { pageHistoryActor, pageHistoryText } from '../contractor-page/page-history';
import { fileHistoryText } from '../files/file-history';
import { sentHistoryActor, sentHistoryText } from '../files/sent-history';
import {
  feePaymentDeletedText,
  feePaymentEditedText,
  movedText,
  operationCreatedText,
  operationDeletedText,
  operationEditedText,
  refundText,
  serviceHistoryText,
} from '../finance/finance-history';
import type { Translate } from '../l10n/translate';
import { withHandover } from '../staff/handover-mark';
import { projectHistoryText, projectPaymentHistoryText } from '../projects/project-history';
import { sinceText, type PeriodKind } from '../reports/mass-assign-model';
import { reportHistoryText } from '../reports/report-history';

type Entry = ContractorHistory['items'][number];
type Change = Entry['changes'][number];
type Names = ContractorHistory['names'];

/** Подписи полей контрагента в «Изменено: …» — строчными, как в прототипе (editCpDlg, `L`). */
const CONTRACTOR_FIELD: Readonly<Record<string, UiTextKey>> = {
  name: 'cp.hist.field.name',
  inn: 'cp.hist.field.inn',
  phone: 'cp.hist.field.phone',
  formCode: 'cp.hist.field.form',
  taxOfficeCode: 'cp.hist.field.office',
  regimeCode: 'cp.hist.field.regime',
  regime2Code: 'cp.hist.field.regime2',
  benefits: 'cp.hist.field.benefits',
  bases: 'cp.hist.field.bases',
  bizSize: 'cp.hist.field.size',
  gked: 'cp.hist.field.gked',
  gkedExtra: 'cp.hist.field.gked_extra',
  head: 'cp.hist.field.head',
  contact: 'cp.hist.field.contact',
  note: 'cp.hist.field.note',
  contractNo: 'cp.hist.field.contract',
  contractDate: 'cp.hist.field.contract',
  feeDay: 'cp.hist.field.fee_day',
  firstMonthMode: 'cp.hist.field.first_month',
  registration: 'cp.hist.field.registration',
  paysTo: 'cp.hist.field.pays_to',
  startDate: 'cp.hist.field.start',
  socfundFlags: 'cp.hist.field.socfund',
  socfundTariff: 'cp.hist.field.socfund',
};

/** Подписи полей назначения в «Изменено назначение …: …» (прототип asgDlg). */
const ASSIGNMENT_FIELD: Readonly<Record<string, UiTextKey>> = {
  fromMonth: 'cp.hist.asg.field.from',
  untilMonth: 'cp.hist.asg.field.until',
  responsibleEmployeeId: 'cp.hist.asg.field.responsible',
  rate: 'cp.hist.asg.field.rate',
  enRates: 'cp.hist.asg.field.rate',
  rateAdditions: 'cp.hist.asg.field.rate',
  dueDay: 'cp.hist.asg.field.due',
  ownPeriod: 'cp.hist.asg.field.own',
  ownDay: 'cp.hist.asg.field.own',
  ownMonth: 'cp.hist.asg.field.own',
  fixedAmount: 'cp.hist.asg.field.fixed',
  note: 'cp.hist.asg.field.note',
};

/** «Сотрудник А.» по номеру из `names`; пусто — «—». */
const nameOf = (names: Names, v: unknown) => (typeof v === 'string' && v ? (names[v] ?? '—') : '—');

/** «11.2026» по «2026-11-01» или «2026-11». */
const monthOf = (v: unknown) =>
  typeof v === 'string' && /^\d{4}-\d{2}/.test(v) ? `${v.slice(5, 7)}.${v.slice(0, 4)}` : '';

/** Подписи изменённых полей без повторов: «название, телефон». */
function labelsOf(t: Translate, changes: readonly Change[], map: Record<string, UiTextKey>) {
  const out: string[] = [];
  for (const c of changes) {
    const key = map[c.field];
    if (!key) continue;
    const label = t(key);
    if (!out.includes(label)) out.push(label);
  }
  return out.join(', ');
}

/** Ставка обслуживания словами: «12 000,00 сом в месяц с 01.11.2026». */
function tariffText(t: Translate, v: unknown): string {
  if (typeof v !== 'object' || v === null) return '';
  const x = v as { amount?: unknown; period?: unknown; validFrom?: unknown };
  if (typeof x.amount !== 'number') return '';
  return t('cp.hist.tariff', {
    amount: formatSom(x.amount),
    per: t(x.period === 'Y' ? 'cp.hist.per_year' : 'cp.hist.per_month'),
    from: typeof x.validFrom === 'string' ? formatDateRu(x.validFrom) : '',
  });
}

/**
 * Новая ставка журнала тарифов (прототип tariffDlg): «Новая ставка 14 000,00 сом в месяц с ноября 2026»; с
 * прошлого или текущего месяца — «(задним числом)» (доработки 10.12.2026, блок 2, пункт 8).
 */
function tariffAddedText(t: Translate, v: unknown): string {
  if (typeof v !== 'object' || v === null) return '';
  const x = v as { amount?: unknown; period?: unknown; validFrom?: unknown; back?: unknown };
  if (typeof x.amount !== 'number' || typeof x.validFrom !== 'string') return '';
  const text = t('fee.hist.tariff', {
    amount: formatSomWithUnit(x.amount),
    per: t(x.period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month'),
    month: monthLabelGen(x.validFrom.slice(0, 7)),
  });
  return x.back === true ? t('fee.hist.back', { text }) : text;
}

/**
 * Ставку месяца изменили окном «Новая ставка» (прототип v202 `feeRateDlg`): «Изменена ставка с ноября 2026:
 * 5 000 сом в месяц → 6 000 сом в месяц (задним числом)»; '' — запись не этого вида.
 */
function rateEditedText(t: Translate, from: unknown, to: unknown): string {
  const a = tariffValue(from);
  const b = tariffValue(to);
  if (!a || !b || (to as { rate?: unknown }).rate !== true) return '';
  const value = (x: { amount: number; period: 'M' | 'Y' }) =>
    `${formatSomWithUnit(x.amount)} ${t(x.period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month')}`;
  const text = t('fee.hist.rate_edited', {
    month: monthLabelGen(b.month),
    from: value(a),
    to: value(b),
  });
  return (to as { back?: unknown }).back === true ? t('fee.hist.back', { text }) : text;
}

/** Значение ставки в истории: сумма, периодичность, месяц и — у первой ставки — правило первого месяца. */
function tariffValue(v: unknown) {
  if (typeof v !== 'object' || v === null) return null;
  const x = v as { amount?: unknown; period?: unknown; validFrom?: unknown; firstMonth?: unknown };
  if (typeof x.amount !== 'number' || typeof x.validFrom !== 'string') return null;
  return {
    amount: x.amount,
    period: x.period === 'Y' ? ('Y' as const) : ('M' as const),
    month: x.validFrom.slice(0, 7),
    firstMonth:
      x.firstMonth === 'full' || x.firstMonth === 'prorate' || x.firstMonth === 'next'
        ? (x.firstMonth as FirstMonthMode)
        : null,
  };
}

/**
 * Правка и удаление ставки (прототип v86 `tariffEditDlg`): «Изменена ставка обслуживания: сумма
 * 14 000,00 сом → 15 000,00 сом; периодичность: в год; действует с ноября 2026 → с декабря 2026; первый
 * неполный месяц: Полный месяц → Пропорционально дням. Причина: …», «Удалена ставка … (ещё не
 * действовала). Причина: …»; null — запись не о ставке.
 */
function tariffChangeText(t: Translate, e: Pick<Entry, 'changes' | 'reason'>): string | null {
  const per = (p: 'M' | 'Y') => t(p === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month');
  const reason = e.reason ?? '';
  const mark = feeMarkText(t, e);
  if (mark) return mark;
  const rate = rateChangeText(t, e);
  if (rate) return rate;
  const deleted = tariffValue(e.changes.find((c) => c.field === 'tariffDeleted')?.from);
  if (deleted) {
    return t('fee.hist.tariff_deleted', {
      amount: formatSomWithUnit(deleted.amount),
      per: per(deleted.period),
      month: monthLabelGen(deleted.month),
      reason,
    });
  }
  const parts = tariffEditParts(t, e);
  if (!parts) return null;
  return t('fee.hist.tariff_edited', { changes: parts.join('; '), reason });
}

/** Что изменено в ставке: «сумма … → …», «периодичность: …», «действует с … → с …», первый месяц. */
function tariffEditParts(t: Translate, e: Pick<Entry, 'changes'>): string[] | null {
  const per = (p: 'M' | 'Y') => t(p === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month');
  const edited = e.changes.find((c) => c.field === 'tariffEdited');
  const from = tariffValue(edited?.from);
  const to = tariffValue(edited?.to);
  if (!from || !to) return null;
  return [
    from.amount !== to.amount
      ? t('fee.hist.tedit.amount', {
          from: formatSomWithUnit(from.amount),
          to: formatSomWithUnit(to.amount),
        })
      : '',
    from.period !== to.period ? t('fee.hist.tedit.period', { per: per(to.period) }) : '',
    from.month !== to.month
      ? t('fee.hist.tedit.from', {
          from: monthLabelGen(from.month),
          to: monthLabelGen(to.month),
        })
      : '',
    from.firstMonth && to.firstMonth && from.firstMonth !== to.firstMonth
      ? t('fee.hist.tedit.first', {
          from: t(`cp.form.first.${from.firstMonth}`),
          to: t(`cp.form.first.${to.firstMonth}`),
        })
      : '',
  ].filter(Boolean);
}

/**
 * Ставка из окна с «Что изменится» (доработки 10.12.2026, блок 2, пункт 8; прототип v202 `feeRateDlg`,
 * `tariffEditDlg`): «Новая ставка 5 000 сом в месяц с ноября 2026 (задним числом). Причина: …. Долг за
 * обслуживание: 0 → 10 000 сом», с галочкой «Начислить и за месяцы до заведения» — её строкой; null — запись
 * без долга «было → стало» (сделана до 10.12.2026).
 */
function rateChangeText(t: Translate, e: Pick<Entry, 'changes' | 'reason'>): string | null {
  // Долг при сдвиге даты начала — строкой самой даты (`contractorLines`).
  if (e.changes.some((c) => c.field === 'startDate')) return null;
  const debt = e.changes.find((c) => c.field === 'feeDebt');
  if (!debt || typeof debt.from !== 'number' || typeof debt.to !== 'number') return null;
  const added = e.changes.find((c) => c.field === 'tariffAdded');
  const edited = e.changes.find((c) => c.field === 'tariffEdited');
  // Ставку убрала «Отменить изменение» ИИ: она могла уже действовать, поэтому с долгом (версия 222, П3).
  const undone = tariffValue(e.changes.find((c) => c.field === 'tariffDeleted')?.from);
  // Долг без ставки (первый неполный месяц из «Изменить параметры») — строкой своего поля.
  if (!added && !edited && !undone) return null;
  const rate = edited ? rateEditedText(t, edited.from, edited.to) : '';
  const pre = e.changes.find((c) => c.field === 'feeFromStart');
  const preText =
    pre?.to === false
      ? t('fee.hist.from_start_off')
      : typeof pre?.to === 'string'
        ? t('fee.hist.from_start_on', { month: monthLabelGen(pre.to.slice(0, 7)) })
        : '';
  let text: string;
  if (undone)
    text = t('fee.hist.tariff_undone', {
      amount: formatSomWithUnit(undone.amount),
      per: t(undone.period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month'),
      month: monthLabelGen(undone.month),
    });
  else if (added) text = [tariffAddedText(t, added.to), preText].filter(Boolean).join('; ');
  else if (rate) text = [rate, preText].filter(Boolean).join('; ');
  else {
    const parts = [...(tariffEditParts(t, e) ?? []), preText].filter(Boolean);
    text = t('fee.hist.tariff_edited_short', { changes: parts.join('; ') });
  }
  if (e.reason) text = t('fee.hist.reason', { text, reason: e.reason });
  return t('fee.hist.debt', {
    text,
    from: formatSomWithUnit(debt.from),
    to: formatSomWithUnit(debt.to),
  });
}

const monthList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).filter((m): m is string => typeof m === 'string' && isYearMonth(m));

/**
 * Месяц без обслуживания и своя сумма (доработки 10.12.2026, блок 3; прототип v202 `feeOffDlg`, `feeOffListDlg`,
 * `feeOwnDlg`): «Ноябрь 2026 — без обслуживания. Причина: …. Долг за обслуживание: 5 000 → 0; отчётов
 * «Не требуется»: 2; задач отменено: 1», «Своя сумма за ноябрь 2026: 2 000 сом (по ставке 5 000 сом). Причина:
 * …»; null — запись не об отметке месяца.
 */
function feeMarkText(t: Translate, e: Pick<Entry, 'changes' | 'reason'>): string | null {
  const off = e.changes.find((c) => c.field === 'feeOff');
  const own = e.changes.find((c) => c.field === 'feeOwn');
  if (!off && !own) return null;
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  let text: string;
  const tail: string[] = [];
  if (off) {
    const to = (off.to ?? {}) as Record<string, unknown>;
    const on = monthList(to.on);
    const back = monthList(to.off);
    const names = (ms: string[]) => ms.map((m) => monthLabel(m)).join(', ');
    text =
      on.length === 1 && !back.length
        ? t('fee.hist.off_one', { month: monthLabel(on[0]!) })
        : back.length === 1 && !on.length
          ? t('fee.hist.back_one', { month: monthLabel(back[0]!) })
          : [
              on.length ? t('fee.hist.off_list', { months: names(on) }) : '',
              back.length ? t('fee.hist.back_list', { months: names(back) }) : '',
            ]
              .filter(Boolean)
              .join('; ');
    if (num(to.deleted)) tail.push(t('fee.hist.off_del', { n: num(to.deleted) }));
    if (num(to.notRequired)) tail.push(t('fee.hist.off_na', { n: num(to.notRequired) }));
    if (to.withReports === true) tail.push(t('fee.hist.off_rep'));
    if (num(to.cancelled)) tail.push(t('fee.hist.off_tasks', { n: num(to.cancelled) }));
    if (num(to.restored)) tail.push(t('fee.hist.off_back', { n: num(to.restored) }));
  } else {
    const to = (own!.to ?? {}) as Record<string, unknown>;
    const month = typeof to.month === 'string' && isYearMonth(to.month) ? to.month : null;
    if (!month) return null;
    const rate = formatSomWithUnit(num(to.rate));
    text =
      typeof to.amount === 'number'
        ? t('fee.hist.own_set', {
            month: monthLabel(month),
            amount: formatSomWithUnit(to.amount),
            rate,
          })
        : t('fee.hist.own_rate', { month: monthLabel(month), rate });
  }
  if (e.reason) text = t('fee.hist.reason', { text, reason: e.reason });
  const debt = e.changes.find((c) => c.field === 'feeDebt');
  if (debt && typeof debt.from === 'number' && typeof debt.to === 'number')
    text = t('fee.hist.debt', {
      text,
      from: formatSomWithUnit(debt.from),
      to: formatSomWithUnit(debt.to),
    });
  return tail.length ? `${text}; ${tail.join('; ')}` : text;
}

/** Распределение по месяцам из истории: `[{ month, amount }]`, лишнее отброшено. */
const monthAmounts = (v: unknown) =>
  (Array.isArray(v) ? v : []).filter(
    (a): a is { month: string; amount: number } =>
      typeof a === 'object' &&
      a !== null &&
      typeof a.month === 'string' &&
      /^\d{4}-\d{2}$/.test(a.month) &&
      typeof a.amount === 'number',
  );

/** Строки изменения контрагента (прототип: «Ответственный: А → Б», «Изменено: …», статус и периоды). */
function contractorLines(t: Translate, e: Entry, names: Names): string[] {
  // Созданный загрузкой (из Excel, из свидетельства и выписки) — одной строкой-причиной, как в
  // прототипе: «Создан загрузкой из Excel».
  if (e.action === 'create' && e.reason) return [];
  if (e.action === 'create') {
    const oneoff = e.changes.some((c) => c.field === 'kind' && c.to === 'oneoff');
    return [t(oneoff ? 'cp.hist.created_oneoff' : 'cp.hist.created')];
  }
  if (e.action === 'from_appeal') return [t('cp.hist.from_appeal')];
  if (e.action === 'delete') return [t('cp.hist.deleted')];
  const lines: string[] = [];
  const rest: Change[] = [];
  // Исправление даты начала (прототип cpSetStart): одной строкой с причиной; у разового — «первого обращения».
  const startReason = e.changes.find((c) => c.field === 'startReason')?.to;
  const oneoff = e.changes.find((c) => c.field === 'startKind')?.to === 'oneoff';
  const first = e.changes.some((c) => c.field === 'firstMonthMode');
  for (const c of e.changes) {
    switch (c.field) {
      case 'startDate':
        if (typeof startReason !== 'string') {
          rest.push(c);
          break;
        }
        {
          const text = t(oneoff ? 'cp.hist.start_oneoff' : 'cp.hist.start', {
            from: typeof c.from === 'string' ? formatDateRu(c.from) : '—',
            to: typeof c.to === 'string' ? formatDateRu(c.to) : '—',
            reason: startReason,
          });
          // Сдвиг даты изменил начисления (доработки 10.12.2026, блок 2, пункт 7) — долг «было → стало».
          const debt = e.changes.find((x) => x.field === 'feeDebt');
          lines.push(
            debt && typeof debt.from === 'number' && typeof debt.to === 'number'
              ? t('fee.hist.debt', {
                  text,
                  from: formatSomWithUnit(debt.from),
                  to: formatSomWithUnit(debt.to),
                })
              : text,
          );
        }
        break;
      case 'startReason':
      case 'startKind':
        break;
      case 'feeDebt':
        // Долг — частью строки ставки, отметки месяца, даты начала или первого месяца; одна запись без них —
        // не строка.
        if (typeof startReason !== 'string' && !first) rest.push(c);
        break;
      // «Изменить параметры» у выбранных (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `cpFeeDefs`
      // `run`): «Первый неполный месяц: Полный месяц → Пропорционально дням», «День оплаты обслуживания: 1 → 15».
      case 'firstMonthMode': {
        const mode = (v: unknown) =>
          v === 'full' || v === 'prorate' || v === 'next' ? t(`cp.form.first.${v}`) : '—';
        const text = t('cp.hist.first_month', { from: mode(c.from), to: mode(c.to) });
        const debt = e.changes.find((x) => x.field === 'feeDebt');
        lines.push(
          debt && typeof debt.from === 'number' && typeof debt.to === 'number'
            ? t('fee.hist.debt', {
                text,
                from: formatSomWithUnit(debt.from),
                to: formatSomWithUnit(debt.to),
              })
            : text,
        );
        break;
      }
      case 'feeDay':
        lines.push(
          t('cp.hist.fee_day', {
            from: typeof c.from === 'number' ? c.from : '—',
            to: typeof c.to === 'number' ? c.to : '—',
          }),
        );
        break;
      case 'responsibleEmployeeId':
        lines.push(
          t('cp.hist.responsible', { from: nameOf(names, c.from), to: nameOf(names, c.to) }),
        );
        break;
      case 'serviceStatus':
        lines.push(
          t('cp.hist.service_status', {
            from: t(`status.service.${String(c.from)}` as UiTextKey),
            to: t(`status.service.${String(c.to)}` as UiTextKey),
          }),
        );
        break;
      case 'servicePeriods':
        lines.push(
          t('cp.hist.periods', {
            from: typeof c.from === 'string' ? c.from : '—',
            to: typeof c.to === 'string' ? c.to : '—',
          }),
        );
        break;
      case 'pause': {
        const p = (c.to ?? {}) as { from?: unknown; resume?: unknown };
        lines.push(
          p.resume
            ? t('cp.hist.pause_resume', { from: monthOf(p.from), resume: monthOf(p.resume) })
            : t('cp.hist.pause', { from: monthOf(p.from) }),
        );
        break;
      }
      case 'oneoffFrom':
        lines.push(t('cp.hist.oneoff_from', { month: monthOf(c.to) }));
        break;
      case 'pauseCancelled':
        lines.push(t('cp.hist.pause_cancelled'));
        break;
      case 'serviceFill':
        lines.push(
          t('cp.hist.fill', {
            months: Array.isArray(c.to) ? c.to.map(monthOf).join(', ') : '',
          }),
        );
        break;
      case 'tariff':
        lines.push(tariffText(t, c.to));
        break;
      case 'tariffAdded':
        lines.push(tariffAddedText(t, c.to));
        break;
      case 'oneSum':
        lines.push(t(c.to ? 'fee.hist.one_sum_on' : 'fee.hist.one_sum_off'));
        break;
      case 'feeReminder':
        lines.push(t('fee.hist.reminder'));
        break;
      case 'payText': {
        // «Скопировать для клиента» (задача К4; прототип v94 `rmPayMount`): месяц и сумма на тот момент.
        const p = (c.to ?? {}) as { month?: unknown; total?: unknown };
        lines.push(
          t('report.months.pay.hist', {
            month: isYearMonth(String(p.month)) ? monthLabel(String(p.month)) : '',
            total: typeof p.total === 'number' ? formatSomWithUnit(p.total) : '',
          }),
        );
        break;
      }
      case 'kind':
        lines.push(
          t('cp.hist.kind', {
            from: t(c.from === 'oneoff' ? 'cp.kind.oneoff' : 'cp.kind.regular'),
            to: t(c.to === 'oneoff' ? 'cp.kind.oneoff' : 'cp.kind.regular'),
          }),
        );
        break;
      case 'needReceiptFile':
        lines.push(t(c.to ? 'cp.hist.need_file_on' : 'cp.hist.need_file_off'));
        break;
      case 'needPayFile':
        lines.push(t(c.to ? 'cp.hist.need_pay_file_on' : 'cp.hist.need_pay_file_off'));
        break;
      case 'paysTo':
        lines.push(
          t('cp.hist.pays_to', {
            to: t(c.to === 'org' ? 'money.cp.pays_to.org' : 'money.cp.pays_to.emp'),
          }),
        );
        break;
      // Место учёта (доработки 11.12.2026, места учёта, П2; прототип v208 `plDlg`): строка собрана сервером
      // словами словаря в момент записи; «Не требуется» — отчётам вне срока места или снятого вида.
      case 'infoNote':
      case 'place': {
        const p = (c.to ?? {}) as { text?: unknown; notRequired?: unknown };
        if (typeof p.text !== 'string' || !p.text) break;
        lines.push(
          typeof p.notRequired === 'number' && p.notRequired > 0
            ? `${p.text}; ${t('cp.pl.hist.off', { n: p.notRequired })}`
            : p.text,
        );
        break;
      }
      case 'gkedConfirmation': {
        const ask = (c.to as { ask?: unknown } | null)?.ask;
        lines.push(
          c.to
            ? typeof ask === 'string' && ask
              ? t('cp.hist.gked_confirmed_ask', { ask })
              : t('cp.hist.gked_confirmed')
            : t('cp.hist.gked_unconfirmed'),
        );
        break;
      }
      default:
        rest.push(c);
    }
  }
  const changed = labelsOf(t, rest, CONTRACTOR_FIELD);
  if (changed) lines.push(t('cp.hist.changed', { fields: changed }));
  return lines;
}

/** Отчёты за прошлые периоды из записи истории назначения: сколько, вид периода, отмечены ли сданными. */
function pastOf(e: Entry): { n: number; period: PeriodKind; marked: boolean } | null {
  const past = e.changes.find((c) => c.field === 'past')?.to;
  if (typeof past !== 'object' || past === null || Array.isArray(past)) return null;
  const { n, period, marked } = past as Record<string, unknown>;
  if (typeof n !== 'number') return null;
  if (period !== 'M' && period !== 'Q' && period !== 'H' && period !== 'Y') return null;
  return { n, period, marked: marked === true && n > 0 };
}

/**
 * «Назначен отчёт: НДС с ноября 2026; отчётов за прошлые периоды: 2 (отмечены сданными)» — назначение из
 * окна «Кто что сдаёт» (доработки 03.12.2026; прототип v184 mxAsgDlg) и массовое с прошлого периода
 * (прототип v189): месяц — «с ноября 2026», другой период — «с периода «III квартал 2026»»; null —
 * обычное назначение.
 */
function assignmentPastLine(t: Translate, e: Entry, name: string): string | null {
  const past = pastOf(e);
  const from = e.changes.find((c) => c.field === 'fromMonth')?.to;
  if (!past || typeof from !== 'string') return null;
  return t(past.marked ? 'cp.hist.asg.create_past_marked' : 'cp.hist.asg.create_past', {
    name,
    since: sinceText(t, past.period, from),
    n: past.n,
  });
}

/**
 * «Изменено назначение: НДС — с апреля 2026 (было: с июля 2026); отчётов за прошлые периоды: 3» — период
 * сдвинут назад массовым назначением (доработки 03.12.2026, часть Б, П1; прототип v189); null — другая
 * правка.
 */
function assignmentMoveLine(t: Translate, e: Entry, name: string): string | null {
  const past = pastOf(e);
  const from = e.changes.find((c) => c.field === 'fromMonth');
  if (!past || typeof from?.to !== 'string' || typeof from.from !== 'string') return null;
  return t(past.marked ? 'cp.hist.asg.update_past_marked' : 'cp.hist.asg.update_past', {
    name,
    since: sinceText(t, past.period, from.to),
    was: sinceText(t, past.period, from.from),
    n: past.n,
  });
}

/** Строка изменения назначения: «Назначен отчёт: НДС», «Снят отчёт: НДС», «Изменено назначение …». */
function assignmentLine(t: Translate, e: Entry, name: string, names: Names): string {
  if (e.action === 'create')
    return assignmentPastLine(t, e, name) ?? t('cp.hist.asg.create', { name });
  if (e.action === 'delete') return t('cp.hist.asg.delete', { name });
  if (e.changes.some((c) => c.field === 'endedOn' && c.to)) return t('cp.hist.asg.end', { name });
  const moved = assignmentMoveLine(t, e, name);
  if (moved) return moved;
  // Передача дел (версия 223, П3): «Ответственный за отчёт НДС: … → …».
  const resp = e.changes.find((c) => c.field === 'responsibleEmployeeId');
  if (resp && e.changes.some((c) => c.field === 'handover'))
    return t('cp.hist.asg.responsible', {
      name,
      from: nameOf(names, resp.from),
      to: nameOf(names, resp.to),
    });
  const fields = labelsOf(t, e.changes, ASSIGNMENT_FIELD);
  return fields ? t('cp.hist.asg.update', { name, fields }) : t('cp.hist.asg.update_any', { name });
}

/** То же с пометкой «· массовое назначение» у записи окна «Назначить отчёт нескольким контрагентам». */
function assignmentLines(t: Translate, e: Entry, names: Names): string[] {
  const line = assignmentLine(t, e, e.subject ?? '', names);
  const bulk = e.changes.some((c) => c.field === 'bulk' && c.to === true);
  return [bulk ? t('cp.hist.asg.bulk', { text: line }) : line];
}

/**
 * Поступление от контрагента (задача 2.19; прототип inDlg, `log('cp', …)`, allocText): «Поступление
 * 6 000 сом: НДС 09.2026 — 3 000, ЕН III кв. 2026 — 2 000, аванс — 1 000». Часть за обслуживание
 * (задача 2.21) — в общей сумме и строками «обслуживание октябрь 2026 — 14 000»; кто не видит плату,
 * её в истории не получает.
 */
function moneyLines(t: Translate, e: Entry): string[] {
  if (e.action.startsWith('file_'))
    return [t('cp.hist.receipt_file', { text: reportHistoryText(t, { ...e, reason: null }, 0) })];
  if (e.action !== 'create') return [];
  const total = e.changes.find((c) => c.field === 'total')?.to;
  if (typeof total !== 'number') return [];
  const allocs = e.changes.find((c) => c.field === 'allocations')?.to;
  const parts = (Array.isArray(allocs) ? allocs : []).filter(
    (a): a is { report: string; amount: number } =>
      typeof a === 'object' &&
      a !== null &&
      typeof a.report === 'string' &&
      typeof a.amount === 'number',
  );
  const rest = total - parts.reduce((sum, a) => sum + a.amount, 0);
  const feeTotal = e.changes.find((c) => c.field === 'feeTotal')?.to;
  const fee = monthAmounts(e.changes.find((c) => c.field === 'feeAllocations')?.to);
  const list = [
    ...parts.map((a) => `${a.report} — ${formatSom(a.amount, 'auto')}`),
    ...fee.map((a) =>
      t('fee.hist.receipt_item', {
        month: monthLabel(a.month),
        amount: formatSom(a.amount, 'auto'),
      }),
    ),
  ];
  if (list.length && rest > 0)
    list.push(t('cp.hist.receipt_advance', { amount: formatSom(rest, 'auto') }));
  const amount = formatSomWithUnit(total + (typeof feeTotal === 'number' ? feeTotal : 0));
  return [
    list.length
      ? t('cp.hist.receipt_for', { amount, list: list.join(', ') })
      : t('cp.hist.receipt', { amount }),
  ];
}

type FeeEntry = Pick<Entry, 'at' | 'actor' | 'action' | 'changes' | 'reason'>;

/**
 * Строка истории оплаты за обслуживание — во вкладке «История» контрагента и в окне оплаты (задачи 2.21
 * и 2.22): ввод, изменение «было → стало» и удаление — с причиной в тексте, как в прототипе (opLog).
 */
export function feePaymentHistoryText(t: Translate, e: FeeEntry): string {
  const own =
    movedText(t, e) ??
    (e.action === 'update'
      ? feePaymentEditedText(t, e.changes, e.reason)
      : e.action === 'delete'
        ? feePaymentDeletedText(t, e.changes, e.reason)
        : null);
  if (own) return own;
  if (e.action === 'create' && e.changes.some((c) => c.field === 'back' && c.to === true))
    return refundText(
      t,
      'fin.back.hist_fee',
      Number(e.changes.find((c) => c.field === 'amount')?.to ?? 0),
      e.reason,
    );
  const text = feePaymentLines(t, e).filter(Boolean).join('; ');
  if (!e.reason) return text || t('cp.hist.update');
  return text ? `${text} (${e.reason})` : e.reason;
}

/**
 * Оплата за обслуживание (задача 2.21; прототип feePayDlg, `log('fp', …)`): «Оплата за обслуживание
 * 16 000,00 сом: октябрь 2026 — 14 000, аванс — 2 000»; файлы оплаты — «Оплата за обслуживание · …».
 */
function feePaymentLines(t: Translate, e: FeeEntry): string[] {
  if (e.action.startsWith('file_'))
    return [t('fee.hist.payment_file', { text: reportHistoryText(t, { ...e, reason: null }, 0) })];
  if (e.action !== 'create') return [];
  const amount = e.changes.find((c) => c.field === 'amount')?.to;
  if (typeof amount !== 'number') return [];
  if (e.changes.some((c) => c.field === 'back' && c.to === true))
    return [t('fin.back.hist_fee', { amount: formatSomWithUnit(amount) })];
  const allocation = monthAmounts(e.changes.find((c) => c.field === 'allocation')?.to);
  return [
    t('fee.hist.payment', {
      amount: formatSomWithUnit(amount),
      what: allocationText(t, amount, allocation),
    }),
  ];
}

/**
 * Что произошло — строкой (прототип contractor-card.js, вкладка «История»: у отчёта перед текстом —
 * «вид период ·»; ТЗ «История изменений»: какие поля изменены, кто и когда). Причина — в скобках;
 * запись только с причиной (уведомление «по УГНС», тариф Соцфонда, «не назначен отчёт») — сама причина.
 */
export function contractorHistoryText(t: Translate, e: Entry, names: Names): string {
  let lines: string[];
  switch (e.entity) {
    case 'contractor': {
      // Правка и удаление ставки — с причиной в тексте, как в прототипе (`log('cp', …)`); из «Изменить
      // параметры» у выбранных — с пометкой «массовое изменение».
      const tariff = tariffChangeText(t, e);
      if (tariff) return bulkOf(e) ? t('cp.hist.bulk', { text: tariff }) : tariff;
      lines = e.changes.length || e.action !== 'update' ? contractorLines(t, e, names) : [];
      break;
    }
    case 'assignment':
      lines = assignmentLines(t, e, names);
      break;
    case 'report': {
      // Ответственный отчёта — краткими именами (прежде в «Истории» контрагента стояли номера).
      const changes = e.changes.map((c) =>
        c.field === 'responsibleEmployeeId'
          ? { ...c, from: nameOf(names, c.from), to: nameOf(names, c.to) }
          : c,
      );
      const text = reportHistoryText(t, { ...e, changes, reason: null }, 0);
      lines = [e.subject ? `${e.subject} · ${text}` : text];
      break;
    }
    case 'task':
      // Файл задачи вернул администратор платформы (пакет 2 от 20.11.2026, блок 5, пункт 4).
      lines = [
        (e.action === 'file_restore' ? fileHistoryText(t, e) : null) ??
          t(
            e.action === 'create'
              ? 'cp.hist.task.create'
              : e.action === 'delete'
                ? 'cp.hist.task.delete'
                : 'cp.hist.task.update',
            { title: e.subject ?? '' },
          ),
      ];
      break;
    case 'contractor_page':
      lines = [pageHistoryText(t, e)];
      break;
    // Ссылка на дашборд на этого контрагента: выдана и отозвана (прототип v207 `log('cp', …)`).
    case 'dm_link': {
      const name = e.changes.find((c) => c.field === 'name')?.to;
      return t(e.action === 'dm_revoke' ? 'cp.hist.dm_link.revoke' : 'cp.hist.dm_link.create', {
        name: typeof name === 'string' ? name : '',
      });
    }
    // Файлы от контрагентов (доработки 14.11.2026, блок 2): отправка, «Принять», «Отклонить» с
    // причиной в тексте, удаление через 30 дней.
    case 'sent_file':
      return sentHistoryText(t, e);
    // Файл контрагента — загруженный вручную или из свидетельства и выписки: «Прикреплён файл «…»»,
    // «Удалён файл «…»», как в карточке отчёта.
    case 'file':
      lines = [reportHistoryText(t, { ...e, reason: null }, 0)];
      break;
    case 'money_operation': {
      // Удаление и изменение операции — с причиной в тексте (прототип opLog, задача 2.22); ввод
      // списания, возврата, перевода и обратной записи — без причины, как в прототипе `log('cp', …)`.
      const op =
        movedText(t, e) ??
        (e.action === 'delete'
          ? operationDeletedText(t, e.changes, e.reason)
          : e.action === 'create'
            ? operationCreatedText(t, e.changes)
            : e.action === 'update'
              ? operationEditedText(t, e.changes, e.reason)
              : null);
      if (op) return op;
      lines = moneyLines(t, e);
      break;
    }
    case 'fee_payment':
      return feePaymentHistoryText(t, e);
    // Разовая услуга и её оплаты (задача 2.22): тексты — как в карточке услуги.
    case 'one_off_service':
    case 'one_off_service_payment':
      return serviceHistoryText(t, e, () => reportHistoryText(t, { ...e, reason: null }, 0));
    // Проект (задача 2.26): тексты — как в карточке проекта (прототип `log('p', …)`: «Проект «…» создан»,
    // «Сделано: …»), без названия проекта перед записью.
    case 'project':
      return projectHistoryText(t, e, names);
    // Транш проекта (часть 2): «Оплата 40 000 сом (аванс)», изменение и удаление — с причиной.
    case 'project_payment':
      return projectPaymentHistoryText(t, e);
    default:
      lines = [];
  }
  const joined = lines.filter(Boolean).join('; ');
  const bulk = (e.entity === 'contractor' || e.entity === 'contractor_page') && bulkOf(e);
  const bulked = joined && bulk ? t('cp.hist.bulk', { text: joined }) : joined;
  // Отчёт пометку «(передача дел)» получает в своём тексте.
  const text = e.entity === 'report' ? bulked : withHandover(t, e.changes, bulked);
  if (!e.reason) return text || t('cp.hist.update');
  return text ? `${text} (${e.reason})` : e.reason;
}

/** «Изменить параметры» у выбранных (прототип v189: `log(…, ' · массовое изменение')`): поле `bulk`. */
const bulkOf = (e: Pick<Entry, 'changes'>) =>
  e.changes.some((c) => c.field === 'bulk' && c.to === true);

/** Запись ленты «История»: дата и время по Бишкеку, что произошло, кто. */
export function contractorHistoryItem(t: Translate, e: Entry, names: Names): TimelineItem {
  const at = new Date(e.at);
  return {
    id: String(e.id),
    date: formatDateRu(bishkekDate(at)),
    time: bishkekTime(at),
    text: contractorHistoryText(t, e, names),
    who:
      e.entity === 'contractor_page'
        ? pageHistoryActor(t, e.actor, e.action)
        : e.entity === 'sent_file'
          ? sentHistoryActor(t, e)
          : (e.actor ?? t('status.system')),
    via: viaText(t, e.via),
  };
}
