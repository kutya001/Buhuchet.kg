'use client';

import type { ButtonHTMLAttributes, MouseEvent } from 'react';
import { useToast, type ShowToast } from './toast';

/*
 * Недоступная кнопка с причиной по нажатию (аудит 06.12, Н-30; прототип — `data-why` у кнопки и
 * `toast(why)` по нажатию, ui/popups.js). Кнопка с атрибутом `disabled` нажатий не получает, а
 * подсказку `title` на телефоне не увидеть: человек жмёт и не понимает, почему ничего не происходит.
 * Здесь недоступная кнопка остаётся нажимаемой, выглядит недоступной (`aria-disabled`) и по нажатию
 * показывает причину уведомлением внизу экрана; основное действие при этом не выполняется.
 */

/** Классы недоступного вида для кнопки с `aria-disabled` (как у `disabled:` в `buttonClass`). */
export const REASON_OFF_CLASS =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:shadow-none';

/**
 * Нажатие кнопки с причиной: есть причина — показать её (замок, красным) и остановить действие,
 * нет — выполнить действие.
 */
export function reasonClick<E>(
  why: string | null | undefined,
  toast: ShowToast,
  action: ((event: E) => void) | undefined,
  event: E,
): void {
  if (why) {
    toast(why, { icon: 'lock', bad: true });
    return;
  }
  action?.(event);
}

export type ReasonButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> & {
  /** Почему кнопка недоступна; пусто — кнопка доступна. */
  why: string | null | undefined;
  /** Свой вид недоступной кнопки (ссылка — бледным текстом в `className`); по умолчанию — как у кнопки. */
  offClass?: string;
};

/** Кнопка, которая при `why` выглядит недоступной и по нажатию говорит причину. */
export function ReasonButton({
  why,
  title,
  className = '',
  offClass = REASON_OFF_CLASS,
  onClick,
  type = 'button',
  ...rest
}: ReasonButtonProps) {
  const toast = useToast();
  return (
    <button
      {...rest}
      type={type}
      className={`${className} ${offClass}`.trim()}
      aria-disabled={why ? true : undefined}
      title={why || title}
      onClick={(e: MouseEvent<HTMLButtonElement>) => reasonClick(why, toast, onClick, e)}
    />
  );
}
