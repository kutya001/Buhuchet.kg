import type { AiProposalLine } from '@buhuchet/shared';
import { APP_PATH, tabHref } from '../shell/modules';

/** Адрес записи, которую меняла строка предложения (прототип `aiOpen`); null — карточка контрагента. */
export function aiRecordHref(open: NonNullable<AiProposalLine['open']>): string | null {
  switch (open.k) {
    case 'report':
      return `${tabHref('reports', 'all')}?report=${open.id}`;
    case 'task':
      return `${tabHref('tasks', 'mine')}?task=${open.id}`;
    // Записи Админки (П12): заявка, запрос поверх своего списка, вкладка справочника или публикаций.
    case 'lead':
      return `${tabHref('orgs', 'leads')}?lead=${open.id}`;
    case 'req':
      return `${tabHref('pdicts', 'requests')}?rq=${open.id}`;
    case 'nav':
      return `${APP_PATH}/${open.id}`;
    default:
      return null;
  }
}
