'use client';

import {
  type Contractor,
  type ContractorRow,
  type ContractorFees,
  type ContractorService,
  type PlannedChange,
} from '@buhuchet/shared';
import {
  ActionMenu,
  Box,
  buttonClass,
  ConfirmDialog,
  Icon,
  Modal,
  Note,
  Tag,
  Timeline,
  type ActionEntry,
  type CardTab,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { ContractorFeesTab } from '../fees/contractor-fees';
import { useFeeDialogs } from '../fees/fee-dialogs';
import { contractorFeesQuery } from '../fees/fees-data';
import { KpiCardTab, useKpiCardCount } from '../kpi/kpi-card-tab';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { ContractorMoneyTab, useMoneyTabOn } from '../money/contractor-money';
import { ReceiptDialog } from '../money/tax-dialogs';
import { contractorMoneyQuery, useMoneyRefresh } from '../money/tax-data';
import { MONTHS_CARD_VIEW, type MonthsCardView } from '../reports/report-months-model';
import { useShell } from '../shell/context';
import { ContractorTasksTab } from '../tasks/contractor-tasks-tab';
import { useTaskActions } from '../tasks/task-actions';
import { ContractorProjectsTab } from '../projects/contractor-projects-tab';
import { useProjectActions } from '../projects/project-actions';
import { contractorProjectsQuery } from '../projects/projects-data';
import { contractorTasksQuery } from '../tasks/tasks-data';
import { contractorHistoryQuery, contractorQuery } from './contractor-data';
import { ContractorFilesTab, contractorFilesQuery, useFilesTabOn } from './contractor-files';
import { contractorHistoryItem } from './contractor-history';
import { ReportPickTab } from './report-pick';
import { serviceQuery } from './service-data';
import { Faint, MainTab } from './contractor-card-main';
import { ReportsTab } from './contractor-card-reports';
export type ContractorCardTab =
  'main' | 'reports' | 'pick' | 'money' | 'fee' | 'projects' | 'tasks' | 'kpi' | 'files' | 'hist';

export interface ContractorCardProps {
  id: string;
  /** Строка списка — показывается, пока карточка не загрузилась. */
  initial: ContractorRow | null;
  tab: ContractorCardTab;
  open: boolean;
  onClose: () => void;
  /**
   * Пункты «Действия» (без «Открыть карточку» и «Подобрать отчёты»); `fee` — вкладка «Обслуживание»
   * (пункты оплаты и напоминания о долге), undefined — плата не видна или ещё не загрузилась.
   */
  actions: (
    c: Contractor,
    service: ContractorService | undefined,
    fee: ContractorFees | undefined,
    /** Неоплаченные налоги архивного (версия 223, П1); null — «Поступление денег» не показывать. */
    taxOwed: number | null | undefined,
  ) => ActionEntry[];
  /** Пункты обслуживания: шаги шкалы нажимаются, если есть пункт. */
  serviceActions: (c: Contractor, service: ContractorService) => ActionEntry[];
  /** «сменить» у ответственного; null — нет права. */
  onResponsible: ((c: Contractor) => void) | null;
  /** «Указать» ГКЭД и «Изменить»; null — нет права. */
  onEdit: ((c: Contractor, plan?: PlannedChange) => void) | null;
  /** «Отменить приостановку» у отметки; null — нет права. */
  onCancelPause: ((c: Contractor, service: ContractorService) => void) | null;
}

/**
 * Карточка контрагента (ТЗ «Карточка контрагента с вкладками»; прототип modules/contractor-card.js,
 * `openCp`): в заголовке — название и «архив», под ним ИНН, режим, приостановка, «разовый» и
 * «просрочено отчётов: N». Вкладки «Основное», «Отчёты к сдаче» (просроченные — красным числом),
 * «Подбор отчётов» (у постоянного), «Деньги» (при «Учёте оплаты налогов»), «Обслуживание» (при «Плате
 * за обслуживание», с правом «Видеть плату», у постоянного), «Проекты» (при «Проектах контрагентов», с
 * правом «Просматривать проекты»; задача 2.26), «Задачи», «Показатели», «Файлы», «История». В шапке — «Принять оплату» за обслуживание (прототип `cp-feeacc`). Уйти
 * с «Подбора отчётов» с несохранённым выбором — вопрос «Подбор не применён». Внизу — «Действия» и
 * «Готово»; «На весь экран» и свайпы по вкладкам — у окна карточки.
 */
export function ContractorCardWindow(props: ContractorCardProps) {
  const { id, initial, open, onClose, actions } = props;
  const t = useT();
  const { access } = useShell();
  const query = useQuery(contractorQuery(id));
  const c = query.data ?? null;
  const service = useQuery(serviceQuery(id)).data;
  const [tab, setTab] = useState<ContractorCardTab>(props.tab);
  const [pickDirty, setPickDirty] = useState(false);
  // Выбор «По месяцам» вкладки «Отчёты к сдаче» живёт, пока карточка открыта (прототип `st.rq`).
  const [monthsView, setMonthsView] = useState<MonthsCardView>(MONTHS_CARD_VIEW);
  const [leave, setLeave] = useState<{ go: () => void; open: boolean } | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const filesOn = useFilesTabOn();
  const regular = (c?.kind ?? initial?.kind) !== 'oneoff';
  // Переведённый из постоянных хранит начисления, долг и показатели прежних месяцев (доработки 25.12.2026, ч. 2, П2).
  const served = regular || !!c?.oneOffSince;
  const archived = (c?.serviceStatus ?? initial?.serviceStatus) === 'archived';
  const kpiOn = access.feature('indicators') && access.can('kpiView') && served;
  const tasksOn = access.feature('tasks');
  const projectsOn = access.feature('projects') && access.can('projView');
  const kpiCount = useKpiCardCount(id, kpiOn && !archived);
  const tasks = useQuery({ ...contractorTasksQuery(id), enabled: tasksOn }).data;
  const projects = useQuery({ ...contractorProjectsQuery(id), enabled: projectsOn }).data;
  const files = useQuery({ ...contractorFilesQuery(id), enabled: filesOn }).data;
  const overdue = c?.overdue ?? initial?.overdue ?? 0;
  const repView = access.can('repView');
  const moneyOn = useMoneyTabOn(c);
  const feeOn = access.feature('fee') && access.can('fee') && served;
  const feeDialogs = useFeeDialogs();
  // «Принять оплату» в шапке и пункты «Действий» о плате (прототип feeAccOk): долг и начисления — с сервера.
  const fees = useQuery({ ...contractorFeesQuery(id), enabled: feeOn }).data;
  const feeAccept = feeOn && !!fees?.canAccept;
  // Архивный с неоплаченными налогами (версия 223, П1): «Поступление» — пока есть что принять.
  const money = useQuery({
    ...contractorMoneyQuery(id, null),
    enabled: archived && moneyOn && access.can('money'),
  }).data;
  const receiveOk = access.can('money') && (!archived || !!money?.canReceive);

  const tabs: CardTab[] = [
    { id: 'main', label: t('cp.card.tab.main'), icon: 'building' },
    ...(repView
      ? [
          {
            id: 'reports',
            label: t('cp.card.tab.reports'),
            icon: 'file',
            ...(overdue
              ? { count: { value: overdue, tone: 'red', title: t('cp.card.overdue') } as const }
              : {}),
          } satisfies CardTab,
        ]
      : []),
    ...(regular && repView
      ? [{ id: 'pick', label: t('cp.card.tab.pick'), icon: 'list' } satisfies CardTab]
      : []),
    ...(moneyOn
      ? [{ id: 'money', label: t('cp.card.tab.money'), icon: 'wallet' } satisfies CardTab]
      : []),
    ...(feeOn ? [{ id: 'fee', label: t('cp.card.tab.fee'), icon: 'coins' } satisfies CardTab] : []),
    ...(projectsOn
      ? [
          {
            id: 'projects',
            label: t('cp.card.tab.projects'),
            icon: 'briefcase',
            ...(projects?.items.length ? { count: { value: projects.items.length } } : {}),
          } satisfies CardTab,
        ]
      : []),
    ...(tasksOn
      ? [
          {
            id: 'tasks',
            label: t('cp.card.tab.tasks'),
            icon: 'task',
            ...(tasks?.open ? { count: { value: tasks.open } } : {}),
          } satisfies CardTab,
        ]
      : []),
    ...(kpiOn
      ? [
          {
            id: 'kpi',
            label: t('cp.card.tab.kpi'),
            icon: 'gauge',
            ...(kpiCount ? { count: kpiCount } : {}),
          } satisfies CardTab,
        ]
      : []),
    ...(filesOn
      ? [
          {
            id: 'files',
            label: t('cp.card.tab.files'),
            icon: 'clip',
            ...(files?.total ? { count: { value: files.total } } : {}),
          } satisfies CardTab,
        ]
      : []),
    { id: 'hist', label: t('cp.card.tab.hist'), icon: 'history' },
  ];
  const shownTab = tabs.some((x) => x.id === tab) ? tab : 'main';

  // Несохранённый подбор не теряется молча: при уходе с вкладки и закрытии — вопрос (прототип pkLeave).
  const guard = (go: () => void) => {
    if (shownTab === 'pick' && pickDirty) setLeave({ go, open: true });
    else go();
  };
  const close = () => guard(onClose);
  const items = c
    ? actions(c, service, feeOn ? fees : undefined, money?.canReceive ? money.taxOwed : null)
    : [];
  const name = c?.name ?? initial?.name ?? '';
  const inn = c?.inn ?? initial?.inn ?? '';
  const regime = c ? c.regime?.name : initial?.regime;

  const title = name ? (
    <span className="inline-flex flex-wrap items-center gap-2">
      {name}
      {archived ? <Tag>{t('cp.card.archived')}</Tag> : null}
    </span>
  ) : (
    ''
  );
  const sub = name ? (
    <span data-cp-sub="">
      <CardSub
        t={t}
        inn={inn}
        regime={regime ?? null}
        paused={(c?.serviceStatus ?? initial?.serviceStatus) === 'paused'}
        oneoff={!regular}
        overdue={overdue}
      />
    </span>
  ) : null;

  return (
    <Modal
      open={open}
      onClose={close}
      kind="card"
      size="wide"
      title={title}
      label={name}
      sub={sub}
      head={
        feeAccept ? (
          <button
            type="button"
            data-cp-fee-accept=""
            title={t('fee.btn.accept')}
            aria-label={t('fee.btn.accept')}
            className={`${buttonClass('default', 'sm')} mr-1 flex-none self-center max-md:px-2`}
            onClick={() => feeDialogs.accept(id)}
          >
            <Icon name="wallet" size="sm" />
            <span className="max-md:hidden">{t('cp.card.fee_accept')}</span>
          </button>
        ) : null
      }
      tabs={{
        items: tabs,
        active: shownTab,
        onSelect: (next) => guard(() => setTab(next as ContractorCardTab)),
        label: t('cp.card.tabs'),
      }}
      footer={
        <>
          {items.length > 0 ? (
            <button
              type="button"
              data-cp-more=""
              title={t('cp.card.more')}
              className={`${buttonClass('default')} max-md:min-w-11 max-md:px-2.5`}
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              onClick={(e) => setMenu(menu ? null : e.currentTarget)}
            >
              <Icon name="more" size="sm" />
              <span className="max-md:hidden">{t('cp.card.more')}</span>
            </button>
          ) : null}
          <div className="flex-1" />
          {/* Главное действие вкладки (прототип v137 `foot`): «Готово» — только у «Подбора отчётов». */}
          {shownTab === 'pick' ? (
            <button type="button" data-cp-done="" className={buttonClass('cta')} onClick={close}>
              {t('btn.done')}
            </button>
          ) : null}
          {shownTab === 'money' && receiveOk ? (
            <ReceiveAction contractorId={id} label={t('cp.card.act.receive')} />
          ) : null}
          {shownTab === 'fee' && feeAccept ? (
            <button
              type="button"
              data-cp-act="fee"
              className={buttonClass('cta')}
              onClick={() => feeDialogs.accept(id)}
            >
              <Icon name="wallet" size="sm" />
              {t('cp.card.fee_accept')}
            </button>
          ) : null}
          {shownTab === 'tasks' && access.can('tasksCreate') && !archived ? (
            <TaskAction contractorId={id} label={t('cp.card.act.task')} />
          ) : null}
          {shownTab === 'projects' && projects?.canCreate && !archived ? (
            <ProjectAction contractor={{ id, name }} label={t('cp.card.act.project')} />
          ) : null}
        </>
      }
    >
      <div data-cp-card={id} data-cp-tab={shownTab} className="flex min-w-0 flex-col gap-3.5">
        {query.isError && !c ? <Note tone="bad">{t('cp.card.load_error')}</Note> : null}
        {!c && !query.isError && shownTab === 'main' ? (
          <div className="min-h-[200px]" aria-busy="true" data-cp-loading="" />
        ) : null}
        {c && shownTab === 'main' ? (
          <MainTab
            {...props}
            t={t}
            c={c}
            service={service}
            onPick={() => guard(() => setTab('pick'))}
            tabs={new Set(tabs.map((x) => x.id as ContractorCardTab))}
            onTab={setTab}
          />
        ) : null}
        {shownTab === 'reports' ? (
          <ReportsTab
            contractorId={id}
            archived={archived}
            view={monthsView}
            onView={setMonthsView}
          />
        ) : null}
        {shownTab === 'pick' ? <ReportPickTab contractorId={id} onDirty={setPickDirty} /> : null}
        {shownTab === 'money' ? <ContractorMoneyTab contractorId={id} /> : null}
        {shownTab === 'fee' ? (
          <ContractorFeesTab
            contractorId={id}
            onAccept={() => feeDialogs.accept(id)}
            onRemind={() => feeDialogs.remind(id)}
          />
        ) : null}
        {shownTab === 'projects' ? (
          <ContractorProjectsTab contractor={{ id, name: c?.name ?? initial?.name ?? '' }} />
        ) : null}
        {shownTab === 'tasks' ? <ContractorTasksTab contractorId={id} archived={archived} /> : null}
        {shownTab === 'kpi' ? <KpiCardTab contractorId={id} /> : null}
        {shownTab === 'files' ? (
          <ContractorFilesTab
            contractorId={id}
            name={c?.name ?? initial?.name ?? ''}
            archived={archived}
          />
        ) : null}
        {shownTab === 'hist' ? <HistoryTab t={t} id={id} /> : null}
      </div>
      {feeDialogs.dialogs}
      {menu && c ? (
        <ActionMenu
          items={items}
          place={{ anchor: menu }}
          label={t('cp.card.more')}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {leave ? (
        <ConfirmDialog
          open={leave.open}
          onClose={() => setLeave({ ...leave, open: false })}
          title={t('cp.card.pick_leave.title')}
          text={t('cp.card.pick_leave.text')}
          ok={t('cp.card.pick_leave.ok')}
          danger
          onConfirm={() => {
            setPickDirty(false);
            leave.go();
          }}
        />
      ) : null}
    </Modal>
  );
}

/** «Поступление» в подвале вкладки «Деньги на налоги» (прототип v137 `cp-f-in`): то же окно, что у вкладки. */
function ReceiveAction({ contractorId, label }: { contractorId: string; label: string }) {
  const { access } = useShell();
  const refresh = useMoneyRefresh();
  const [slot, setSlot] = useState<DialogSlot<null> | null>(null);
  return (
    <>
      <button
        type="button"
        data-cp-act="money"
        className={buttonClass('cta')}
        onClick={() => setSlot(openSlot(null))}
      >
        <Icon name="plus" size="sm" />
        {label}
      </button>
      {slot ? (
        <ReceiptDialog
          key={`foot-receive-${slot.n}`}
          contractorId={contractorId}
          preset={null}
          filesOn={access.feature('files')}
          canUpload={access.feature('files') && access.can('filesUpload')}
          open={slot.open}
          onClose={() => setSlot(closeSlot)}
          onDone={refresh}
        />
      ) : null}
    </>
  );
}

/** «Задача» в подвале вкладки «Задачи» (прототип v137 `cp-f-task`): новая задача по этому контрагенту. */
function TaskAction({ contractorId, label }: { contractorId: string; label: string }) {
  const tasks = useTaskActions();
  return (
    <>
      <button
        type="button"
        data-cp-act="tasks"
        className={buttonClass('cta')}
        onClick={() => tasks.newTask({ contractorId })}
      >
        <Icon name="plus" size="sm" />
        {label}
      </button>
      {tasks.dialogs}
    </>
  );
}

/** «Проект» в подвале вкладки «Проекты» (прототип v137 `cp-f-proj`): новый проект этого контрагента. */
function ProjectAction({
  contractor,
  label,
}: {
  contractor: { id: string; name: string };
  label: string;
}) {
  const projects = useProjectActions();
  return (
    <>
      <button
        type="button"
        data-cp-act="projects"
        className={buttonClass('cta')}
        onClick={() => projects.newProject(contractor)}
      >
        <Icon name="plus" size="sm" />
        {label}
      </button>
      {projects.dialogs}
    </>
  );
}

/** «ИНН … · режим · обслуживание приостановлено · разовый контрагент · просрочено отчётов: N». */
function CardSub({
  t,
  inn,
  regime,
  paused,
  oneoff,
  overdue,
}: {
  t: Translate;
  inn: string;
  regime: string | null;
  paused: boolean;
  oneoff: boolean;
  overdue: number;
}) {
  const [before, after] = t('cp.card.sub', {
    inn: '\u0000',
    regime: regime ?? t('cp.card.sub_no_regime'),
  }).split('\u0000');
  return (
    <>
      {before}
      <span className="font-mono">{inn}</span>
      {after}
      {paused ? (
        <>
          {' · '}
          <b className="text-warn-label">{t('cp.card.sub_paused')}</b>
        </>
      ) : null}
      {oneoff ? ` · ${t('cp.card.sub_oneoff')}` : null}
      {overdue ? (
        <>
          {' · '}
          <b className="text-danger-label">{t('cp.card.sub_overdue', { n: overdue })}</b>
        </>
      ) : null}
    </>
  );
}

/** «История» (прототип openCp, `st.tab==='hist'`): от новых к старым; у отчёта — «вид период ·». */
function HistoryTab({ t, id }: { t: Translate; id: string }) {
  const query = useQuery(contractorHistoryQuery(id));
  if (query.isError) return <Note tone="bad">{t('cp.card.load_error')}</Note>;
  const data = query.data;
  if (!data) return <div className="min-h-[200px]" aria-busy="true" data-cp-loading="" />;
  const items = data.items.map((e) => contractorHistoryItem(t, e, data.names));
  return (
    <Box>
      {items.length ? (
        <Timeline items={items} label={t('cp.card.tab.hist')} />
      ) : (
        <Faint>{t('cp.hist.empty')}</Faint>
      )}
    </Box>
  );
}
