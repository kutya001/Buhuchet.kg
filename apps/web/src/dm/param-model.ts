import { dmParamValue, type IsoDate } from '@buhuchet/domain';
import type { DmParam } from '@buhuchet/shared';

/*
 * Параметры шаблона «Витрины данных» в форме (прототип v155 `dmPar`, `dmParRead`, `dmParHtml`): значения
 * по умолчанию, проверка перед «Показать», что уходит в запрос. Отдельно от `out-model.ts`, чтобы
 * страница дашборда по ссылке без входа (`/d/<адрес>`) не тянула код программы.
 */

/** Значения параметров: код → значение строкой; пусто — не задан. */
export type DmParamValues = Record<string, string>;

/**
 * Параметры шаблона для формы (прототип `dmPar`): запомненное значение пользователя, иначе значение по
 * умолчанию на «сегодня» по Бишкеку (его считает сервер — `value` параметра). Пустое запомненное — тоже
 * значение по умолчанию: прототип запоминает пустое поле как `null` (`dmParRead`).
 */
export function outParamsOf(
  params: readonly DmParam[],
  saved: Readonly<Record<string, unknown>> | null,
): DmParamValues {
  const out: DmParamValues = {};
  for (const p of params) {
    const v = saved?.[p.code];
    out[p.code] = typeof v === 'string' && v !== '' ? v : (p.value ?? '');
  }
  return out;
}

/** Выбор «Год»: текущий и четыре прошлых, запомненный год вне них — тоже в списке, первым. */
export function outYearOptions(today: IsoDate, value: string): string[] {
  const years = outYears(today);
  return value && !years.includes(value) ? [value, ...years] : years;
}

/** Почему параметр не принят (ключи словаря `dm.par.err.*`). */
export type DmParamProblem = 'required' | 'type' | 'date_order' | 'month_order';

/**
 * Проверка параметров перед «Показать» (прототип `dmParRead`): обязательный — «Укажите значение»,
 * значение не того типа — «Неверное значение»; «По дату» раньше «С даты» и «Месяц раньше начального» —
 * у второго поля. Ответ — ошибки по кодам параметров; пусто — можно запускать.
 */
export function outParamProblems(
  params: readonly DmParam[],
  values: Readonly<DmParamValues>,
): Record<string, DmParamProblem> {
  const out: Record<string, DmParamProblem> = {};
  for (const p of params) {
    const v = (values[p.code] ?? '').trim();
    if (!v) {
      if (p.required) out[p.code] = 'required';
      continue;
    }
    if (dmParamValue(p.type, values[p.code] ?? '') === null) out[p.code] = 'type';
  }
  if (Object.keys(out).length) return out;
  const v = (code: string) => (values[code] ?? '').trim();
  const has = (code: string) => params.some((p) => p.code === code);
  if (has('date_from') && has('date_to') && v('date_from') && v('date_to')) {
    if (v('date_from') > v('date_to')) out.date_to = 'date_order';
  }
  if (has('month_from') && has('month_to') && v('month_from') && v('month_to')) {
    if (v('month_from') > v('month_to')) out.month_to = 'month_order';
  }
  return out;
}

/**
 * Параметры для «Показать» (прототип `dmParRead`: `v || null`): пустое поле уходит пустым — у
 * необязательного параметра это «все», а не значение по умолчанию.
 */
export function outParamsToSend(
  params: readonly DmParam[],
  values: Readonly<DmParamValues>,
): Record<string, string | null> {
  return Object.fromEntries(
    params.map((p) => {
      const v = (values[p.code] ?? '').trim();
      return [p.code, v === '' ? null : v];
    }),
  );
}

/** Годы выбора параметра «Год» (прототип `dmParHtml`): текущий и четыре прошлых. */
export function outYears(today: IsoDate): string[] {
  const y = Number(today.slice(0, 4));
  return [0, 1, 2, 3, 4].map((i) => String(y - i));
}
