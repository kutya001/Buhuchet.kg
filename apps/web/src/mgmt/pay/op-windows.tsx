'use client';

import type { ReactNode } from 'react';

/** Окна «Выплатить зарплату», «Выплатить аванс», «Уплатили налог», карточка выплаты. */
export interface PayWindows {
  pay: () => void;
  advance: () => void;
  tax: () => void;
  outCard: (id: string) => void;
  dialogs: ReactNode;
}

const nothing = () => undefined;

/** Место окон выплат: сами окна — у вкладки «Зарплата» (поток 2). */
export function usePayWindows(): PayWindows {
  return { pay: nothing, advance: nothing, tax: nothing, outCard: nothing, dialogs: null };
}
