'use client';

import { REQUEST_LIMITS } from '@buhuchet/domain';
import { bellCountText, GridErrorReportContext, Icon, iconButtonClass } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent, type ReactNode } from 'react';
import { useT } from '../l10n/provider';
import { dropAddressParam, linkedRecordId } from '../record-link';
import { useShell } from '../shell/context';
import { MyRequestsDialog } from './my-requests';
import { AdminRequestCardWindow, OrgRequestCard } from './request-card';
import { DictPickDialog, RequestFormDialog } from './request-form';
import { rememberSelection, RequestMenu, selectedText, useRequestWhere } from './request-menu';
import { myRequestCountsQuery } from './requests-data';
import {
  closeRequestWindow,
  openMyRequests,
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
  const link = useSearchParams();
  const rq = link.get('rq');
  const openLinked = useEffectEvent((value: string) => {
    dropAddressParam('rq');
    const id = linkedRecordId(value);
    if (id) openRequestCard(id);
  });
  useEffect(() => {
    if (rq) openLinked(rq);
  }, [rq]);
  // Ссылки из ответов ИИ (доработки 25.12.2026, П10): `?ask=<вопрос>` — форма «Задать вопрос» с уже
  // вписанным вопросом, отправляет его сам сотрудник; `?requests=1` — «Мои запросы». У Админки их нет.
  const question = link.get('ask');
  const mine = link.get('requests');
  const openAsked = useEffectEvent((text: string | null) => {
    dropAddressParam(text === null ? 'requests' : 'ask');
    if (access.admin) return;
    if (text === null) openMyRequests();
    else openRequestForm('q', { question: text.slice(0, REQUEST_LIMITS.text) });
  });
  useEffect(() => {
    if (question) openAsked(question);
    else if (mine) openAsked(null);
  }, [question, mine]);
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
          onPointerDown={rememberSelection}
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

/** Поле ввода, где Ctrl+Enter — своё действие (отправка формы), а не «Опечатка». */
const TYPING = 'input, textarea, select, [contenteditable]';

/**
 * Запрос «с любого места» (доработки 28.11.2026, блок 2, пункт 2; прототип v169): в ошибке списка —
 * «Сообщить об ошибке» (контекст `GridErrorReportContext` для `DataGrid`), выделенный текст и Ctrl+Enter
 * (⌘+Enter) вне поля ввода — форма «Опечатка» с этим текстом. Только сотруднику организации: у Админки
 * запросов нет (`on` = false — просто содержимое).
 */
export function RequestsAnywhere({ on, children }: { on: boolean; children: ReactNode }) {
  const t = useT();
  const where = useRequestWhere();
  const label = t('rq.menu.bug');
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    if (e.target instanceof Element && e.target.closest(TYPING)) return;
    const typo = selectedText();
    if (!typo) return;
    e.preventDefault();
    openRequestForm('typo', { typo, where: where() });
  });
  useEffect(() => {
    if (!on) return;
    const listen = (e: KeyboardEvent) => onKey(e);
    document.addEventListener('keydown', listen);
    return () => document.removeEventListener('keydown', listen);
  }, [on]);
  const value = on
    ? { label, report: (what: string) => openRequestForm('bug', { what, where: where() }) }
    : null;
  return (
    <GridErrorReportContext.Provider value={value}>{children}</GridErrorReportContext.Provider>
  );
}
