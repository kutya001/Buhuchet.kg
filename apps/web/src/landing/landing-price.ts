import type { LandingDicts } from '@buhuchet/api/web';
import { formatSom, pluralForm, subscriptionDiscounted } from '@buhuchet/domain';
import pics from './landing-pics.json';
import type { Translate } from '../l10n/translate';

/*
 * Цена на лендинге (доработки 22.12.2026, П3; прототип v215 landPrice и landFxPrice): за клиента в месяц,
 * скидки за срок и первый месяц — из действующих «Цен и реквизитов» платформы; в текстах и на рисунках чисел
 * вручную нет.
 */

export type LandingPrices = LandingDicts['prices'];

/** Сумма без копеек, если их нет: «100», «47,50». */
const som = (tyiyn: number) => formatSom(Math.round(tyiyn), 'auto');
/** Сумма в целых сомах — в подсчёте на свою фирму. */
export const wholeSom = (tyiyn: number) => formatSom(Math.round(tyiyn / 100) * 100, 'auto');

export interface LandingPriceView {
  /** Подстановки текстов `land.p5.*`, `land.price.*`, `land.faq.*`. */
  vars: Record<string, string | number>;
  /** Скидка первого месяца, %; 0 — её нет, и на странице о ней ничего не сказано. */
  first: number;
  price: string;
  firstPrice: string;
  /** Сроки оплаты: цена за клиента в месяц и сколько из 20 монет столбика осталось. */
  plans: {
    name: string;
    months: number;
    discount: number;
    seat: number;
    price: string;
    coins: number;
  }[];
  /** С какого числа клиентов начинается подсчёт. */
  example: number;
}

export function landingPriceView(p: LandingPrices, t: Translate): LandingPriceView {
  const plans = p.plans.map((k) => {
    const seat = subscriptionDiscounted(p.seat, k.discount);
    return {
      ...k,
      seat,
      price: som(seat),
      coins: Math.max(1, Math.round((20 * (100 - k.discount)) / 100)),
    };
  });
  const price = som(p.seat);
  const firstPrice = som(subscriptionDiscounted(p.seat, p.first));
  const example = Math.round(p.step * 2.5);
  return {
    vars: {
      цена: price,
      шаг: p.step,
      первый: p.first,
      первая: firstPrice,
      [pics.firstMonthKey]:
        p.first === 50 ? t('land.price.half') : t('land.price.off', { скидка: p.first }),
      скидка: Math.max(0, ...p.plans.map((k) => k.discount)),
      пример: example,
      пакет: p.step * 3,
    },
    first: p.first,
    price,
    firstPrice,
    plans,
    example,
  };
}

export interface LandingCalc {
  /** Место в пакетах: клиенты считаются пакетами по шагу. */
  pack: number;
  /** Сумма в месяц и сразу за весь срок, тыйыны. */
  monthly: number;
  total: number;
  /** Экономия за срок против оплаты по месяцу, тыйыны; 0 — экономии нет. */
  saved: number;
  months: number;
}

/** Подсчёт на свою фирму: выбранный срок и число клиентов. */
export function landingCalc(p: LandingPrices, plan: number, clients: number): LandingCalc | null {
  const k = p.plans[plan];
  if (!k) return null;
  const pack = Math.ceil(clients / p.step) * p.step;
  const seat = subscriptionDiscounted(p.seat, k.discount);
  return {
    pack,
    monthly: pack * seat,
    total: pack * seat * k.months,
    saved: k.months > 1 ? pack * (p.seat - seat) * k.months : 0,
    months: k.months,
  };
}

/** «3 месяца». */
export const monthsText = (n: number, t: Translate) =>
  t(`land.months.${pluralForm(n)}` as const, { n });

/** «25 клиентов», «1 клиента» — для программы экранного чтения. */
export const clientsText = (n: number, t: Translate) =>
  t(pluralForm(n) === 'one' ? 'land.clients.one' : 'land.clients.many', { n });
