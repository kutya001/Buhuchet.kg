'use client';

import { monthLabel } from '@buhuchet/domain';
import { Icon } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { tabHref } from '../../shell/modules';
import { useClosingActions } from './close-actions';
import { closingSummaryQuery } from './close-data';
import { conditionTitle, low } from './close-texts';

/**
 * Строка «Закрыть декабрь 2026: готово 3 из 7» внизу «Главного» (прототип v229 mgmt-main.js `.ma-step1`): что осталось
 * первым; нажатие открывает документ месяца, а если его ещё нет — создаёт (без права закрывать — вкладка «Закрытие
 * месяца»). Данные берёт сама, пока их нет — строки нет.
 */
export function CloseStep() {
  const t = useT();
  const router = useRouter();
  const { access } = useShell();
  const closing = useClosingActions();
  const { data: s } = useQuery(closingSummaryQuery);
  if (!s) return null;
  const next = s.conditions.find((c) => !c.warning && !c.ok);
  const open = () => {
    if (s.closingId) closing.openDoc(s.closingId);
    else if (access.can('maClose')) closing.create();
    else router.push(tabHref('ma', 'close'));
  };
  return (
    <>
      <button
        type="button"
        data-close-step=""
        onClick={open}
        className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3 text-left text-ink hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span
          className={`flex h-8 w-8 flex-none items-center justify-center rounded-lg ${next ? 'bg-warn-bg text-warn' : 'bg-ok-bg text-ok'}`}
        >
          <Icon name={next ? 'list' : 'ok'} />
        </span>
        <span className="min-w-0 grow">
          <b className="block text-[13.5px]">
            {t('mac.step', {
              month: monthLabel(s.month),
              n: s.progress.done,
              total: s.progress.total,
            })}
          </b>
          {next ? (
            <span className="text-[12px] text-muted">
              {t('mac.step_left', { text: low(conditionTitle(t, next)) })}
            </span>
          ) : null}
        </span>
        <Icon name="right" size="sm" />
      </button>
      {closing.dialogs}
    </>
  );
}
