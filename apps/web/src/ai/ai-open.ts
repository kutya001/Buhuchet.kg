import type { AiProposalLine } from '@buhuchet/shared';
import { openContractorCard } from '../contractors/card-store';
import { tabHref } from '../shell/modules';

/** Что открывает строка предложения или журнала ИИ (прототип `aiOpen`): адрес или карточка поверх экрана. */
export function openAiRecord(
  open: NonNullable<AiProposalLine['open']>,
  go: (href: string) => void,
) {
  switch (open.k) {
    case 'report':
      return go(`${tabHref('reports', 'all')}?report=${open.id}`);
    case 'task':
      return go(`${tabHref('tasks', 'mine')}?task=${open.id}`);
    case 'cp_kpi':
      return openContractorCard({ id: open.id }, 'kpi');
    case 'cp_hist':
      return openContractorCard({ id: open.id }, 'hist');
  }
}
