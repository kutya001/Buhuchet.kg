import type { AiProposalLine } from '@buhuchet/shared';
import { tabHref } from '../shell/modules';

/** Адрес записи, которую меняла строка предложения (прототип `aiOpen`); null — карточка контрагента. */
export function aiRecordHref(open: NonNullable<AiProposalLine['open']>): string | null {
  switch (open.k) {
    case 'report':
      return `${tabHref('reports', 'all')}?report=${open.id}`;
    case 'task':
      return `${tabHref('tasks', 'mine')}?task=${open.id}`;
    default:
      return null;
  }
}
