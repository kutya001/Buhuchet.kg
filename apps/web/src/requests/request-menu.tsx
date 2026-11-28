'use client';

import type { RequestKind } from '@buhuchet/domain';
import { MenuItems, Popover, type MenuItem, type PopoverProps } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { usePathname } from 'next/navigation';
import { useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import { requestWhereOf, topWindowTitle } from './request-look';
import { myRequestCountsQuery } from './requests-data';
import { openDictPick, openMyRequests, openRequestForm } from './requests-store';

/**
 * «Где» сейчас: экран, вкладка и открытое окно (прототип `reqWhere` — в момент выбора пункта меню);
 * `window: false` — без окна (окно справочника закрывается перед формой, как в прототипе).
 */
export function useRequestWhere() {
  const t = useT();
  const pathname = usePathname();
  const { access } = useShell();
  return (o: { window?: boolean } = {}) =>
    requestWhereOf(t, {
      pathname,
      access,
      windowTitle: o.window === false ? null : topWindowTitle(),
      userAgent: navigator.userAgent,
      width: window.innerWidth,
      height: window.innerHeight,
      now: new Date(),
    });
}

/**
 * Меню «Написать администратору» (доработки 28.11.2026: запросы пользователей, блок 2, пункт 1;
 * прототип `reqMenu`): «Задать вопрос», «Сообщить об ошибке», «Опечатка», «Попросить добавить в
 * справочник» и — кроме окна «Мои запросы» — «Мои запросы» с числом непрочитанных ответов.
 */
export function RequestMenu({
  trigger,
  mine = true,
  placement = 'bottom-end',
}: {
  trigger: PopoverProps['trigger'];
  mine?: boolean;
  placement?: PopoverProps['placement'];
}) {
  const t = useT();
  const where = useRequestWhere();
  const counts = useQuery(myRequestCountsQuery);
  const unread = counts.data?.unread ?? 0;
  const items: MenuItem[] = [
    { id: 'q', label: t('rq.menu.q'), icon: 'help' },
    { id: 'bug', label: t('rq.menu.bug'), icon: 'alert' },
    { id: 'typo', label: t('rq.menu.typo'), icon: 'edit' },
    { id: 'dict', label: t('rq.menu.dict'), icon: 'plus' },
    ...(mine
      ? [
          {
            id: 'mine',
            label: unread ? t('rq.menu.mine_n', { n: unread }) : t('rq.menu.mine'),
            icon: 'list',
            sep: true,
          } satisfies MenuItem,
        ]
      : []),
  ];
  const pick = (id: string) => {
    if (id === 'mine') return openMyRequests();
    const here = where();
    if (id === 'dict') return openDictPick(here);
    openRequestForm(id as RequestKind, { where: here });
  };
  return (
    <Popover trigger={trigger} label={t('rq.btn')} role="menu" placement={placement}>
      {(close) => (
        <div data-rq-menu="" className="flex min-w-[240px] flex-col p-1">
          <MenuItems
            items={items}
            onSelect={(id) => {
              close();
              pick(id);
            }}
          />
        </div>
      )}
    </Popover>
  );
}

/** «Попросить добавить» (выбор справочника с «Где») и «Мои запросы» — для «+ Добавить» и кнопок экранов. */
export function useRequestOpeners(): { request: () => void; mine: () => void } {
  const where = useRequestWhere();
  return { request: () => openDictPick(where()), mine: () => openMyRequests() };
}
