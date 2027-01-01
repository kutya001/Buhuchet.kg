import { FirmRefusedError, PayrollError, type AiCaller, type FirmAccountInfo } from '@buhuchet/db';
import { formatSomWithUnit, MONEY_AMOUNT_MAX, type Tyiyn } from '@buhuchet/domain';
import { z } from 'zod';
import type { ApiDeps } from '../../../../deps';
import { apiFail } from '../../../../errors';
import { lineRefusal } from '../../proposals';
import { refusalOf } from '../../run-tool';
import type { AiToolContext, Tr } from '../../tool';
import { nameCore } from '../find-contractor';
import { aiText, sameName } from '../propose-common';

/*
 * «Учёт» через ИИ (доработки 01.01.2027, П14; прототип v229 modules/mgmt-ai.js). ИИ видит и делает не больше,
 * чем сам сотрудник; все числа считает платформа; деньги и зарплата ждут кнопку и в режиме «Делать сразу».
 */

export const som = (v: Tyiyn): string => formatSomWithUnit(v);

/** Сумма от ИИ — в сомах с тыйынами, внутри — тыйыны. */
export const somArg = (what: string, min = 0.01) =>
  z
    .number()
    .min(min)
    .max(MONEY_AMOUNT_MAX / 100)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Не больше двух знаков')
    .describe(`${what}, в сомах`);
export const tyiynOf = (v: number): Tyiyn => Math.round(v * 100);

export const accountArg = aiText(200)
  .min(1)
  .describe('Счёт фирмы: название, «Наличные» или «У владельца». Не назван — первый счёт фирмы');

/** Отказы слоя данных «Учёта» — ответом API с понятным текстом: дальше их читает `lineRefusal`. */
export async function inBooks<T>(t: Tr, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof FirmRefusedError || e instanceof PayrollError) {
      return apiFail(e.status, e.code, t(`err.${e.code}`, { ...e.params }));
    }
    throw e;
  }
}

/** Отказ словами вместо исключения: почему записать нельзя. */
export async function whyNot(t: Tr, fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await inBooks(t, fn);
    return null;
  } catch (e) {
    return (await lineRefusal(e, t)).why;
  }
}

/** Одно название: без формы собственности, кавычек и регистра. */
export const sameFirm = (a: string, b: string) => sameName(nameCore(a), nameCore(b));

/** Счёт по названию; не назван — первый. Неизвестный — причина со списком. */
export function accountOf(
  accounts: readonly Pick<FirmAccountInfo, 'key' | 'name'>[],
  name: string | undefined,
  t: Tr,
): { key: string; name: string } | string {
  if (!name) return accounts[0]!;
  const same = accounts.filter((a) => sameName(a.name, name));
  const found = same.length
    ? same
    : accounts.filter((a) => a.name.toLowerCase().includes(name.toLowerCase()));
  return found.length === 1
    ? found[0]!
    : t('ai.ma.no_account', { счёт: name, список: accounts.map((a) => a.name).join(', ') });
}

/** Открыта ли ИИ этого сотрудника зарплата фирмы: раздел, право и функция. */
export const payOpen = async (ctx: Pick<AiToolContext, 'deps' | 'caller' | 't'>) =>
  !(await refusalOf(ctx.deps, ctx.caller, { who: 'staff', section: 'ma_p' }, ctx.t));

/** Открыто ли ИИ действие «Учёта». */
export const actOpen = async (
  deps: ApiDeps,
  caller: AiCaller,
  act: 'ma_ok' | 'ma_out',
  t: Tr,
): Promise<boolean> => !(await refusalOf(deps, caller, { who: 'staff', section: 'ma_p', act }, t));

export const maLink = (ctx: AiToolContext, tab: 'main' | 'cal' | 'debt' | 'rep' | 'pay') => [
  { label: ctx.t(`ai.ma.link.${tab}`), url: ctx.link(`/app/ma/${tab}`) },
];
