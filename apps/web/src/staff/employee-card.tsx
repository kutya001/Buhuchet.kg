'use client';

import { formatMomentRu } from '@buhuchet/domain';
import type { Employee } from '@buhuchet/shared';
import {
  ActionMenu,
  Box,
  buttonClass,
  Icon,
  iconButtonClass,
  KeyValues,
  MiniTable,
  Modal,
  Note,
  type ActionEntry,
  type CardTab,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { openContractorCard, useContractorCardOn } from '../contractors/card-store';
import { employeeContractorsQuery } from '../contractors/contractor-data';
import { EmployeeAccountTab, useEmployeeAccountOn } from '../finance/employee-account';
import { KbMemberBox } from '../kb/kb-team';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { PersonPay } from '../mgmt/pay/person';
import { PayWindowsProvider } from '../mgmt/pay/windows';
import { EmployeeWalletsBox } from '../money/wallets';
import { EmployeePhotoRow } from '../profile/profile-photo';
import { useShell } from '../shell/context';
import { visibleRows } from './handover-model';
import { handoverQuery, useEmployee } from './staff-data';
import { SubstitutionBox } from './substitutions';

type CardTabId = 'main' | 'cps' | 'acc' | 'ma';

/**
 * Карточка сотрудника (прототип modules/staff.js, empCard): вкладки «Основное» — кто создал и изменил,
 * логин, телефон со ссылками «Позвонить» и WhatsApp, роль, Telegram, последний вход, статус — и
 * «Контрагенты» — закреплённые за ним контрагенты. Внизу «Изменить» — ФИО и телефон (docs/deviations.md,
 * п. 16; ТЗ: «кнопкой «Изменить» в карточке сотрудника»; у владельца — только в своей карточке),
 * «Действия» (те же пункты, что в меню списка, кроме «Открыть карточку» и «Изменить»; без права
 * «Сотрудники и роли» и у владельца организации кнопки нет) и
 * «Готово». Под сведениями — «Уровень знаний» (свой — всегда, чужой — с правом «Видеть уровни
 * сотрудников»). Плашки «Несданных отчётов», «Просрочено», «Открытых задач» и реквизиты добавят их
 * модули. Вкладка «Контрагенты» — с правом «Просматривать контрагентов»; «Счёт» — задача 2.20.
 */
export function EmployeeCard({
  id,
  initial,
  open,
  onClose,
  actions,
  onEdit,
  onHandover,
}: {
  id: string;
  /** Строка списка — показывается, пока карточка не загрузилась. */
  initial: Employee | null;
  open: boolean;
  onClose: () => void;
  /** Пункты «Действия» для сотрудника; пусто — кнопки нет. */
  actions: (e: Employee) => ActionEntry[];
  /** Кнопка «Изменить» (ФИО и телефон) у этого сотрудника; null — кнопки нет. */
  onEdit: (e: Employee) => (() => void) | null;
  /** «Передать дела» во вкладке «Контрагенты»; null — кнопки нет. */
  onHandover: (e: Employee) => (() => void) | null;
}) {
  const t = useT();
  const query = useEmployee(id);
  const employee = query.data ?? initial;
  const [tab, setTab] = useState<CardTabId>('main');
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const items = employee ? actions(employee) : [];
  const edit = employee ? onEdit(employee) : null;
  // «Убрать фото» — с правом «Сотрудники и роли», не своё (прототип v214 empCard `ec-phx`).
  const shell = useShell();
  const canRemovePhoto = (e: Employee) => shell.access.can('staff') && e.id !== shell.employeeId;
  const cpsOn = useContractorCardOn();
  const accOn = useEmployeeAccountOn();
  const tabs: CardTab[] = [
    { id: 'main', label: t('staff.card.tab.main'), icon: 'user' },
    ...(cpsOn
      ? [{ id: 'cps', label: t('staff.card.tab.cps'), icon: 'building' } satisfies CardTab]
      : []),
    ...(accOn ? [{ id: 'acc', label: t('fin.acc.tab'), icon: 'wallet' } satisfies CardTab] : []),
    ...(shell.access.feature('mgmt') && shell.access.can('payView')
      ? [{ id: 'ma', label: t('pay.w.labour'), icon: 'coins' } satisfies CardTab]
      : []),
  ];
  const shownTab = tabs.some((x) => x.id === tab) ? tab : 'main';

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={employee?.fullName ?? ''}
      sub={
        employee
          ? employee.active
            ? employee.role.name
            : t('staff.card.blocked', { role: employee.role.name })
          : undefined
      }
      tabs={{
        items: tabs,
        active: shownTab,
        onSelect: (next) => setTab(next as CardTabId),
        label: t('staff.card.tabs'),
      }}
      footer={
        <>
          {edit ? (
            <button type="button" className={buttonClass('default')} onClick={edit}>
              <Icon name="edit" size="sm" />
              {t('staff.action.edit')}
            </button>
          ) : null}
          {items.length > 0 ? (
            <button
              type="button"
              className={buttonClass('default')}
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              onClick={(e) => setMenu(menu ? null : e.currentTarget)}
            >
              <Icon name="more" size="sm" />
              {t('staff.action.more')}
            </button>
          ) : null}
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('btn.done')}
          </button>
        </>
      }
    >
      <div data-employee-card={id} className="flex flex-col gap-3.5">
        {query.isError && !employee ? <Note tone="bad">{t('staff.card.load_error')}</Note> : null}
        {employee && shownTab === 'main' ? (
          <>
            <MainTab t={t} e={employee} canRemovePhoto={canRemovePhoto(employee)} />
            <KbMemberBox employeeId={employee.id} />
          </>
        ) : null}
        {employee && shownTab === 'cps' ? (
          <ContractorsTab t={t} employeeId={employee.id} onHandover={onHandover(employee)} />
        ) : null}
        {employee && shownTab === 'acc' ? <EmployeeAccountTab employeeId={employee.id} /> : null}
        {employee && shownTab === 'ma' ? (
          <PayWindowsProvider>
            <PersonPay id={employee.id} />
          </PayWindowsProvider>
        ) : null}
      </div>
      {menu && employee ? (
        <ActionMenu
          items={items}
          place={{ anchor: menu }}
          label={t('staff.action.more')}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </Modal>
  );
}

/** Кто и когда: имя, под ним момент мелким серым (прототип `auditKv`, `.aud`). */
function Audit({ who, at }: { who: string | null; at: string }) {
  return (
    <>
      {who ?? '—'}
      <span className="block text-[11.5px] text-faint">{formatMomentRu(new Date(at))}</span>
    </>
  );
}

/** Телефон: «Позвонить» по ссылке tel: и «Написать в WhatsApp» (прототип `phoneHtml`). */
function PhoneValue({ t, e }: { t: Translate; e: Employee }): ReactNode {
  if (!e.phone) return <span className="text-faint">—</span>;
  const digits = e.phone.replace(/\D/g, '');
  return (
    <span className="inline-flex items-center gap-1.5">
      <a href={`tel:+${digits}`} title={t('staff.card.call')} className="font-mono text-inherit">
        {e.phoneText ?? e.phone}
      </a>
      <a
        href={`https://wa.me/${digits}`}
        target="_blank"
        rel="noopener noreferrer"
        title={t('staff.card.whatsapp')}
        aria-label={t('staff.card.whatsapp')}
        className={iconButtonClass('sm')}
      >
        <Icon name="chat" size="sm" />
      </a>
    </span>
  );
}

function MainTab({ t, e, canRemovePhoto }: { t: Translate; e: Employee; canRemovePhoto: boolean }) {
  const items: KeyValueItem[] = [
    {
      id: 'created',
      label: t('grid.col.created_by'),
      value: <Audit who={e.audit.createdBy} at={e.audit.createdAt} />,
    },
    {
      id: 'updated',
      label: t('grid.col.updated_by'),
      value: <Audit who={e.audit.updatedBy ?? e.audit.createdBy} at={e.audit.updatedAt} />,
    },
    { id: 'login', label: t('staff.col.login'), value: e.login, mono: true },
    { id: 'phone', label: t('staff.col.phone'), value: <PhoneValue t={t} e={e} /> },
    { id: 'role', label: t('staff.col.role'), value: e.role.name },
    {
      id: 'telegram',
      label: t('staff.col.telegram'),
      // «Бот остановлен…» над именем чата (П15, аудит Н-46; прототип v196 staff.js).
      value: e.telegram?.stopped ? (
        <span className="flex flex-col">
          <span className="flex items-start gap-1 text-caution-label" data-telegram-stopped="">
            <Icon name="alert" size="sm" />
            {t('staff.telegram.stopped_note')}
          </span>
          {e.telegram.name}
        </span>
      ) : e.telegram ? (
        e.telegram.name
      ) : (
        <span className="text-caution-label">{t('staff.telegram.none_pill')}</span>
      ),
    },
    {
      id: 'last-login',
      label: t('staff.col.last_login'),
      value: e.lastLoginAt ? formatMomentRu(new Date(e.lastLoginAt)) : t('staff.card.never'),
    },
    {
      id: 'status',
      label: t('staff.col.active'),
      value: t(e.active ? 'staff.active' : 'staff.blocked'),
    },
  ];
  return (
    <>
      <Box>
        <EmployeePhotoRow e={e} canRemove={canRemovePhoto} />
        <KeyValues items={items} />
      </Box>
      <EmployeeWalletsBox employeeId={e.id} />
      {e.active ? <SubstitutionBox person={e} /> : null}
    </>
  );
}

/**
 * Закреплённые контрагенты (прототип empCard, вкладка «cps»): «Закреплено контрагентов: N» и «Передать
 * контрагентов» (право «Сотрудники и роли», не у владельца, есть кого передавать); таблица — контрагент,
 * режим, несданных, просрочено (красным); строка открывает карточку контрагента. Без архивных; видны
 * контрагенты в области того, кто смотрит.
 */
function ContractorsTab({
  t,
  employeeId,
  onHandover,
}: {
  t: Translate;
  employeeId: string;
  onHandover: (() => void) | null;
}) {
  const query = useQuery(employeeContractorsQuery(employeeId));
  const held = useQuery({ ...handoverQuery(employeeId), enabled: !!onHandover });
  if (query.isError) return <Note tone="bad">{t('staff.card.load_error')}</Note>;
  const list = query.data;
  if (!list) return null;
  const rows = list.items.filter((c) => c.serviceStatus !== 'archived');
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted" data-employee-cps={rows.length}>
          {t('staff.card.cps_count', { n: rows.length })}
        </span>
        <div className="flex-1" />
        {onHandover && held.data && visibleRows(held.data).length > 0 ? (
          <button
            type="button"
            data-employee-handover=""
            className={buttonClass('cta', 'sm')}
            onClick={onHandover}
          >
            <Icon name="refresh" size="sm" />
            {t('staff.hand.title')}
          </button>
        ) : null}
      </div>
      <Box>
        <MiniTable
          label={t('staff.card.tab.cps')}
          columns={[
            { key: 'name', label: t('staff.card.cps.name') },
            { key: 'regime', label: t('staff.card.cps.regime') },
            { key: 'open', label: t('staff.card.cps.open'), numeric: true },
            { key: 'overdue', label: t('staff.card.cps.overdue'), numeric: true },
          ]}
          rows={rows.map((c) => ({
            key: c.id,
            cells: {
              name: c.name,
              regime: c.regime ?? '—',
              open: String(c.openReports),
              overdue: c.overdue ? (
                <b className="text-danger-label">{c.overdue}</b>
              ) : (
                String(c.overdue)
              ),
            },
          }))}
          onOpen={(key) => {
            const row = rows.find((c) => c.id === key);
            if (row) openContractorCard(row);
          }}
          empty={t('staff.card.cps.empty')}
        />
      </Box>
    </>
  );
}
