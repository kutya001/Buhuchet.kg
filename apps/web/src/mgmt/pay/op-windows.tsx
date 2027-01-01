'use client';

import type { ReactNode } from 'react';
import { usePayOpener } from './windows';

/** Окна «Выплатить зарплату», «Выплатить аванс», «Уплатили налог», карточка выплаты. */
export interface PayWindows {
  pay: () => void;
  advance: () => void;
  tax: () => void;
  outCard: (id: string) => void;
  dialogs: ReactNode;
}

/** Окна выплат для вкладки «Операции»: сами окна — у вкладки «Зарплата». */
export function usePayWindows(): PayWindows {
  const { api, create, dialogs } = usePayOpener();
  return {
    pay: () => void create.list('pay'),
    advance: () => void create.list('adv'),
    tax: () => api.open({ w: 'taxPick' }),
    outCard: (id) => api.open({ w: 'out', id }),
    dialogs,
  };
}
