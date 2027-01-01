'use client';

import type { FirmMoveKind, IsoDate } from '@buhuchet/domain';

/** Чем заполнить окно «Платёж в календарь» из операции («Повторять в календаре»). */
export interface RecurringPreset {
  dir: 'in' | 'out';
  amount: number;
  categoryId?: string;
  moveKind?: FirmMoveKind;
  supplierId?: string | null;
  account?: string;
  date?: IsoDate;
  note?: string;
  /** Запись, которую повторяют. */
  linkKind?: 'expense' | 'move';
  linkId?: string;
}

/** Место окна «Платёж в календарь»: само окно — у вкладки «Платёжный календарь» (поток 4). */
export function RecurringDialog(_props: {
  open: boolean;
  onClose: () => void;
  id?: string;
  pre?: RecurringPreset;
}) {
  return null;
}
