'use client';

import { bellCountText, Icon, iconButtonClass } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent } from 'react';
import { useT } from '../l10n/provider';
import { dropAddressParam, linkedRecordId } from '../record-link';
import { useShell } from '../shell/context';
import { MyRequestsDialog } from './my-requests';
import { AdminRequestCardWindow, OrgRequestCard } from './request-card';
import { DictPickDialog, RequestFormDialog } from './request-form';
import { RequestMenu } from './request-menu';
import { myRequestCountsQuery } from './requests-data';
import {
  closeRequestWindow,
  openRequestCard,
  openRequestForm,
  useRequestsState,
} from './requests-store';

/**
 * Окна запросов поверх любого экрана (организации и Админки): выбор справочника, форма, «Мои запросы»
 * и карточка. Ссылка из Telegram и строка колокольчика — `?rq=<номер>`: карточка открывается, номер
 * уходит из адреса (обновление страницы и «Назад» её заново не открывают).
 */
export function RequestsHost() {
  const s = useRequestsState();
  const { access } = useShell();
  const rq = useSearchParams().get('rq');
  const openLinked = useEffectEvent((value: string) => {
    dropAddressParam('rq');
    const id = linkedRecordId(value);
    if (id) openRequestCard(id);
  });
  useEffect(() => {
    if (rq) openLinked(rq);
  }, [rq]);
  const pickWhere = s.pick?.data.where ?? null;
  return (
    <>
      {s.mine ? (
        <MyRequestsDialog
          key={`rq-mine-${s.mine.n}`}
          open={s.mine.open}
          onClose={() => closeRequestWindow('mine')}
          plate={s.mine.data.plate}
        />
      ) : null}
      {s.pick ? (
        <DictPickDialog
          key={`rq-pick-${s.pick.n}`}
          open={s.pick.open}
          onClose={() => closeRequestWindow('pick')}
          onPick={(formId) => {
            closeRequestWindow('pick');
            openRequestForm('dict', { formId, where: pickWhere });
          }}
        />
      ) : null}
      {s.form ? (
        <RequestFormDialog
          key={`rq-form-${s.form.n}`}
          open={s.form.open}
          onClose={() => closeRequestWindow('form')}
          kind={s.form.data.kind}
          pre={s.form.data.pre}
          where={s.form.data.pre.where ?? null}
        />
      ) : null}
      {s.card ? (
        access.admin ? (
          <AdminRequestCardWindow
            key={`rq-card-${s.card.n}`}
            id={s.card.data.id}
            open={s.card.open}
            onClose={() => closeRequestWindow('card')}
          />
        ) : (
          <OrgRequestCard
            key={`rq-card-${s.card.n}`}
            id={s.card.data.id}
            open={s.card.open}
            onClose={() => closeRequestWindow('card')}
          />
        )
      ) : null}
    </>
  );
}

/**
 * Кнопка «Написать администратору» рядом с колокольчиком (доработки 28.11.2026: запросы пользователей,
 * блок 2, п. 1; прототип v169 `#reqb`, `reqPaint`): меню видов запроса и «Мои запросы», красное число —
 * непрочитанные ответы администратора. У Админки кнопки нет.
 */
export function RequestsButton() {
  const t = useT();
  const counts = useQuery(myRequestCountsQuery);
  const unread = counts.data?.unread ?? 0;
  const label = unread ? t('rq.btn.unread', { n: unread }) : t('rq.btn');
  return (
    <RequestMenu
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          data-rq-button=""
          data-unread={unread}
          className={`${iconButtonClass()} relative max-md:-mx-0.5 max-md:-my-1.5 max-md:h-11 max-md:w-11`}
          aria-label={label}
          title={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
        >
          <Icon name="msg" />
          {unread ? (
            <span
              data-rq-count=""
              className="pointer-events-none absolute -top-[3px] -right-[5px] min-w-[17px] rounded-full bg-danger-btn px-1 text-center text-[10px] leading-4 font-[650] text-on-accent tabular-nums shadow-[0_0_0_2px_var(--color-pane)]"
            >
              {bellCountText(unread)}
            </span>
          ) : null}
        </button>
      )}
    />
  );
}
