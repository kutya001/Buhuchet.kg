import { isMineOf, OPEN_REPORT_STATUSES, reportHasAmount, reportWaiting } from '@buhuchet/domain';
import type { IconName } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import { payFirstWhy, reportReceivable } from '../money/report-money';
import {
  confirmRefusal,
  reportFacts,
  shutActionWhy,
  type ReportActor,
  type ReportMenuRow,
} from './report-menu';

/*
 * Шаги отчёта (доработки 05.12.2026, ТЗ П1–П5; прототип v195 modules/report-card.js, `repSteps`):
 * «Сумма» → «Деньги от контрагента» → «Оплата» → «Сдача» → «Подтверждение» — сделан ли шаг и кнопка,
 * пока он не сделан. Одни правила для кнопок карточки (денежные — в плитках сумм, сдача и подтверждение —
 * в строке под заголовком) и для быстрых кнопок списка: в списке кнопка видна, только когда действие
 * можно сделать сейчас.
 */

export type ReportStepKey = 'sum' | 'got' | 'pay' | 'sub' | 'conf';
export type ReportStepAction = 'amount' | 'receive' | 'pay' | 'submit' | 'confirm';

export interface ReportStepButton {
  action: ReportStepAction;
  /** Подпись в карточке («Указать сумму»). */
  label: string;
  /** Подпись быстрой кнопки списка («Указать»). */
  quick: string;
  icon: IconName;
  /** Почему нельзя сейчас; пусто — можно. */
  why: string;
}

export interface ReportStep {
  key: ReportStepKey;
  done: boolean;
  button: ReportStepButton | null;
  /** «На исправление» рядом с «Подтвердить» (прототип `b2`). */
  fix: boolean;
}

/**
 * Деньги карточки: «Принять деньги» и «Отметить оплаченным» по ответу сервера (право «Учёт денег» и
 * область «Финансовые операции»). В списке их нет — тогда по праву и области вошедшего (`listMoney`).
 */
export interface ReportStepMoney {
  canReceive: boolean;
  canPay: boolean;
}

/**
 * Контрагент отчёта — в области «Финансовых операций» вошедшего: «Все контрагенты» или он
 * ответственный (как `canSeeContractor(…, 'fin', …)` сервера).
 */
export function finScopeOpen(actor: ReportActor, r: ReportMenuRow): boolean {
  return (
    actor.finAll ||
    (!!actor.employeeId &&
      isMineOf(
        { employeeId: actor.employeeId, actingFor: actor.actingFor },
        r.contractor.responsibleId,
      ))
  );
}

/**
 * Деньги строки списка (доработки 05.12.2026, П4: кнопка видна, только когда действие можно сделать
 * сейчас): «Учёт денег», просмотр «Финансовых операций» и их область — как `canPay` карточки.
 */
export function listMoney(actor: ReportActor, r: ReportMenuRow): boolean {
  return actor.can.money && actor.can.finView && finScopeOpen(actor, r);
}

export function reportSteps(
  t: Translate,
  r: ReportMenuRow,
  actor: ReportActor,
  money?: ReportStepMoney | null,
): ReportStep[] {
  const na = r.status === 'not_required';
  // Прежняя версия и «Не требуется» — шагов не делают (прототип `off`); у архивного шаги остаются: его налог
  // ещё можно принять и оплатить (версия 223, П1).
  const off = !!r.superseded || na;
  const nos = r.amount === null;
  const sum = r.amount ?? 0;
  const zero = r.amount === 0;
  const has = reportHasAmount(r.act);
  // Оплату закрыл владелец (версия 229, Р3): сумма, деньги и оплата больше не нужны.
  const closed = !!r.closedPay;
  const noSum = t('report.pay_first.no_sum');
  const moneyNo = t('report.act.money_no');
  const steps: ReportStep[] = [];
  if (has)
    steps.push({
      key: 'sum',
      done: !nos || closed,
      fix: false,
      button:
        nos && !off && !closed
          ? {
              action: 'amount',
              label: t('report.act.amount'),
              quick: t('report.step.amount_q'),
              icon: 'coins',
              why: actor.can.changeSum
                ? shutActionWhy('amount', r, actor)
                : t('report.act.amount_no'),
            }
          : null,
    });
  if (actor.taxpay && has) {
    const got = zero || na || (sum > 0 && r.received + r.selfPaid >= sum);
    const receiveRight = money ? money.canReceive : listMoney(actor, r);
    // Прототип canRecv: есть что принимать и отчёт ещё ждёт оплаты.
    const canReceive = receiveRight && reportReceivable(r) && !off;
    steps.push({
      key: 'got',
      done: (got && !nos) || closed,
      fix: false,
      button:
        !off && !closed && !got && !(sum > 0 && r.paid >= sum)
          ? {
              action: 'receive',
              label: t('report.receive.short'),
              quick: t('report.receive.short'),
              icon: 'download',
              why: nos
                ? noSum
                : canReceive
                  ? ''
                  : receiveRight
                    ? t('report.step.receive_no')
                    : moneyNo,
            }
          : null,
    });
    const paid = zero || na || (sum > 0 && r.paid >= sum);
    const payRight = money ? money.canPay : listMoney(actor, r);
    steps.push({
      key: 'pay',
      done: (paid && !nos) || closed,
      fix: false,
      button:
        !off && !closed && !paid
          ? {
              action: 'pay',
              label: t('report.step.pay'),
              quick: t('report.step.pay'),
              icon: 'wallet',
              why: nos ? noSum : payRight ? '' : moneyNo,
            }
          : null,
    });
  }
  if (r.act === 'pay') return steps;
  steps.push({
    key: 'sub',
    done: r.status === 'submitted',
    fix: false,
    button:
      OPEN_REPORT_STATUSES.has(r.status) && !off
        ? {
            action: 'submit',
            label: t('report.step.submit'),
            quick: t('report.step.submit'),
            icon: 'send',
            why: actor.can.changeStatus
              ? shutActionWhy('submit', r, actor) ||
                payFirstWhy(t, r, actor.taxpay && actor.payFirst)
              : t('report.menu.no_status'),
          }
        : null,
  });
  if (actor.confirmOn) {
    const waiting = reportWaiting(reportFacts(r), true);
    const ok = r.status === 'submitted' && r.confirmedAt !== null;
    const refusal = waiting ? confirmRefusal(r, actor) : null;
    const why = refusal ? t(`err.${refusal}`) : '';
    const right = actor.can.repConfirm;
    steps.push({
      key: 'conf',
      done: ok,
      fix: !off && right && waiting && !why,
      button:
        !off && right && !ok
          ? {
              action: 'confirm',
              label: t('report.act.confirm'),
              quick: t('report.act.confirm'),
              icon: 'check',
              why: waiting ? why : t('report.step.submit_first'),
            }
          : null,
    });
  }
  return steps;
}

/** Шаг по ключу. */
export const stepOf = (steps: readonly ReportStep[], key: ReportStepKey) =>
  steps.find((s) => s.key === key) ?? null;

/**
 * Выделение в карточке (прототип `hi`, `first`): основная — у первого шага, который можно сделать
 * сейчас; причина неактивной кнопки — только у первого несделанного шага.
 */
export function stepFocus(steps: readonly ReportStep[]): {
  cta: ReportStepKey | null;
  first: ReportStepKey | null;
} {
  return {
    cta: steps.find((s) => s.button && !s.button.why)?.key ?? null,
    first: steps.find((s) => !s.done)?.key ?? null,
  };
}

/** Быстрая кнопка ячейки списка (прототип `repQA`): только когда действие можно сделать сейчас. */
export function quickStep(steps: readonly ReportStep[], key: ReportStepKey) {
  const s = stepOf(steps, key);
  return s?.button && !s.button.why ? s.button : null;
}

/** Быстрая кнопка короткой карточки телефона (прототип `repQA1`): первый шаг, который можно сделать. */
export const firstQuickStep = (steps: readonly ReportStep[]) =>
  steps.find((s) => s.button && !s.button.why)?.button ?? null;
