import { useSyncExternalStore } from 'react';

/** Что открыть в окне «Закрыть прошлые отчёты» (прототип `rpDlg`). */
export interface PastReportsOpen {
  /** Отмеченный месяц отчётов, ГГГГ-ММ («По месяцам»). */
  month?: string;
  /** Месяц срока сдачи («Закрытие месяца»): отмечаются месяцы отчётов с этим сроком. */
  dueMonth?: string;
  /** Сразу «Отменить закрытие». */
  undo?: boolean;
  /** Только эти отчёты: «Отменить» в сообщении и в карточке отчёта. */
  ids?: readonly string[];
}
export interface PastReportsRequest extends PastReportsOpen {
  open: boolean;
  n: number;
}

/*
 * Окно открывают вкладки «Просрочено» и «По месяцам», документ закрытия месяца, карточка отчёта и его меню, а
 * рисует его одно место — оболочка, отдельной частью скрипта (`lazy-windows.tsx`).
 */
let now: PastReportsRequest | null = null;
const listeners = new Set<() => void>();
const set = (next: PastReportsRequest | null) => {
  now = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function openPastReports(o: PastReportsOpen = {}): void {
  set({ ...o, open: true, n: (now?.n ?? 0) + 1 });
}

export function closePastReports(): void {
  if (now?.open) set({ ...now, open: false });
}

export function usePastReportsRequest(): PastReportsRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => null,
  );
}
