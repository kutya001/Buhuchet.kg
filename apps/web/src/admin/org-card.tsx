'use client';

import {
  bishkekDate,
  FEATURES,
  formatCount,
  formatDateRu,
  formatMomentRu,
  formatSom,
  formatSomWithUnit,
  type IsoDate,
  monthLabel,
  LOGO_LINK_SECONDS,
  ORG_TIMEZONES,
  type Tyiyn,
  weekDayOf,
  type YearMonth,
} from '@buhuchet/domain';
import { AdminOrgCard, OrgLogoLink, type AdminOrganization } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Hint,
  Icon,
  KeyValues,
  linkButtonClass,
  MiniTable,
  Modal,
  MONO_CLASS,
  Note,
  Pill,
  Plate,
  Plates,
  Tag,
  Timeline,
  useToast,
  type ActionItem,
  type CardTab,
  type IconName,
  type KeyValueItem,
} from '@buhuchet/ui';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiFailure, apiFailure, callApi } from '../api-client';
import { OrgFilesTab } from '../afiles/org-files-tab';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { OrgCardBox, type OrgCardInfo } from '../org/org-main';
import { ORG_CARD_KEY } from './org-actions';
import { useSubActions } from './sub-actions';
import { SubOrgTab, SubStatusPill } from './sub-org-window';
import { subCardQuery } from './subs-data';
import {
  ORG_REPORTS_VIEW,
  OrgContractorsTab,
  OrgReportsTab,
  OrgStaffTab,
  type OrgReportsView,
} from './org-card-lists';
import {
  megabytesText,
  ORG_CARD_TABS,
  ORG_PLATE_TABS,
  orgHistoryItems,
  remindText,
  type OrgCardTab,
} from './org-card-model';

const TAB_ICONS: Readonly<Record<OrgCardTab, IconName>> = {
  main: 'landmark',
  sum: 'gauge',
  staff: 'users',
  cps: 'building',
  rep: 'file',
  money: 'coins',
  set: 'sliders',
  files: 'folder',
  sub: 'wallet',
  hist: 'history',
};

const moment = (iso: string | null) => (iso ? formatMomentRu(new Date(iso)) : '');
const DASH = <span className="text-faint">—</span>;
const som = (n: number) => formatSom(n as Tyiyn);
/** «45 000 сом» — суммы вне таблиц (прототип som). */
const somUnit = (n: number) => formatSomWithUnit(n as Tyiyn);

/** Владелец организации — для «Сбросить пароль владельцу» и ссылки на его карточку. */
export type OrgCardOwner = NonNullable<AdminOrgCard['owner']>;

/**
 * Карточка организации в Админке (ТЗ «Админка» → «Карточка организации»; прототип v83,
 * admin/admin-cards.js, orgCard): вкладки «Основное», «Сводка», «Сотрудники», «Контрагенты»,
 * «Отчёты», «Деньги», «Настройки», «Файлы», «История». Только просмотр: меняют данные лишь кнопки
 * шапки — «Заблокировать» или «Разблокировать» (как в меню строки списка) и «Сбросить пароль
 * владельцу». Каждое открытие сервер пишет в историю организации; перечитывание открытой карточки
 * (после действия) новой записи не даёт.
 */
export function OrgCard({
  id,
  initial,
  tab: firstTab = 'main',
  open,
  onClose,
  actions,
  onUser,
  onLead,
  onResetOwner,
}: {
  id: string;
  /** Строка списка — название окна, пока карточка не загрузилась. */
  initial: AdminOrganization | null;
  /** С какой вкладки открыть; по умолчанию — «Основное». */
  tab?: OrgCardTab;
  open: boolean;
  onClose: () => void;
  /** Кнопки шапки (пункты меню строки без «Открыть карточку»). */
  actions: (o: AdminOrganization) => ActionItem[];
  /** Открыть карточку пользователя: владелец и строка «Сотрудников». */
  onUser: (userId: string) => void;
  /** Открыть заявку, по которой создана организация. */
  onLead: (leadId: string) => void;
  /** «Сбросить пароль владельцу» — то же окно, что у «Сбросить пароль» учётной записи. */
  onResetOwner: (owner: OrgCardOwner) => void;
}) {
  const t = useT();
  // Первое чтение — открытие карточки (запись в историю), дальше — перечитывание открытой.
  const opened = useRef(false);
  const query = useQuery({
    queryKey: [...ORG_CARD_KEY, id],
    queryFn: async () => {
      const res = await api.api.admin.organizations[':id'].card.$get({
        param: { id },
        query: opened.current ? { refresh: '1' } : {},
      });
      if (!res.ok) throw await apiFailure(res);
      opened.current = true;
      return AdminOrgCard.parse(await res.json());
    },
    staleTime: 0,
    gcTime: 0,
  });
  const card = query.data;
  const org = card?.org ?? initial;
  // Такой организации нет (ссылка `#orgs/<номер>` на удалённую): окна нет, только уведомление.
  const toast = useToast();
  const missing = query.error instanceof ApiFailure && query.error.status === 404;
  const gone = useRef(false);
  useEffect(() => {
    if (!missing || gone.current) return;
    gone.current = true;
    toast(t('orgs.card.none'), { bad: true });
    onClose();
  }, [missing, toast, t, onClose]);
  const [tab, setTab] = useState<OrgCardTab>(firstTab);
  // «Подписка» (доработки 20.11.2026, блок 6, пункт 7; прототип `subOrgBody` во вкладке `sub`): статус
  // в шапке ведёт на вкладку, чек на проверке — красная отметка у вкладки.
  const sub = useQuery(subCardQuery(id));
  const subs = useSubActions();
  const subWait = sub.data?.payments.some((p) => p.status === 'pending') ?? false;
  // Плитка, поиск и «По месяцам» вкладки «Отчёты» живут, пока открыта карточка (прототип `st.rf`).
  const [repView, setRepView] = useState<OrgReportsView>(ORG_REPORTS_VIEW);
  const overdue = card?.summary.reports.overdue ?? 0;
  const tabs: CardTab[] = ORG_CARD_TABS.map((k) => ({
    id: k,
    label: t(`orgs.card.tab.${k}`),
    icon: TAB_ICONS[k],
    // Число сотрудников — все учётные записи организации, с заблокированными (прототип `us.length`).
    ...(k === 'staff' && card
      ? { count: { value: card.summary.staff + card.summary.staffBlocked } }
      : {}),
    ...(k === 'rep' && overdue
      ? { count: { value: overdue, tone: 'red' as const, title: t('orgs.card.sum.overdue') } }
      : {}),
    ...(k === 'sub' && subWait
      ? { count: { value: 1, tone: 'red' as const, title: t('subs.wait.title') } }
      : {}),
  }));
  const owner = card?.owner ?? null;
  // «Отправить новую ссылку для пароля» (доработки 14.11.2026, блок 1, пункт 3; прототип v113
  // ownerSetupAct): владельцу организации по заявке, пока он не задал пароль.
  const errorText = useErrorText();
  const [sending, setSending] = useState(false);
  const ownerSetup = async () => {
    setSending(true);
    const res = await callApi(() =>
      api.api.admin.organizations[':id']['owner-setup'].$post({ param: { id } }),
    );
    setSending(false);
    if (res.ok) toast(t('orgs.card.owner_setup.sent'), { icon: 'tg' });
    else toast(errorText(res.error), { bad: true });
    void query.refetch();
  };
  const buttons: ActionItem[] = org
    ? [
        ...actions(org),
        ...(owner
          ? [
              {
                id: 'reset-owner',
                label: t('orgs.card.reset_owner'),
                icon: 'key' as const,
                run: () => onResetOwner(owner),
              },
            ]
          : []),
        ...(owner?.passwordUnset && card && !card.org.isDemo
          ? [
              {
                id: 'owner-setup',
                label: t('orgs.card.owner_setup'),
                icon: 'link' as const,
                disabled: !owner.telegram || sending,
                ...(owner.telegram ? {} : { reason: t('orgs.card.owner_setup.no_tg') }),
                run: () => void ownerSetup(),
              },
            ]
          : []),
      ]
    : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={org?.name ?? ''}
      sub={
        org ? (
          <>
            {t('orgs.card.sub.inn')} <span className={MONO_CLASS}>{org.inn ?? '—'}</span>
            {org.slug ? (
              <>
                {' · '}
                <span className={MONO_CLASS}>{t('orgs.card.sub.page', { slug: org.slug })}</span>
              </>
            ) : null}
            {' · '}
            {t('orgs.card.sub.since', {
              date: formatDateRu(bishkekDate(new Date(org.audit.createdAt))),
            })}
          </>
        ) : undefined
      }
      head={
        buttons.length ? (
          <>
            {buttons.map((a) => (
              <button
                key={a.id}
                type="button"
                data-org-action={a.id}
                title={a.disabled && a.reason ? a.reason : a.label}
                aria-label={a.label}
                disabled={a.disabled}
                className={`${buttonClass(a.danger ? 'danger' : 'default', 'sm')} mr-1 flex-none self-center max-md:px-2`}
                onClick={a.run}
              >
                {a.icon ? <Icon name={a.icon} size="sm" /> : null}
                <span className="max-md:hidden">{a.label}</span>
              </button>
            ))}
          </>
        ) : undefined
      }
      tabs={{
        items: tabs,
        active: tab,
        onSelect: (next) => setTab(next as OrgCardTab),
        label: t('orgs.card.tabs'),
      }}
      footer={
        <>
          <Hint>{t('orgs.card.readonly')}</Hint>
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('btn.done')}
          </button>
        </>
      }
    >
      <div data-org-card={id} className="flex flex-col gap-3">
        {query.isError && !card ? <Note tone="bad">{t('orgs.card.load_error')}</Note> : null}
        {card ? (
          <>
            <div data-org-states="" className="flex flex-wrap items-center gap-1.5">
              <span data-org-state="" className="contents">
                {card.org.active ? (
                  <Pill tone="ok" icon="check">
                    {t('orgs.active')}
                  </Pill>
                ) : (
                  <Pill tone="bad" icon="lock">
                    {card.org.blockedReason || t('orgs.blocked')}
                  </Pill>
                )}
              </span>
              {card.org.isDemo ? (
                <Pill tone="violet" icon="star">
                  {t('orgs.card.demo')}
                </Pill>
              ) : null}
              {sub.data ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5"
                  title={t('subs.win.title')}
                  data-org-sub=""
                  onClick={() => setTab('sub')}
                >
                  {/* В шапке — только статус, без «Ждёт проверки больше N дней» (прототип `ocCard`). */}
                  <SubStatusPill
                    t={t}
                    status={sub.data.status}
                    late={false}
                    days={sub.data.checkDays}
                  />
                  {sub.data.sub ? (
                    <span className="text-[12px] text-muted">
                      {t('subs.state.paid_to', {
                        date: formatDateRu(sub.data.sub.paidUntil as IsoDate),
                      })}
                    </span>
                  ) : null}
                </button>
              ) : null}
            </div>
            {tab === 'main' ? <MainTab t={t} card={card} onUser={onUser} onLead={onLead} /> : null}
            {tab === 'sum' ? (
              <SummaryTab
                t={t}
                card={card}
                onTab={(next, plate) => {
                  if (plate) setRepView((v) => ({ ...v, plate }));
                  setTab(next);
                }}
              />
            ) : null}
            {tab === 'staff' ? <OrgStaffTab t={t} orgId={id} onUser={onUser} /> : null}
            {tab === 'cps' ? <OrgContractorsTab t={t} orgId={id} /> : null}
            {tab === 'rep' ? (
              <OrgReportsTab
                t={t}
                orgId={id}
                orgName={card.org.name}
                reports={card.reports}
                view={repView}
                onView={setRepView}
              />
            ) : null}
            {tab === 'money' ? (
              <MoneyTab t={t} money={card.money} month={card.summary.month as YearMonth} />
            ) : null}
            {tab === 'set' ? <SettingsTab t={t} settings={card.settings} /> : null}
            {tab === 'files' ? <OrgFilesTab t={t} orgId={id} onSub={() => setTab('sub')} /> : null}
            {tab === 'sub' ? <SubOrgTab orgId={id} act={subs.act} /> : null}
            {subs.nodes}
            {tab === 'hist' ? (
              <Box>
                {card.history.length ? (
                  <Timeline
                    label={t('orgs.card.tab.hist')}
                    items={orgHistoryItems(t, card.history)}
                  />
                ) : (
                  <span className="text-faint">{t('orgs.card.hist.empty')}</span>
                )}
              </Box>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * Ссылка на логотип организации для карточки (доработки 29.11.2026): живёт 15 минут — раньше срока
 * перечитывается.
 */
const adminOrgLogoQuery = (id: string) =>
  queryOptions({
    queryKey: ['admin', 'org-logo', id],
    queryFn: async () => {
      const res = await api.api.admin.organizations[':id'].logo.$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return OrgLogoLink.parse(await res.json());
    },
    staleTime: (LOGO_LINK_SECONDS - 60) * 1000,
    refetchInterval: (LOGO_LINK_SECONDS - 60) * 1000,
  });

/**
 * «Основное» (прототип ocMain): реквизиты из «Моей организации» и блок «На платформе» — владелец
 * (ссылка на карточку пользователя), заявка (ссылка), кем и когда создана, состояние, блокировки с
 * причинами.
 */
function MainTab({
  t,
  card,
  onUser,
  onLead,
}: {
  t: Translate;
  card: AdminOrgCard;
  onUser: (userId: string) => void;
  onLead: (leadId: string) => void;
}) {
  const o = card.org;
  const p = card.profile;
  const { owner, lead } = card;
  // Доработки 29.11.2026, «Основное», п. 4 (прототип v176): та же карточка «Основное» с логотипом, что в
  // «Моей организации»; логотип — отдельной ссылкой на 15 минут, только когда он загружен.
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-66 — «Полного названия» у организации в продукте нет.
  const logo = useQuery({ ...adminOrgLogoQuery(o.id), enabled: p.hasLogo });
  const info: OrgCardInfo = {
    name: o.name,
    inn: o.inn,
    legalForm: p.legalForm,
    okpo: p.okpo,
    address: p.address,
    phone: p.phone,
    email: p.email,
    head: p.head,
    slug: o.slug,
    createdAt: o.audit.createdAt,
    logoUrl: p.hasLogo ? (logo.data?.url ?? null) : null,
  };
  const platform: KeyValueItem[] = [
    {
      id: 'owner',
      label: t('orgs.card.platform.owner'),
      value: owner ? (
        <>
          <button
            type="button"
            data-org-owner=""
            className={`${linkButtonClass()} ${MONO_CLASS}`}
            onClick={() => onUser(owner.userId)}
          >
            {owner.login}
          </button>
          {' · '}
          {owner.fullName}
        </>
      ) : (
        DASH
      ),
    },
    {
      id: 'lead',
      label: t('orgs.card.platform.lead'),
      value: lead ? (
        <button
          type="button"
          data-org-lead=""
          className={linkButtonClass()}
          onClick={() => onLead(lead.id)}
        >
          {lead.title} · {moment(lead.at)}
        </button>
      ) : (
        <span className="text-faint">{t('orgs.card.platform.no_lead')}</span>
      ),
    },
    {
      id: 'created',
      label: t('orgs.card.platform.created'),
      value: (
        <>
          {o.audit.createdBy ?? '—'}
          <span className="block text-[11.5px] text-faint">{moment(o.audit.createdAt)}</span>
        </>
      ),
    },
    {
      id: 'state',
      label: t('orgs.card.platform.state'),
      value: o.active
        ? t('orgs.active')
        : o.blockedReason
          ? t('orgs.card.blocked_reason', { reason: o.blockedReason })
          : t('orgs.blocked'),
    },
  ];
  return (
    <>
      <div className="flex flex-col gap-3.5" data-org-card-main="">
        <OrgCardBox info={info} cppage />
        {/* ОТКЛОНЕНИЕ: docs/deviations.md#О-119 — счета в Админке — только банки и кошельки, без номера,
            БИК и получателя: администратору платформы реквизиты не отдаются (п. О-66). */}
        <Box title={t('orgs.card.main.accounts')}>
          {p.accounts.length ? (
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0" data-org-card-accounts="">
              {p.accounts.map((name) => (
                <li
                  key={name}
                  className="inline-flex items-center gap-2 rounded-lg border border-line bg-raised px-3 py-2"
                >
                  <span
                    aria-hidden
                    className="inline-flex size-7 items-center justify-center rounded-full bg-info-bg text-info"
                  >
                    <Icon name="building" size="sm" />
                  </span>
                  <b className="text-ink">{name}</b>
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-muted">{t('money.org.empty')}</span>
          )}
        </Box>
      </div>
      <Box title={t('orgs.card.platform')}>
        <KeyValues items={platform} />
        <h4 className="m-0 mt-1 text-[13px] font-[650]">{t('orgs.card.blocks')}</h4>
        <div data-org-blocks="">
          {card.blocks.length ? (
            <Timeline label={t('orgs.card.blocks')} items={orgHistoryItems(t, card.blocks)} />
          ) : (
            <span className="text-faint">{t('orgs.card.blocks.none')}</span>
          )}
        </div>
      </Box>
    </>
  );
}

/**
 * «Сводка» (прототип v150 ocSum): плитки с числами; нажатие открывает соответствующую вкладку,
 * «Отчёты» и «Просрочено» — вкладку «Отчёты» с плиткой «К сдаче» или «Просрочено».
 */
function SummaryTab({
  t,
  card,
  onTab,
}: {
  t: Translate;
  card: AdminOrgCard;
  onTab: (tab: OrgCardTab, plate?: 'due' | 'over') => void;
}) {
  const s = card.summary;
  const go = (plate: keyof typeof ORG_PLATE_TABS) => () =>
    onTab(
      ORG_PLATE_TABS[plate],
      plate === 'rep' ? 'due' : plate === 'overdue' ? 'over' : undefined,
    );
  return (
    <div data-org-summary="">
      <Plates static>
        <Plate
          id="staff"
          icon="users"
          color="blue"
          label={t('orgs.card.sum.staff')}
          value={formatCount(s.staff)}
          sub={t('orgs.card.sum.staff_sub', { n: s.staffBlocked })}
          onClick={go('staff')}
        />
        <Plate
          id="cps"
          icon="building"
          color="green"
          label={t('orgs.card.sum.cps')}
          value={formatCount(s.contractors.regular + s.contractors.oneoff + s.contractors.paused)}
          sub={t('orgs.card.sum.cps_sub', { ...s.contractors })}
          onClick={go('cps')}
        />
        <Plate
          id="rep"
          icon="file"
          color="yellow"
          label={t('orgs.card.sum.reports')}
          value={formatCount(s.reports.open)}
          sub={t('orgs.card.sum.reports_sub', { month: s.reports.month, later: s.reports.later })}
          onClick={go('rep')}
        />
        <Plate
          id="overdue"
          icon="alert"
          color={s.reports.overdue ? 'red' : 'green'}
          label={t('orgs.card.sum.overdue')}
          value={formatCount(s.reports.overdue)}
          sub={t('orgs.card.sum.overdue_today')}
          onClick={go('overdue')}
        />
        <Plate
          id="tasks"
          icon="task"
          color="purple"
          label={t('orgs.card.sum.tasks')}
          value={formatCount(s.tasks)}
        />
        <Plate
          id="files"
          icon="folder"
          color="blue"
          label={t('orgs.card.sum.files')}
          value={formatCount(s.files.count)}
          sub={t('orgs.card.sum.mb', { n: megabytesText(s.files.bytes) })}
          onClick={go('files')}
        />
        <Plate
          id="tg"
          icon="tg"
          color="blue"
          label={t('orgs.card.sum.tg')}
          value={formatCount(s.telegram)}
          sub={t('orgs.card.sum.tg_sub')}
          onClick={go('tg')}
        />
        <Plate
          id="logins"
          icon="key"
          color="green"
          label={t('orgs.card.sum.logins')}
          value={formatCount(s.logins30)}
          onClick={go('logins')}
        />
      </Plates>
    </div>
  );
}

/** «Деньги» (прототип ocMoney): итоги без детализации по операциям. */
function MoneyTab({
  t,
  money,
  month,
}: {
  t: Translate;
  money: AdminOrgCard['money'];
  month: YearMonth;
}) {
  const fee = (id: string, title: string, f: { charged: number; paid: number }): ReactNode => {
    const debt = Math.max(0, f.charged - f.paid);
    return (
      <Box title={title}>
        <div data-org-fee={id}>
          <KeyValues
            items={[
              { id: 'charged', label: t('orgs.card.money.charged'), value: somUnit(f.charged) },
              { id: 'paid', label: t('orgs.card.money.paid'), value: somUnit(f.paid) },
              {
                id: 'debt',
                label: t('orgs.card.money.debt'),
                value:
                  debt > 0 ? <b className="text-danger-label">{somUnit(debt)}</b> : somUnit(debt),
              },
            ]}
          />
        </div>
      </Box>
    );
  };
  return (
    <>
      {fee('month', t('orgs.card.money.fee_month', { month: monthLabel(month) }), money.feeMonth)}
      {fee('year', t('orgs.card.money.fee_year'), money.feeYear)}
      <Box title={t('orgs.card.money.taxes')}>
        <div data-org-taxes="">
          <MiniTable
            label={t('orgs.card.money.taxes')}
            columns={[
              { key: 'month', label: t('orgs.card.money.col.month') },
              { key: 'sum', label: t('orgs.card.money.col.sum'), numeric: true },
              { key: 'paid', label: t('orgs.card.money.col.paid'), numeric: true },
              { key: 'left', label: t('orgs.card.money.col.left'), numeric: true },
            ]}
            rows={money.taxes.map((x) => ({
              key: x.month,
              cells: {
                month: monthLabel(x.month as YearMonth),
                sum: som(x.sum),
                paid: som(x.paid),
                left: som(Math.max(0, x.sum - x.paid)),
              },
            }))}
            empty={t('orgs.card.empty')}
          />
        </div>
      </Box>
    </>
  );
}

/**
 * «Настройки» (прототип ocSet): учётная политика, включённые модули и функции, подключённые виды
 * отчётов, роли с числом прав и сотрудников, Telegram-напоминания.
 */
function SettingsTab({ t, settings }: { t: Translate; settings: AdminOrgCard['settings'] }) {
  if (!settings) return <Note>{t('orgs.card.set.none')}</Note>;
  const yes = (v: boolean) => t(v ? 'orgs.card.yes' : 'orgs.card.no');
  return (
    <div data-org-settings="" className="flex flex-col gap-3">
      <Box title={t('orgs.card.set.policy')}>
        <KeyValues
          items={[
            {
              id: 'report-confirm',
              label: t('orgs.card.set.report_confirm'),
              value: yes(settings.reportConfirm),
            },
            {
              id: 'wait-days',
              label: t('orgs.card.set.wait_days'),
              value: t('orgs.card.set.wait_days_value', { n: settings.confirmWaitDays }),
            },
            {
              id: 'task-confirm',
              label: t('orgs.card.set.task_confirm'),
              value: yes(settings.taskConfirm),
            },
            {
              id: 'pay-first',
              label: t('orgs.card.set.pay_first'),
              value: yes(settings.payBeforeSubmit),
            },
            {
              id: 'timezone',
              label: t('orgs.card.set.timezone'),
              value:
                ORG_TIMEZONES.find((z) => z.id === settings.timezone)?.label ?? settings.timezone,
            },
          ]}
        />
      </Box>
      <Box title={t('orgs.card.set.features')}>
        <div data-org-features="" className="flex flex-wrap items-center gap-1.5">
          {FEATURES.map((f) =>
            settings.features[f] ? (
              <Pill key={f} size="sm" tone="ok" icon="check">
                {t(`org.feature.${f}`)}
              </Pill>
            ) : (
              <Pill key={f} size="sm">
                {t(`org.feature.${f}`)}
              </Pill>
            ),
          )}
        </div>
      </Box>
      <Box title={t('orgs.card.set.types', { n: settings.reportTypes.length })}>
        <div data-org-types="" className="flex flex-wrap items-center gap-1.5">
          {settings.reportTypes.length
            ? // Короткие названия видов повторяются («1-Т»): ключ — место в списке.
              settings.reportTypes.map((name, i) => <Tag key={`${i}-${name}`}>{name}</Tag>)
            : DASH}
        </div>
      </Box>
      <Box title={t('orgs.card.set.roles', { n: settings.roles.length })}>
        <MiniTable
          label={t('orgs.card.set.roles', { n: settings.roles.length })}
          columns={[
            { key: 'role', label: t('orgs.card.set.col.role') },
            { key: 'perms', label: t('orgs.card.set.col.perms'), numeric: true },
            { key: 'staff', label: t('orgs.card.set.col.staff') },
          ]}
          rows={settings.roles.map((r) => ({
            key: r.id,
            cells: {
              role: r.name,
              perms: r.isOwner ? t('orgs.card.set.perms_all') : String(r.permissions),
              staff: String(r.employees),
            },
          }))}
          empty={t('orgs.card.empty')}
        />
      </Box>
      <Box title={t('orgs.card.set.tg')}>
        <KeyValues
          items={[
            {
              id: 'remind',
              label: t('orgs.card.set.remind'),
              value: remindText(t, settings.remindDays),
            },
            // Пакет 14.11.2026, блок 3 (прототип v111 admin-cards.js): день и час недельной сводки
            // и «Час напоминаний» организации.
            {
              id: 'digest',
              label: t('orgs.card.set.digest'),
              value: t('orgs.card.set.digest_value', {
                day: t(`tgn.wd.${weekDayOf(settings.weekDay)}`),
                time: settings.digestTime,
              }),
            },
            { id: 'hour', label: t('orgs.card.set.hour'), value: settings.digestTime },
            {
              id: 'overdue-repeat',
              label: t('orgs.card.set.overdue_repeat'),
              value: yes(settings.overdueRepeat),
            },
          ]}
        />
      </Box>
    </div>
  );
}
