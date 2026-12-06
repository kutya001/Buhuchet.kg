'use client';

import { useRef } from 'react';
import { buttonClass } from './button';
import { inputClass } from './form';
import { Icon } from './icon';
import type { IconName } from './icons';

/*
 * Общие части окон денег (аудит 06.12, Н-5): нижняя строка «Отмена» + кнопка действия и выбор файлов.
 * Раньше каждое окно держало свою копию, и исправление в одной забывали в другой.
 */

/**
 * Запуск действия кнопки не больше одного за раз: пока обещание прошлого запуска не выполнилось
 * (или кнопка `busy`), повторный вызов ничего не делает. Возвращает, был ли запуск.
 */
export function runOnce(
  running: { current: boolean },
  busy: boolean,
  onOk: () => unknown,
): boolean {
  if (running.current || busy) return false;
  const done = onOk();
  if (done instanceof Promise) {
    running.current = true;
    const release = () => {
      running.current = false;
    };
    // Ошибку сохранения показывает само окно: здесь только снимаем блокировку.
    done.then(release, release);
  }
  return true;
}

/**
 * Нижняя строка формы: «Отмена» и кнопка действия (красная у опасного). Защита от двойного нажатия —
 * своя, на `useRef`: пока обещание `onOk` не выполнилось, повторное нажатие ничего не делает, даже
 * если кнопка ещё не успела стать недоступной (`busy` приходит со следующей отрисовкой).
 */
export function FormFooter({
  cancel,
  label,
  icon,
  busy,
  danger = false,
  okAttr,
  onClose,
  onOk,
}: {
  cancel: string;
  label: string;
  icon?: IconName;
  busy: boolean;
  danger?: boolean;
  /** Атрибут кнопки действия для тестов, например `data-money-ok`. */
  okAttr?: `data-${string}`;
  onClose: () => void;
  onOk: () => unknown;
}) {
  const running = useRef(false);
  const ok = () => runOnce(running, busy, onOk);
  return (
    <>
      <button type="button" className={buttonClass('ghost')} onClick={onClose}>
        {cancel}
      </button>
      <button
        type="button"
        {...(okAttr ? { [okAttr]: '' } : {})}
        className={buttonClass(danger ? 'danger' : 'cta')}
        disabled={busy}
        aria-busy={busy}
        onClick={ok}
      >
        {icon ? <Icon name={icon} size="sm" /> : null}
        {label}
      </button>
    </>
  );
}

/** Выбор нескольких файлов в поле формы (`control` — от `Field`). */
export function FilesPickInput({
  control,
  onPick,
  attr,
}: {
  control: object;
  onPick: (files: File[]) => void;
  /** Атрибут поля для тестов, например `data-money-files`. */
  attr?: `data-${string}`;
}) {
  return (
    <input
      {...control}
      {...(attr ? { [attr]: '' } : {})}
      type="file"
      multiple
      className={inputClass({ file: true })}
      onChange={(e) => onPick([...(e.target.files ?? [])])}
    />
  );
}
