import { defaultUiTexts, reportMoneyHeld } from '@buhuchet/domain';
import type { ReportHistoryEntry, ReportRow } from '@buhuchet/shared';
import type { ActionEntry, ActionItem, ShellModule } from '@buhuchet/ui';
import { describe, expect, it, vi } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { withTabCounts } from '../shell/tab-counts';
import {
  amountText,
  dueMovedTitle,
  overdueText,
  reportColumns,
  reportDefaultVisible,
  reportMark,
  reportMarkText,
  reportTone,
} from './report-columns';
import { reportHistoryText } from './report-history';
import {
  bulkDoneText,
  bulkSplit,
  naSkipWhy,
  reportsCount,
  reportsGen,
  respSkipWhy,
} from './report-bulk-model';
import {
  reportMenuEntries,
  reportRollbackEffect,
  type ReportActor,
  type ReportMenuRow,
  type ReportMenuRun,
} from './report-menu';
import {
  finScopeOpen,
  firstQuickStep,
  listMoney,
  quickStep,
  reportSteps,
  stepFocus,
  stepOf,
} from './report-steps';
import {
  batchDoneText,
  batchNoneKey,
  batchRowMark,
  rowNeedsFile,
  rowNeedsReceipt,
  submitDialogProblem,
} from './report-status-dialogs';
import { boardSumText } from '../lists/board-sum';
import { boardEmployees, reportKanban, reportMove } from './report-board';
import { isPlateFilter, monthEnd, plateFilters } from './report-plates';
import { noTypesHint, reportTabCounts } from './reports-data';

// Список «Отчетов для сдачи» (задача 2.13; прототип modules/reports.js — reportCols, reportActions,
// repMark, renderReports): меню строки, отметки подтверждения, суммы, переносы срока, плашки.

const t = makeTranslate(defaultUiTexts());

const report = (over: Partial<ReportRow> = {}) =>
  ({
    id: '00000000-0000-4000-8000-000000000100',
    contractor: { id: '00000000-0000-4000-8000-000000000001', name: 'ОсОО «Ала-Тоо Трейд»' },
    type: { code: 'nds', name: 'НДС', shortName: 'НДС' },
    act: 'both',
    periodLabel: '09.2026',
    periodFull: 'сентябрь 2026',
    revision: 0,
    dueDate: '2026-10-26',
    dueBase: '2026-10-25',
    dueManual: false,
    dueHoliday: '',
    status: 'todo',
    overdue: false,
    amount: null,
    amountAuto: false,
    waitDays: null,
    confirmedAt: null,
    confirmedBy: null,
    submittedBy: null,
    needFile: false,
    needReceipt: false,
    hasFiles: false,
    version: 1,
    paid: 0,
    selfPaid: 0,
    received: 0,
    receivedFor: 0,
    paymentStatus: 'unpaid',
    payOverdue: false,
    funds: null,
    ...over,
  }) as ReportRow;

const ME = '00000000-0000-4000-8000-0000000000e1';
const OTHER = { id: '00000000-0000-4000-8000-0000000000e2', shortName: 'Айбек С.' };

const actor = (
  over: Partial<ReportActor['can']> = {},
  o: Partial<ReportActor> = {},
): ReportActor => ({
  employeeId: ME,
  isOwner: false,
  confirmOn: true,
  filesOn: true,
  taxpay: false,
  payFirst: false,
  inWork: true,
  partPay: true,
  finAll: true,
  can: {
    changeStatus: true,
    repDue: true,
    repConfirm: true,
    changeSum: true,
    rollback: true,
    filesUpload: true,
    assign: true,
    money: true,
    finView: true,
    ...over,
  },
  ...o,
});

const menu = (
  r: ReportMenuRow,
  who: ReportActor = actor(),
  card = false,
  typeKnown?: (r: ReportMenuRow) => boolean,
) => {
  const run = Object.fromEntries(
    [
      'open',
      'type',
      'submit',
      'start',
      'confirm',
      'fix',
      'reject',
      'due',
      'amount',
      'receive',
      'pay',
      'remind',
      'file',
      'revision',
      'rollback',
      'cancel_pay',
      'not_required',
    ].map((k) => [k, vi.fn()]),
  ) as unknown as ReportMenuRun & Record<string, ReturnType<typeof vi.fn>>;
  return { run, entries: reportMenuEntries({ t, actor: who, run, card, typeKnown })(r) };
};
const items = (list: readonly ActionEntry[]) =>
  list.filter((x): x is ActionItem => !('separator' in x));
const labels = (list: readonly ActionEntry[]) => items(list).map((x) => x.label);
const entry = (list: readonly ActionEntry[], id: string) => items(list).find((x) => x.id === id);

describe('отчёт закрытого месяца «Учёта» (версия 229, Н6, Н7а)', () => {
  const shut: ReportActor['shut'] = (section, date) =>
    section === 'rep' && date?.startsWith('2026-10') ? 'Октябрь закрыт' : '';
  const who = actor({}, { shut });
  const off = (r: ReportMenuRow) =>
    items(menu(r, who).entries)
      .filter((x) => x.reason === 'Октябрь закрыт')
      .map((x) => x.id);

  it('сдать, взять в работу, срок, сумма, «Не требуется» — недоступны с причиной, файл — можно', () => {
    expect(off(report())).toEqual(['submit', 'start', 'due', 'amount', 'not_required']);
    expect(entry(menu(report(), who).entries, 'file')!.disabled).toBeFalsy();
    expect(off(report({ dueDate: '2026-11-20' }))).toEqual([]);
    expect(reportSteps(t, report(), who).some((s) => s.button?.why === 'Октябрь закрыт')).toBe(
      true,
    );
  });

  it('«Орган не принял» и повторная сдача остаются, откат — нет', () => {
    const sent = report({ status: 'submitted', amount: 100 });
    expect(off(sent)).not.toContain('reject');
    expect(off(sent)).toContain('rollback');
    expect(off(report({ status: 'needs_fix', amount: 100 }))).not.toContain('submit');
  });

  it('массовое «Не требуется» пропускает его со своей причиной', () => {
    expect(naSkipWhy(report(), true, 'Октябрь закрыт')).toBe('shut');
    expect(naSkipWhy(report(), true)).toBeNull();
  });
});

describe('меню отчёта (прототип reportActions)', () => {
  it('у «К сдаче» со сдачей и уплатой — открыть, сдать, взять в работу, срок, сумма, файл, «Не требуется»', () => {
    const r = report();
    const { run, entries } = menu(r);
    expect(labels(entries)).toEqual([
      'Открыть карточку',
      'Отметить сданным',
      'Взять в работу',
      'Изменить срок',
      'Указать сумму',
      'Прикрепить файл',
      'Не требуется',
    ]);
    entry(entries, 'submit')!.run();
    expect(run.submit).toHaveBeenCalledWith(r);
    // В «Действиях» карточки нет «Открыть карточку» и пунктов, которые стоят кнопками шагов (прототип
    // v195 `RL_DUP`); черта — только между пунктами.
    const inCard = menu(r, actor(), true).entries;
    expect(labels(inCard)).toEqual([
      'Взять в работу',
      'Изменить срок',
      'Прикрепить файл',
      'Не требуется',
    ]);
    expect(inCard.at(0)).not.toHaveProperty('separator');
    expect(inCard.at(-2)).toHaveProperty('separator', true);
  });

  it('«Статус «В работе»» выключен в учётной политике — пункта «Взять в работу» нет (прототип v195 reportActions)', () => {
    const { entries } = menu(report(), actor({}, { inWork: false }));
    expect(entry(entries, 'start')).toBeUndefined();
    expect(labels(entries)).toContain('Отметить сданным');
  });

  it('«Подробнее о виде отчёта» — вторым после «Открыть карточку», в карточке — первым, у прежней версии тоже; вида нет — пункта нет (прототип v182)', () => {
    const r = report();
    const known = () => true;
    const { run, entries } = menu(r, actor(), false, known);
    expect(labels(entries).slice(0, 3)).toEqual([
      'Открыть карточку',
      'Подробнее о виде отчёта',
      'Отметить сданным',
    ]);
    entry(entries, 'type')!.run();
    expect(run.type).toHaveBeenCalledWith(r);
    expect(labels(menu(r, actor(), true, known).entries)[0]).toBe('Подробнее о виде отчёта');
    const old = { ...report({ status: 'submitted' }), superseded: true };
    expect(labels(menu(old, actor(), false, known).entries).slice(0, 2)).toEqual([
      'Открыть карточку',
      'Подробнее о виде отчёта',
    ]);
    // Даже без прав на статус пункт доступен: форма вида только для просмотра.
    expect(
      entry(menu(r, actor({ changeStatus: false }), false, known).entries, 'type')?.disabled,
    ).toBeFalsy();
    expect(entry(menu(r, actor(), false, () => false).entries, 'type')).toBeUndefined();
  });

  it('без прав пункты видны бледными с причиной', () => {
    const { entries } = menu(
      report(),
      actor({ changeStatus: false, repDue: false, changeSum: false }),
    );
    expect(entry(entries, 'submit')).toMatchObject({
      disabled: true,
      reason: 'Нет права менять статус',
    });
    expect(entry(entries, 'due')).toMatchObject({
      disabled: true,
      reason: 'Нужно право «Изменять срок отчёта»',
    });
    expect(entry(entries, 'amount')).toMatchObject({
      disabled: true,
      reason: 'Нет права менять сумму',
    });
    expect(entry(menu(report(), actor({ filesUpload: false })).entries, 'file')).toBeUndefined();
    expect(entry(menu(report(), actor({}, { filesOn: false })).entries, 'file')).toBeUndefined();
  });

  it('п. 3: у вида «Сдача» (статистика) суммы нет; у «Уплаты» нет сдачи и срока', () => {
    expect(entry(menu(report({ act: 'sub' })).entries, 'amount')).toBeUndefined();
    const pay = labels(menu(report({ act: 'pay' })).entries);
    expect(pay).not.toContain('Отметить сданным');
    expect(pay).not.toContain('Изменить срок');
    expect(pay).toContain('Указать сумму');
  });

  it('п. 62: ждущий подтверждения — «Подтвердить» и «На исправление»; свой — бледные с причиной, владельцу можно', () => {
    const waiting = report({ status: 'submitted', submittedBy: OTHER });
    const list = labels(menu(waiting).entries);
    expect(list).toEqual([
      'Открыть карточку',
      'Подтвердить',
      'На исправление',
      'Орган не принял',
      'Указать сумму',
      'Прикрепить файл',
      'Создать уточнённый',
      'Откатить в «В работе»',
      'Не требуется',
    ]);
    const own = report({ status: 'submitted', submittedBy: { id: ME, shortName: 'Я' } });
    expect(entry(menu(own).entries, 'confirm')).toMatchObject({
      disabled: true,
      reason: 'Свой сданный отчёт подтвердить нельзя: подтверждает другой сотрудник с правом',
    });
    expect(entry(menu(own, actor({}, { isOwner: true })).entries, 'confirm')?.disabled).toBeFalsy();
    expect(entry(menu(waiting, actor({ repConfirm: false })).entries, 'fix')).toMatchObject({
      disabled: true,
      reason: 'Нужно право «Подтверждать сдачу отчётов»',
    });
  });

  it('подтверждённый — «Снять подтверждение», «Не требуется» нет; без подтверждения в политике отметок нет', () => {
    const confirmed = report({
      status: 'submitted',
      submittedBy: OTHER,
      confirmedAt: '2026-10-20T05:00:00.000Z',
    });
    const list = labels(menu(confirmed).entries);
    expect(list).toContain('Снять подтверждение');
    expect(list).not.toContain('Подтвердить');
    expect(list).not.toContain('Не требуется');
    const off = labels(
      menu(report({ status: 'submitted' }), actor({}, { confirmOn: false })).entries,
    );
    expect(off).not.toContain('Подтвердить');
    expect(off).toContain('Откатить в «В работе»');
    expect(entry(menu(confirmed, actor({ rollback: false })).entries, 'rollback')).toMatchObject({
      disabled: true,
      reason: 'Нужно право «Откат статусов»',
    });
  });

  it('прежняя версия: только «Прикрепить файл» и откат с причиной', () => {
    const old = { ...report({ status: 'submitted' }), superseded: true };
    const { entries } = menu(old, actor(), true);
    expect(labels(entries)).toEqual(['Прикрепить файл', 'Откатить в «—»']);
    expect(entry(entries, 'rollback')).toMatchObject({
      disabled: true,
      reason: 'Сначала откатите уточнённую версию отчёта',
    });
  });
});

describe('шаги отчёта (доработки 05.12.2026, П1–П4; прототип v195 repSteps)', () => {
  const noSum = 'Сначала укажите сумму к уплате';
  const money = actor({}, { taxpay: true, payFirst: true });

  it('с уплатой и «Учётом оплаты налогов» — сумма, деньги, оплата, сдача, подтверждение; без суммы основная — «Указать сумму»', () => {
    const steps = reportSteps(t, report(), money);
    expect(steps.map((s) => s.key)).toEqual(['sum', 'got', 'pay', 'sub', 'conf']);
    expect(stepOf(steps, 'sum')).toEqual({
      key: 'sum',
      done: false,
      fix: false,
      button: {
        action: 'amount',
        label: 'Указать сумму',
        quick: 'Указать',
        icon: 'coins',
        why: '',
      },
    });
    expect(stepOf(steps, 'got')?.button).toMatchObject({ action: 'receive', why: noSum });
    expect(stepOf(steps, 'pay')?.button).toMatchObject({ action: 'pay', why: noSum });
    expect(stepOf(steps, 'sub')?.button).toMatchObject({ action: 'submit', why: noSum });
    expect(stepOf(steps, 'conf')?.button).toMatchObject({
      action: 'confirm',
      why: 'Сначала сдайте отчёт',
    });
    expect(stepFocus(steps)).toEqual({ cta: 'sum', first: 'sum' });
    // В списке видна только кнопка, которую можно нажать сейчас.
    expect(quickStep(steps, 'sum')).toMatchObject({ quick: 'Указать' });
    expect(quickStep(steps, 'pay')).toBeNull();
    expect(firstQuickStep(steps)?.action).toBe('amount');
    // Без права «Указывать сумму» — та же кнопка с причиной, основной нет.
    const noRight = reportSteps(t, report(), actor({ changeSum: false }, { taxpay: true }));
    expect(stepOf(noRight, 'sum')?.button?.why).toBe('Нет права менять сумму');
    expect(stepFocus(noRight).cta).toBe('sub');
  });

  it('доработки 05.12.2026, П1, П4: в списке «Принять» и «Оплатить» — по праву «Учёт денег», «Видеть финансовые операции» и области «Финансовых операций» (как canReceive и canPay карточки)', () => {
    const r = report({ amount: 500_000 });
    const of = (responsibleId: string | null) =>
      ({ ...r, contractor: { ...r.contractor, responsibleId } }) as ReportRow;
    const mineOnly = actor({}, { taxpay: true, finAll: false });
    // Контрагент другого сотрудника при области «Свои» — в строке кнопок нет.
    const other = reportSteps(t, of(OTHER.id), mineOnly);
    expect(quickStep(other, 'got')).toBeNull();
    expect(quickStep(other, 'pay')).toBeNull();
    expect(listMoney(mineOnly, of(OTHER.id))).toBe(false);
    // Свой контрагент — есть.
    const mine = reportSteps(t, of(ME), mineOnly);
    expect(quickStep(mine, 'got')).toMatchObject({ action: 'receive' });
    expect(quickStep(mine, 'pay')).toMatchObject({ action: 'pay' });
    // Без «Видеть финансовые операции» — нет и у своего; без ответственного — только при области «Все».
    const noView = actor({ finView: false }, { taxpay: true, finAll: false });
    expect(quickStep(reportSteps(t, of(ME), noView), 'pay')).toBeNull();
    expect(finScopeOpen(mineOnly, of(null))).toBe(false);
    expect(finScopeOpen(actor(), of(null))).toBe(true);
    // Карточка решает сама: её canReceive и canPay сильнее права в списке.
    const card = reportSteps(t, of(OTHER.id), mineOnly, { canReceive: true, canPay: false });
    expect(quickStep(card, 'got')).toMatchObject({ action: 'receive' });
    expect(quickStep(card, 'pay')).toBeNull();
  });

  it('сумма есть — «Принять», потом «Оплатить»; «Сдать» до оплаты — с причиной при «Сдаче только после оплаты»', () => {
    const r = report({ amount: 500_000 });
    const steps = reportSteps(t, r, money);
    expect(stepOf(steps, 'sum')).toMatchObject({ done: true, button: null });
    expect(stepOf(steps, 'got')?.button).toMatchObject({
      action: 'receive',
      label: 'Принять',
      why: '',
    });
    expect(stepOf(steps, 'pay')?.button).toMatchObject({
      action: 'pay',
      label: 'Оплатить',
      why: '',
    });
    expect(stepOf(steps, 'sub')?.button?.why).toBe(
      'Сначала оплатите налог: к уплате 5 000 сом, оплачено 0 сом',
    );
    expect(stepFocus(steps)).toEqual({ cta: 'got', first: 'got' });
    expect(quickStep(steps, 'sub')).toBeNull();
    // Деньги получены — шаг сделан, основная — «Оплатить».
    const got = reportSteps(t, { ...r, received: 500_000 }, money);
    expect(stepOf(got, 'got')).toMatchObject({ done: true, button: null });
    expect(stepFocus(got).cta).toBe('pay');
    // Оплачен — «Принять» и «Оплатить» не нужны, «Сдать» можно.
    const paid = reportSteps(t, { ...r, paid: 500_000 }, money);
    expect(stepOf(paid, 'got')?.button).toBeNull();
    expect(stepOf(paid, 'pay')).toMatchObject({ done: true, button: null });
    expect(stepOf(paid, 'sub')?.button?.why).toBe('');
    expect(stepFocus(paid).cta).toBe('sub');
    // Без права на деньги — кнопки с причиной; в карточке права — по ответу сервера.
    const noMoney = reportSteps(t, r, actor({ money: false }, { taxpay: true }));
    expect(stepOf(noMoney, 'got')?.button?.why).toBe('Нет права на учёт денег');
    expect(stepOf(noMoney, 'pay')?.button?.why).toBe('Нет права на учёт денег');
    const server = reportSteps(t, r, money, { canReceive: false, canPay: true });
    expect(stepOf(server, 'got')?.button?.why).toBe('Нет права на учёт денег');
    expect(stepOf(server, 'pay')?.button?.why).toBe('');
  });

  it('ждущий подтверждения — «Подтвердить» и «На исправление»; свой — с причиной; подтверждённый — шаг сделан', () => {
    const waiting = report({ act: 'sub', status: 'submitted', submittedBy: OTHER });
    const steps = reportSteps(t, waiting, actor());
    expect(steps.map((s) => s.key)).toEqual(['sub', 'conf']);
    expect(stepOf(steps, 'sub')).toMatchObject({ done: true, button: null });
    expect(stepOf(steps, 'conf')).toMatchObject({
      done: false,
      fix: true,
      button: { action: 'confirm', why: '' },
    });
    expect(stepFocus(steps).cta).toBe('conf');
    const own = reportSteps(t, { ...waiting, submittedBy: { id: ME, shortName: 'Я' } }, actor());
    expect(stepOf(own, 'conf')?.fix).toBe(false);
    expect(stepOf(own, 'conf')?.button?.why).not.toBe('');
    const ok = reportSteps(t, { ...waiting, confirmedAt: '2026-10-20T10:00:00Z' }, actor());
    expect(stepOf(ok, 'conf')).toMatchObject({ done: true, button: null, fix: false });
    // Без права «Подтверждать сдачу» кнопки нет, без подтверждения в политике — и шага.
    expect(
      stepOf(reportSteps(t, waiting, actor({ repConfirm: false })), 'conf')?.button,
    ).toBeNull();
    expect(stepOf(reportSteps(t, waiting, actor({}, { confirmOn: false })), 'conf')).toBeNull();
  });

  it('прежняя версия и «Не требуется» шагов не делают; у «Уплаты» нет сдачи', () => {
    const r = report();
    const none = (steps: ReturnType<typeof reportSteps>) => steps.every((s) => !s.button && !s.fix);
    expect(none(reportSteps(t, { ...r, superseded: true }, money))).toBe(true);
    expect(none(reportSteps(t, report({ status: 'not_required' }), money))).toBe(true);
    // Версия 223, П1: у архивного шаги остаются, а «Принять» — пока под отчёт получено не всё.
    const gone = { ...r, contractor: { ...r.contractor, archived: true } };
    const got = (x: typeof r) => stepOf(reportSteps(t, x, money), 'got')?.button?.why;
    expect(got({ ...gone, amount: 1000, received: 400, paid: 0 })).toBe('');
    expect(none(reportSteps(t, gone, money))).toBe(false);
    expect(reportSteps(t, report({ act: 'pay' }), money).map((s) => s.key)).toEqual([
      'sum',
      'got',
      'pay',
    ]);
    expect(reportSteps(t, report({ act: 'pay' }), actor()).map((s) => s.key)).toEqual(['sum']);
    // Без права менять статус «Сдать» — с причиной.
    expect(stepOf(reportSteps(t, r, actor({ changeStatus: false })), 'sub')?.button?.why).toBe(
      'Нет права менять статус',
    );
  });

  it('у ждущего оплаты в меню — «Принять деньги» и «Отметить оплаченным»; без права — бледные', () => {
    const r = report({ amount: 500_000, funds: { state: 'short', need: 500_000, short: 400_000 } });
    const on = actor({}, { taxpay: true });
    const list = menu(r, on).entries;
    expect(labels(list)).toContain('Принять деньги');
    expect(entry(list, 'pay')).toMatchObject({
      label: 'Отметить оплаченным',
      sub: 'Денег контрагента не хватает: 4\u00a0000\u00a0сом — или «Оплатил контрагент сам»',
    });
    expect(
      entry(menu(r, actor({ money: false }, { taxpay: true })).entries, 'receive'),
    ).toMatchObject({ disabled: true, reason: 'Нет права на учёт денег' });
    // Оплачен полностью или учёт выключен — пунктов нет.
    expect(labels(menu({ ...r, paid: 500_000 }, on).entries)).not.toContain('Принять деньги');
    expect(labels(menu(r).entries)).not.toContain('Принять деньги');
  });

  it('у ждущего оплаты — «Напомнить в WhatsApp» сразу после «Отметить оплаченным», без права на деньги', () => {
    const r = report({ amount: 500_000, funds: { state: 'short', need: 500_000, short: 400_000 } });
    const { run, entries } = menu(r, actor({ money: false }, { taxpay: true }));
    const list = labels(entries);
    expect(list.indexOf('Напомнить в WhatsApp')).toBe(list.indexOf('Отметить оплаченным') + 1);
    const remind = entry(entries, 'remind');
    expect(remind).toMatchObject({ icon: 'chat' });
    expect(remind).not.toHaveProperty('disabled', true);
    remind?.run();
    expect(run.remind).toHaveBeenCalledWith(r);
    expect(
      labels(menu({ ...r, paid: 500_000 }, actor({}, { taxpay: true })).entries),
    ).not.toContain('Напомнить в WhatsApp');
  });

  it('«Действия»: откат на шаг, «Снять «Не требуется»» и «Отменить последнюю оплату» (прототип v195)', () => {
    const na = menu(report({ status: 'not_required' })).entries;
    expect(entry(na, 'rollback')?.label).toBe('Снять «Не требуется»');
    const on = actor({}, { taxpay: true });
    const r = report({ amount: 500_000, paid: 500_000, paymentStatus: 'paid' });
    const { run, entries } = menu(r, on, true);
    const cancel = entry(entries, 'cancel_pay');
    expect(cancel).toMatchObject({
      label: 'Отменить последнюю оплату',
      sub: 'Откат оплаты; или «Удалить» в окне оплаты',
    });
    expect(cancel).not.toHaveProperty('disabled', true);
    cancel?.run();
    expect(run.cancel_pay).toHaveBeenCalledWith(r);
    expect(
      entry(menu(r, actor({ rollback: false }, { taxpay: true })).entries, 'cancel_pay'),
    ).toMatchObject({
      disabled: true,
      reason: 'Нужно право «Откат статусов»',
    });
    expect(
      entry(menu(r, actor({ money: false }, { taxpay: true })).entries, 'cancel_pay'),
    ).toMatchObject({
      disabled: true,
      reason: 'Нет права на учёт денег',
    });
    const closed = { ...r, money: { cancelClosed: '2026-09' } } as ReportMenuRow;
    expect(entry(menu(closed, on).entries, 'cancel_pay')?.reason).toMatch(
      /закрыт отчётом о списаниях/,
    );
    // Оплаты нет или учёт выключен — пункта нет.
    expect(entry(menu(report({ amount: 500_000 }), on).entries, 'cancel_pay')).toBeUndefined();
    expect(entry(menu(r).entries, 'cancel_pay')).toBeUndefined();
  });

  it('последствия отката (прототип rollbackDlg)', () => {
    const o = { confirmOn: true, today: '2026-10-28' };
    expect(reportRollbackEffect(t, report({ status: 'submitted' }), 'in_progress', o)).toBe(
      'Срок уже прошёл — отчёт снова попадёт в просроченные, пойдут напоминания. Дата сдачи будет снята. Приложенные файлы не удаляются.',
    );
    expect(reportRollbackEffect(t, report({ status: 'needs_fix' }), 'submitted', o)).toBe(
      'Отчёт снова будет ждать подтверждения сдачи. Приложенные файлы не удаляются.',
    );
    expect(
      reportRollbackEffect(t, report({ status: 'not_required', dueDate: '2026-11-25' }), 'todo', o),
    ).toBe('Отчёт снова станет активным. Приложенные файлы не удаляются.');
    expect(
      reportRollbackEffect(t, report({ status: 'submitted', confirmedBy: OTHER }), 'waiting', o),
    ).toMatch(/^Подтверждение Айбек С\. будет снято/);
  });
});

describe('массовые «Не требуется» и «Сменить ответственного» (П5, П9; прототип v195 repNaDlg, repRespDlg)', () => {
  it('«Не требуется»: пропускаются прежняя версия, уже «Не требуется» и сданный окончательно', () => {
    expect(naSkipWhy(report(), true)).toBeNull();
    expect(naSkipWhy({ ...report(), superseded: true }, true)).toBe('old');
    expect(naSkipWhy(report({ status: 'not_required' }), true)).toBe('na');
    const submitted = report({ status: 'submitted' });
    // Сданный, но ждущий подтверждения, отметить можно; без подтверждения в политике — сдан.
    expect(naSkipWhy(submitted, true)).toBeNull();
    expect(naSkipWhy(submitted, false)).toBe('done');
    expect(naSkipWhy({ ...submitted, confirmedAt: '2026-10-20T10:00:00Z' }, true)).toBe('done');
  });

  it('Н-8: отчёт с оплатой или разнесённым поступлением — «есть оплата» (ТЗ П4, прототип v196 repNaMoney)', () => {
    expect(naSkipWhy(report({ paid: 100_00 }), true)).toBe('money');
    expect(naSkipWhy(report({ receivedFor: 50_00 }), true)).toBe('money');
    // Порядок причин — как у прототипа: сданный окончательно — «сдан», даже с оплатой.
    expect(naSkipWhy(report({ status: 'submitted', paid: 100_00 }), false)).toBe('done');
    expect(reportMoneyHeld({ paid: 300, receivedFor: 700 })).toBe(700);
    expect(reportMoneyHeld({ paid: 0, receivedFor: 0 })).toBe(0);
  });

  it('«Сменить ответственного»: пропускаются прежняя версия и контрагент в архиве', () => {
    const r = report();
    expect(respSkipWhy(r)).toBeNull();
    expect(respSkipWhy({ ...r, superseded: true })).toBe('old');
    expect(respSkipWhy({ ...r, contractor: { ...r.contractor, archived: true } })).toBe('archived');
    const split = bulkSplit(
      [r, { ...r, id: 'x', contractor: { ...r.contractor, archived: true } }],
      respSkipWhy,
    );
    expect(split.ok).toHaveLength(1);
    expect(split.skipped).toEqual([{ row: expect.objectContaining({ id: 'x' }), why: 'archived' }]);
  });

  it('«История изменений»: статус и ответственный — «было → стало» с пометкой «массовое изменение»', () => {
    const entry = (changes: ReportHistoryEntry['changes']): ReportHistoryEntry => ({
      at: '2026-12-05T10:00:00.000Z',
      actor: 'Айбек С.',
      via: null,
      action: 'update',
      reason: null,
      changes,
    });
    const bulk = { field: 'bulk', to: true };
    expect(
      reportHistoryText(t, entry([{ field: 'status', from: 'todo', to: 'not_required' }, bulk]), 0),
    ).toBe('Статус: К сдаче → Не требуется · массовое изменение');
    expect(
      reportHistoryText(
        t,
        entry([{ field: 'responsibleEmployeeId', from: 'Айбек С.', to: 'Нурлан Т.' }, bulk]),
        0,
      ),
    ).toBe('Ответственный: Айбек С. → Нурлан Т. · массовое изменение');
    expect(
      reportHistoryText(
        t,
        entry([{ field: 'responsibleEmployeeId', from: 'Айбек С.', to: 'Нурлан Т.' }]),
        0,
      ),
    ).toBe('Ответственный: Айбек С. → Нурлан Т.');
  });

  it('тексты окна и уведомления', () => {
    expect(reportsCount(t, 3)).toBe('3 отчёта');
    expect(reportsGen(t, 1)).toBe('1 отчёта');
    expect(reportsGen(t, 5)).toBe('5 отчётов');
    expect(bulkDoneText(t, 'na', 3, 0)).toBe('Не требуется: 3 отчёта');
    expect(bulkDoneText(t, 'na', 1, 2)).toBe('Не требуется: 1 отчёт; пропущено: 2');
    expect(bulkDoneText(t, 'resp', 5, 0)).toBe('Ответственный изменён: 5 отчётов');
    expect(bulkDoneText(t, 'resp', 2, 1)).toBe('Ответственный изменён: 2 отчёта; пропущено: 1');
  });
});

describe('массовые окна', () => {
  const on = { confirmOn: true, filesOn: true };
  it('нужен файл — при обязательном файле без файлов; квитанция — при выключенном подтверждении', () => {
    expect(rowNeedsFile(report({ needFile: true, hasFiles: false }), on)).toBe(true);
    expect(rowNeedsFile(report({ needFile: true, hasFiles: true }), on)).toBe(false);
    expect(rowNeedsFile(report({ needReceipt: true }), on)).toBe(false);
    expect(rowNeedsFile(report({ needReceipt: true }), { ...on, confirmOn: false })).toBe(true);
    expect(rowNeedsFile(report({ needFile: true }), { ...on, filesOn: false })).toBe(false);
    expect(rowNeedsReceipt(report({ needReceipt: true }), on)).toBe(true);
  });

  it('пометка строки «Отметить сданными»: «нужен файл» — без «Нет суммы» и «Нет оплаты» (прототип v191 submitDlg)', () => {
    const o = { ...on, payFirst: true };
    const file = { needFile: true, hasFiles: false };
    // Нужен файл — только эта пометка, и без суммы, и с неоплаченной суммой: в числа «Нет суммы» и «Нет оплаты» строка не входит.
    expect(batchRowMark(report({ ...file, amount: null }), o)).toBe('file');
    expect(batchRowMark(report({ ...file, amount: 500_000, paid: 0 }), o)).toBe('file');
    // Без обязательного файла: суммы нет — «Нет суммы», сумма больше 0 без оплаты — «Нет оплаты».
    expect(batchRowMark(report({ amount: null }), o)).toBe('sum');
    expect(batchRowMark(report({ amount: 500_000, paid: 0 }), o)).toBe('pay');
    expect(batchRowMark(report({ amount: 500_000, paid: 500_000 }), o)).toBeNull();
    expect(batchRowMark(report({ amount: 0 }), o)).toBeNull();
    // Без «Сдачи только после оплаты» сумма и оплата не мешают.
    expect(batchRowMark(report({ amount: null }), { ...o, payFirst: false })).toBeNull();
  });

  it('никто не отмечен — причина как в прототипе v190 (без суммы, без оплаты, без файла)', () => {
    const msg = (missed: number, noSum: number, unpaid: number) =>
      t(batchNoneKey(missed, noSum, unpaid));
    expect(msg(0, 2, 0)).toBe('Выбранные отчёты без суммы: сначала укажите сумму к уплате');
    expect(msg(0, 1, 1)).toBe('Выбранные отчёты не оплачены: «Сдан» ставится после оплаты налога');
    expect(msg(1, 1, 0)).toBe('Выбранные отчёты без суммы или без оплаты: «Сдан» не ставится');
    expect(msg(2, 0, 0)).toBe('Все выбранные отчёты требуют файл: сдайте их из карточки');
    expect(t(batchNoneKey(0, 0, 0))).toBe(t('report.submit.none'));
  });

  it('уведомление массовой отметки — части в порядке прототипа v190: файл, сумма, оплата', () => {
    const n = { done: 2, missed: 0, noSum: 0, unpaid: 0 };
    expect(batchDoneText(t, n)).toBe('Сданными отмечено: 2');
    expect(batchDoneText(t, { ...n, shut: 1 })).toBe(
      'Сданными отмечено: 2; месяц закрыт — не отмечено: 1',
    );
    expect(batchNoneKey(0, 0, 0, 2)).toBe('report.submit.all_shut');
    expect(batchDoneText(t, { ...n, noSum: 1 })).toBe(
      'Сданными отмечено: 2; без суммы не отмечено: 1',
    );
    expect(batchDoneText(t, { ...n, missed: 1, unpaid: 3 })).toBe(
      'Сданными отмечено: 2; без файла не отмечено: 1; без оплаты не отмечено: 3',
    );
    expect(batchDoneText(t, { done: 1, missed: 2, noSum: 3, unpaid: 4 })).toBe(
      'Сданными отмечено: 1; без файла не отмечено: 2; без суммы не отмечено: 3; без оплаты не отмечено: 4',
    );
  });

  it('окно «Сдан» одного отчёта: сначала обязательный файл, потом пустая сумма (прототип v190 submitDlg)', () => {
    const card = {
      act: 'both' as const,
      status: 'todo' as const,
      superseded: false,
      taxpay: true,
      payFirst: true,
      fileRequired: false,
      hasFiles: false,
      amount: 500_000,
    };
    // Поле суммы очистили — «Сдан» не ставится, даже если сумма у отчёта уже была (`subNoSum(r0, null)`).
    expect(submitDialogProblem(card, null, 0)).toBe('amount');
    expect(submitDialogProblem({ ...card, amount: null }, null, 0)).toBe('amount');
    expect(submitDialogProblem(card, 0, 0)).toBeNull();
    expect(submitDialogProblem(card, 500_000, 0)).toBeNull();
    // Нет ни файла, ни суммы — сначала файл, как у сервера; файл выбран — дальше сумма.
    const file = { ...card, fileRequired: true };
    expect(submitDialogProblem(file, null, 0)).toBe('files');
    expect(submitDialogProblem(file, null, 1)).toBe('amount');
    expect(submitDialogProblem({ ...file, hasFiles: true }, 0, 0)).toBeNull();
    // Без «Сдачи только после оплаты» или «Учёта оплаты налогов», у «Сдачи» и без поля суммы — не мешает.
    expect(submitDialogProblem({ ...card, payFirst: false }, null, 0)).toBeNull();
    expect(submitDialogProblem({ ...card, taxpay: false }, null, 0)).toBeNull();
    expect(submitDialogProblem({ ...card, act: 'sub' }, null, 0)).toBeNull();
    expect(submitDialogProblem(card, undefined, 0)).toBeNull();
  });
});

describe('отметка подтверждения сдачи', () => {
  it('только у сданного отчёта со сдачей и при подтверждении в учётной политике', () => {
    expect(reportMark(report({ status: 'submitted' }), false)).toBeNull();
    expect(reportMark(report({ status: 'in_progress' }), true)).toBeNull();
    expect(reportMark(report({ act: 'pay', status: 'submitted' }), true)).toBeNull();
    expect(reportMark(report({ status: 'submitted' }), true)).toBe('waiting');
    expect(
      reportMark(report({ status: 'submitted', confirmedAt: '2026-10-20T05:00:00.000Z' }), true),
    ).toBe('confirmed');
  });

  it('«Ждёт подтверждения · N дн.» и «Подтвердил …»', () => {
    expect(reportMarkText(t, report({ status: 'submitted', waitDays: 4 }), true)).toBe(
      'Ждёт подтверждения · 4 дн.',
    );
    expect(
      reportMarkText(
        t,
        report({
          status: 'submitted',
          confirmedAt: '2026-10-20T05:00:00.000Z',
          confirmedBy: { id: '00000000-0000-4000-8000-00000000000a', shortName: 'Мээрим К.' },
        }),
        true,
      ),
    ).toBe('Подтвердил Мээрим К.');
    expect(reportMarkText(t, report({ status: 'submitted' }), false)).toBe('');
  });
});

describe('строка отчёта', () => {
  it('сумма: у «Сдача» и у не указанной — пусто, иначе в сомах', () => {
    expect(amountText(report({ act: 'sub', amount: 500_000 }))).toBe('');
    expect(amountText(report({ amount: null }))).toBe('');
    expect(amountText(report({ amount: 125_050 }))).toMatch(/^1\s250,50$/);
  });

  it('подсказка у «перенос»: праздник, выходной или срок, изменённый вручную', () => {
    expect(
      dueMovedTitle(t, report({ dueHoliday: 'День независимости', dueBase: '2026-08-31' })),
    ).toBe('Перенесён с 31.08.2026: День независимости');
    expect(dueMovedTitle(t, report({ dueHoliday: '' }))).toBe(
      'Перенесён с 25.10.2026: выходной день',
    );
    expect(dueMovedTitle(t, report({ dueManual: true, dueHoliday: null }))).toBe(
      'Срок изменён вручную; по закону: 25.10.2026',
    );
  });

  it('просроченный — красным, «Не требуется» — приглушённо', () => {
    expect(reportTone(report({ overdue: true }))).toBe('overdue');
    expect(reportTone(report({ status: 'not_required' }))).toBe('muted');
    expect(reportTone(report())).toBeUndefined();
  });
});

describe('столбцы', () => {
  const keys = (o: Parameters<typeof reportColumns>[1]) => reportColumns(t, o).map((c) => c.key);
  const base = { waiting: false, confirm: true, waitDays: 3, phone: false };

  it('порядок прототипа: «Что сделать» сразу за видом отчёта; на ПК — отдельным столбцом', () => {
    const list = keys(base);
    expect(list.slice(0, 5)).toEqual(['cp', 'inn', 'taxOffice', 'type', 'act']);
    expect(list).toEqual(expect.arrayContaining(['confirm', 'confirmedOn']));
    expect(reportColumns(t, base).find((c) => c.key === 'act')?.desktopOnly).toBe(true);
  });

  it('«Ждёт, дней» и «Сдал» — только во вкладке «Ожидают подтверждения»; без подтверждения — без его столбцов', () => {
    expect(keys(base)).not.toContain('wait');
    const waiting = keys({ ...base, waiting: true });
    expect(waiting.indexOf('wait')).toBe(waiting.indexOf('status') + 1);
    expect(waiting.indexOf('submittedBy')).toBe(waiting.indexOf('status') + 2);
    expect(keys({ ...base, confirm: false })).not.toContain('confirm');
    expect(reportDefaultVisible(true)).toEqual([
      'cp',
      'type',
      'act',
      'period',
      'due',
      'status',
      'wait',
      'submittedBy',
      'amount',
      'responsible',
    ]);
  });

  it('деньги по отчёту — только с «Учётом оплаты налогов», в порядке прототипа (2.19)', () => {
    expect(keys(base)).not.toContain('received');
    expect(keys(base)).not.toContain('funds');
    const list = keys({ ...base, taxpay: true });
    const at = list.indexOf('amount');
    expect(list.slice(at, at + 8)).toEqual([
      'amount',
      'received',
      'paid',
      'left',
      'payDue',
      'paymentStatus',
      'funds',
      'overdue',
    ]);
    expect(reportDefaultVisible(false, true)).toEqual([
      'cp',
      'type',
      'act',
      'period',
      'due',
      'status',
      'amount',
      'received',
      'paid',
      'responsible',
    ]);
    const cols = reportColumns(t, { ...base, taxpay: true });
    const col = (k: string) => cols.find((c) => c.key === k)!;
    const r = report({ act: 'both', amount: 500_000, paid: 300_000, received: 100_000 });
    expect(col('received').text(r)).toBe('1\u00a0000');
    expect(col('paid').text(r)).toBe('3\u00a0000');
    expect(col('left').text(r)).toBe('2\u00a0000');
    expect(col('received').tileLine?.label).toBe('Получено');
    expect(col('paid').tileLine?.label).toBe('Оплачено');
    const sub = report({ act: 'sub', amount: null });
    expect(['received', 'paid', 'left'].map((k) => col(k).text(sub))).toEqual(['', '', '']);
    expect(col('paymentStatus').text(sub)).toBe('—');
  });

  it('просрочка оплаты — красным и в «Просрочке» (прототип repRowClass, `ovk`)', () => {
    expect(reportTone(report({ payOverdue: true }))).toBe('overdue');
    expect(overdueText(t, report({ overdue: true, payOverdue: true }))).toBe('Сдача и оплата');
    expect(overdueText(t, report({ payOverdue: true }))).toBe('Оплата');
    expect(overdueText(t, report({ overdue: true }))).toBe('Сдача');
    expect(overdueText(t, report())).toBe('');
  });

  it('«К уплате» — строкой сумм на плитке телефона, у вида «Сдача» строки нет', () => {
    const amount = reportColumns(t, { ...base, phone: true }).find((c) => c.key === 'amount')!;
    expect(amount.tileLine).toBeDefined();
    expect(amount.text(report({ act: 'sub' }))).toBe('');
  });
});

describe('плашки и счётчики', () => {
  it('«Сдано в этом месяце» — статус «Сдан» и дата сдачи в месяце; «К уплате» — срок оплаты в месяце', () => {
    expect(plateFilters('submitted', '2026-10-01')).toEqual({
      status: { type: 'enum', vals: ['submitted'] },
      submitted: { type: 'date', from: '2026-10-01', to: '2026-10-31' },
    });
    expect(plateFilters('to_pay', '2026-12-01')).toEqual({
      payDue: { type: 'date', from: '2026-12-01', to: '2026-12-31' },
    });
    expect(monthEnd('2028-02-01')).toBe('2028-02-29');
    expect(isPlateFilter('to_pay')).toBe(true);
    expect(isPlateFilter('overdue')).toBe(false);
  });

  it('у вкладок — «В этом месяце» (число отчётов месяца), «Просрочено» красным и «Ожидают подтверждения»; ноль тоже виден', () => {
    expect(reportTabCounts({ thisMonth: 4, overdue: 53, waiting: 0 })).toEqual({
      week: { value: 4 },
      overdue: { value: 53, tone: 'red' },
      waiting: { value: 0 },
    });
  });

  it('«Подключите виды отчётов» — пока нет подключённых видов: с правом справочников — «Выбрать налоги», без него — «Подключает владелец»', () => {
    expect(noTypesHint([], true)).toBe('pick');
    expect(noTypesHint([{ enabled: false }], false)).toBe('owner');
    expect(noTypesHint([{ enabled: false }, { enabled: true }], true)).toBeNull();
    expect(noTypesHint([{ enabled: true }], false)).toBeNull();
  });

  it('у модуля в левой панели — число просроченных, только когда оно больше нуля', () => {
    const module = {
      id: 'reports',
      title: 'Отчеты для сдачи',
      tabs: [{ id: 'overdue', label: 'Просрочено' }],
    } as unknown as ShellModule;
    expect(
      withTabCounts(module, reportTabCounts({ thisMonth: 0, overdue: 3, waiting: 0 })).count,
    ).toEqual({ value: 3, tone: 'red' });
    expect(
      withTabCounts(module, reportTabCounts({ thisMonth: 0, overdue: 0, waiting: 0 })).count,
    ).toBeUndefined();
  });
});

// Доска отчётов (прототип modules/reports.js, `repKanban`): перенос карточки делает то же, что действие
// меню, по ответственному — меняет ответственного; остальное — отказ с причиной.
describe('доска отчётов', () => {
  const col = (key: string, label = key) => ({ key, label });
  const move = (
    r: ReportRow,
    key: string,
    to: { key: string; label: string },
    who: ReportActor = actor(),
    active?: string[],
  ) => reportMove(t, r, who, key, to, active);

  it('столбцы: статус по умолчанию; «К сдаче», «В работе», «Сдан» видны и пустыми; сумма — целыми сомами', () => {
    const kanban = reportKanban(t, [OTHER], () => {}, true);
    expect(kanban.def).toBe('status');
    expect(kanban.by).toEqual([
      'status',
      'responsible',
      'cp',
      'type',
      'period',
      'act',
      'organ',
      'paymentStatus',
      'overdue',
    ]);
    expect(kanban.order?.status).toEqual([
      'todo',
      'in_progress',
      'needs_fix',
      'submitted',
      'not_required',
    ]);
    expect(kanban.order?.paymentStatus).toEqual(['unpaid', 'partial', 'paid']);
    expect(kanban.show?.status).toEqual([
      { key: 'todo', label: 'К сдаче' },
      { key: 'in_progress', label: 'В работе' },
      { key: 'submitted', label: 'Сдан' },
    ]);
    expect(kanban.show?.responsible).toEqual([{ key: OTHER.id, label: OTHER.shortName }]);
    expect(kanban.sum?.(125050)).toBe('1\u00a0251');
    expect(boardSumText(0)).toBe('0');
    expect(reportKanban(t, [], undefined, true).drop).toBeUndefined();
  });

  it('«Статус «В работе»» выключен: столбца «В работе» среди видных пустыми нет, перенос туда — отказ', () => {
    expect(reportKanban(t, [], undefined, false).show?.status).toEqual([
      { key: 'todo', label: 'К сдаче' },
      { key: 'submitted', label: 'Сдан' },
    ]);
    const who = actor({}, { inWork: false });
    expect(move(report(), 'status', { key: 'in_progress', label: 'В работе' }, who)).toEqual({
      kind: 'refusal',
      text: 'Статус «В работе» выключен в учётной политике',
    });
    expect(move(report(), 'status', { key: 'submitted', label: 'Сдан' }, who)).toEqual({
      kind: 'action',
      action: 'submit',
    });
  });

  it('сотрудники-столбцы — действующие с закреплёнными контрагентами; числа не пришли — все действующие', () => {
    const staff = [{ id: ME }, OTHER];
    expect(boardEmployees(staff, undefined)).toEqual(staff);
    expect(boardEmployees(staff, { counts: new Map([[ME, 2]]), complete: false })).toEqual(staff);
    expect(boardEmployees(staff, { counts: new Map([[ME, 2]]), complete: true })).toEqual([
      { id: ME },
    ]);
  });

  it('по статусу: «В работе», «Сдан», «Требует исправления», «Не требуется» — действия меню', () => {
    expect(move(report(), 'status', col('in_progress'))).toEqual({
      kind: 'action',
      action: 'start',
    });
    for (const status of ['todo', 'in_progress', 'needs_fix'] as const)
      expect(move(report({ status }), 'status', col('submitted'))).toEqual({
        kind: 'action',
        action: 'submit',
      });
    expect(move(report({ status: 'submitted' }), 'status', col('needs_fix'))).toEqual({
      kind: 'action',
      action: 'reject',
    });
    expect(move(report(), 'status', col('not_required'))).toEqual({
      kind: 'action',
      action: 'not_required',
    });
  });

  it('по статусу: отказы — нет права, только уплата, сдача после оплаты, недопустимый переход', () => {
    expect(move(report(), 'status', col('in_progress'), actor({ changeStatus: false }))).toEqual({
      kind: 'refusal',
      text: 'Нет права менять статус',
    });
    expect(move(report({ act: 'pay' }), 'status', col('submitted'))).toEqual({
      kind: 'refusal',
      text: 'Это только оплата: отметьте её в меню «Отметить оплаченным»',
    });
    const unpaid = move(
      report({ amount: 100000 }),
      'status',
      col('submitted'),
      actor({}, { taxpay: true, payFirst: true }),
    );
    expect(unpaid).toEqual({
      kind: 'refusal',
      text: 'Сначала оплатите налог: к уплате 1\u00a0000\u00a0сом, оплачено 0\u00a0сом',
    });
    // v190: без суммы — «Сначала укажите сумму к уплате».
    expect(
      move(report(), 'status', col('submitted'), actor({}, { taxpay: true, payFirst: true })),
    ).toEqual({ kind: 'refusal', text: 'Сначала укажите сумму к уплате' });
    // Как в прототипе: у вида «Уплата» сначала «Это только оплата…», и только потом право.
    expect(
      move(report({ act: 'pay' }), 'status', col('submitted'), actor({ changeStatus: false })),
    ).toEqual({
      kind: 'refusal',
      text: 'Это только оплата: отметьте её в меню «Отметить оплаченным»',
    });
    expect(move(report({ status: 'in_progress' }), 'status', col('todo', 'К сдаче'))).toEqual({
      kind: 'refusal',
      text: 'Из «В работе» в «К сдаче» отчёт перевести нельзя',
    });
    expect(move(report({ status: 'submitted' }), 'status', col('todo', 'К сдаче'))).toEqual({
      kind: 'refusal',
      text: 'Из «Сдан» в «К сдаче» отчёт перевести нельзя: откат — в меню отчёта',
    });
    // Окончательно сданный «Не требуется» не отмечается.
    expect(
      move(
        report({ status: 'submitted', confirmedAt: '2026-10-20T10:00:00.000Z' }),
        'status',
        col('not_required', 'Не требуется'),
      ).kind,
    ).toBe('refusal');
  });

  it('по ответственному: право «Назначать отчёты», столбец работающего сотрудника; свой столбец — ничего', () => {
    const r = report({ responsible: { id: ME, shortName: 'Я' } } as Partial<ReportRow>);
    expect(move(r, 'responsible', col(OTHER.id, OTHER.shortName))).toEqual({
      kind: 'responsible',
      employeeId: OTHER.id,
    });
    expect(move(r, 'responsible', col(ME))).toEqual({ kind: 'none' });
    expect(move(r, 'responsible', col(OTHER.id), actor({ assign: false }))).toEqual({
      kind: 'refusal',
      text: 'Нужно право «Назначать отчёты контрагентам»',
    });
    for (const to of [col(''), col(OTHER.id)])
      expect(move(r, 'responsible', to, actor(), [ME])).toEqual({
        kind: 'refusal',
        text: 'Выберите столбец работающего сотрудника',
      });
    // Вид «Уплата» ответственного меняет: это не статус сдачи.
    expect(move(report({ act: 'pay' }), 'responsible', col(OTHER.id)).kind).toBe('responsible');
  });

  it('по остальным столбцам перенос ничего не меняет', () => {
    for (const key of ['cp', 'type', 'period', 'act', 'organ', 'paymentStatus', 'overdue'])
      expect(move(report(), key, col('x'))).toEqual({
        kind: 'refusal',
        text: 'Перетаскиванием меняются статус сдачи и ответственный. Срок и сумма — в меню отчёта',
      });
  });
});
