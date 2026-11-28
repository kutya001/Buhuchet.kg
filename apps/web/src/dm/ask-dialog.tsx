'use client';

import type { ReactNode } from 'react';
import { useRequestWhere } from '../requests/request-menu';
import { openRequestForm } from '../requests/requests-store';

/**
 * «Попросить шаблон» (доработки 20.11.2026: Витрина данных, блок 3, пункт 4; с доработок 28.11.2026 —
 * прототип v169 `dmAskDlg`): форма запроса администратору «Попросить добавить в справочник» со
 * справочником «Отчёты витрины данных»; ответ — в «Моих запросах». Окна рисует оболочка (`RequestsHost`).
 */
export function useDmAsk(): { open: () => void; dialog: ReactNode } {
  const where = useRequestWhere();
  return {
    open: () => openRequestForm('dict', { formId: 'dm', where: where() }),
    dialog: null,
  };
}
