'use client';

import { buttonClass, Hint, Icon } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { QueryGate } from '../look';
import { recurringQuery, useMgmtFresh } from './data';
import { RecurringRow } from './recurring-lists';
import { useMgmtOpen } from './windows';

/** Шаг «Повторяющиеся платежи» пошаговой настройки (прототип `maPartRec`): что уже есть и «Добавить». */
export function SetupRecurring() {
  const t = useT();
  const win = useMgmtOpen();
  // Мастер открывают и вне «Учёта»: список перечитывается после сохранения.
  useMgmtFresh();
  const query = useQuery(recurringQuery);
  return (
    <div data-setup-recurring="" className="flex flex-col gap-3">
      <Hint>{t('mar.rec.setup_text')}</Hint>
      <QueryGate query={query}>
        {(data) => (
          <>
            {data.items.length ? (
              <div>
                {data.items.map((r) => (
                  <RecurringRow key={r.id} row={r} onOpen={() => win.recurring({ id: r.id })} />
                ))}
              </div>
            ) : (
              <span className="text-[13px] text-faint">{t('mar.rec.setup_none')}</span>
            )}
            <div>
              <button
                type="button"
                data-setup-rec-add=""
                className={buttonClass('default', 'sm')}
                onClick={() => win.recurring({ pre: { dir: 'out' } })}
              >
                <Icon name="plus" size="sm" />
                {t('mar.rec.add')}
              </button>
            </div>
          </>
        )}
      </QueryGate>
      {win.dialogs}
    </div>
  );
}
