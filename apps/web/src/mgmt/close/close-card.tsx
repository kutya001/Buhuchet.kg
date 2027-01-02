'use client';

import { formatDateRu, formatMomentRu, formatSom, monthLabel } from '@buhuchet/domain';
import {
  CLOSING_TABS,
  type ClosingCard,
  type ClosingCondition,
  type ClosingTabId,
} from '@buhuchet/shared';
import {
  ActionMenu,
  Box,
  buttonClass,
  CheckRow,
  Hint,
  Icon,
  KeyValues,
  MiniTable,
  Modal,
  Note,
  Pill,
  ReasonButton,
  Segments,
  useToast,
  type ActionEntry,
  type MenuPlace,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { useErrorText, useFailText, useT } from '../../l10n/provider';
import { useKpiEntry } from '../../kpi/kpi-entry';
import { useReportActions } from '../../reports/report-actions';
import { PastReportsButton } from '../../reports/past-button';
import { tabHref } from '../../shell/modules';
import { tabSubStore } from '../../shell/tab-sub';
import { useTaskActions } from '../../tasks/task-actions';
import { setCalendar } from '../cal/data';
import { firmAccountQuery } from '../money-data';
import { useMoneyWindows } from '../ops/windows';
import { usePayWindows } from '../pay/windows';
import { StatePill } from './close-columns';
import {
  closingCardQuery,
  closingOfMonth,
  setClosingAccess,
  useClosingRefresh,
} from './close-data';
import { LineDialog } from './close-dialogs';
import { RowsSection, TotalsSection, type ExpLine } from './close-sections';
import {
  CONDITION_TAB,
  conditionText,
  conditionTitle,
  monthCap,
  sectionName,
  TOTAL_VIEW,
} from './close-texts';

type Tab = 'sum' | ClosingTabId;
type Section = ClosingCard['access'][number]['section'];

export interface ClosingCardActions {
  menu: (d: ClosingCard, inDoc: boolean) => ActionEntry[];
  close: (d: ClosingCard) => void;
  reopen: (d: ClosingCard) => void;
  access: (d: ClosingCard, section: Section) => void;
  accept: (d: ClosingCard) => void;
  move: (d: { id: string }) => void;
  openDoc: (id: string) => void;
}

/**
 * Записи, открытые поверх документа (отчёт, задача, показатели), меняют его цифры: после их записи экраны отмечают
 * свои данные устаревшими — вместе с ними перечитать и документ.
 */
function useFollowWrites(active: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = client.getQueryCache().subscribe((e) => {
      if (e.type !== 'updated' || e.action.type !== 'invalidate') return;
      if (e.query.queryKey[0] === 'mgmt' || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void client.invalidateQueries({ queryKey: ['mgmt', 'closing'] });
      }, 50);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [active, client]);
}

/** Документ «Закрытие № N» (прототип v229 `mcDlg`): условия, доступ по разделам, что изменилось и вся статистика месяца. */
export function ClosingCardDialog({
  id,
  open,
  onClose,
  actions,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
  actions: ClosingCardActions;
}) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const failText = useFailText();
  const errorText = useErrorText();
  const refresh = useClosingRefresh();
  const { data: d, error } = useQuery({ ...closingCardQuery(id), enabled: open });
  useFollowWrites(open);
  const [tab, setTab] = useState<Tab>('sum');
  const [menu, setMenu] = useState<MenuPlace | null>(null);
  const [line, setLine] = useState<DialogSlot<ExpLine> | null>(null);
  const [busy, setBusy] = useState(false);
  const reports = useReportActions();
  const tasks = useTaskActions();
  const kpi = useKpiEntry();
  const windows = useMoneyWindows();
  const pay = usePayWindows();
  const client = useQueryClient();

  const closed = d?.status === 'closed';
  const show = (x: Tab) => {
    setTab(x);
    requestAnimationFrame(() =>
      document
        .querySelector(`[data-mac-doc="${id}"] [data-mac-tabs]`)
        ?.scrollIntoView({ block: 'nearest' }),
    );
  };
  // Окно закрывается самим переходом: `onClose()` снял бы запись окна через «Назад» и отменил бы переход.
  const go = (to: string) => router.replace(tabHref('ma', to));

  const reconcile = (key: string) =>
    void client
      .fetchQuery({ ...firmAccountQuery(key), staleTime: 0 })
      .then(windows.reconcile)
      .catch((e: unknown) => toast(failText(e), { bad: true }));

  /** Кнопка невыполненного условия (прототип `mcConds`: `b`, `run`, `sec`). */
  const conditionAction = (c: ClosingCondition): { label: string; run: () => void } | null => {
    if (!d || c.ok) return null;
    switch (c.key) {
      case 'prev':
        return {
          label: t('mac.go.open'),
          run: () =>
            void closingOfMonth(c.month ?? '')
              .then((prev) => prev && actions.openDoc(prev))
              .catch((e: unknown) => toast(failText(e), { bad: true })),
        };
      case 'pay':
        return d.can.pay
          ? {
              label: t(c.sheet === 'none' ? 'mac.go.pay' : 'mac.go.sheet'),
              run: () => {
                if (c.sheet !== 'none') return pay.sheet(d.month);
                // Документа ещё нет — сразу раздел «Документы», а не «Обзор» (прототип `S.maPay='docs'`).
                tabSubStore.set('ma', 'pay', 'docs');
                go('pay');
              },
            }
          : null;
      case 'task':
        return d.can.close
          ? { label: t('mac.go.move'), run: () => actions.move(d) }
          : { label: t('mac.go.show'), run: () => show('task') };
      case 'rep':
      case 'kpi':
        return { label: t('mac.go.show'), run: () => show(CONDITION_TAB[c.key]!) };
      case 'rec':
        return d.can.edit && c.account
          ? { label: t('mac.go.reconcile'), run: () => reconcile(c.account!) }
          : null;
      case 'acc':
        return d.can.edit ? { label: t('mac.go.account'), run: () => windows.noAccount() } : null;
      case 'bill':
        return {
          label: t('mac.go.calendar'),
          run: () => {
            setCalendar({ view: 'm', month: d.month, day: '' });
            go('cal');
          },
        };
      default:
        return null;
    }
  };

  const shut = async (s: Section) => {
    if (!d || busy) return;
    setBusy(true);
    const res = await setClosingAccess(d.id, {
      version: d.version,
      section: s,
      open: false,
      reason: '',
    });
    setBusy(false);
    refresh();
    if (!res.ok) {
      const broken = d.broken.find((x) => x.section === s);
      const text =
        res.error.code === 'closing_section_broken' && broken
          ? t('mac.access_broken', {
              name: sectionName(t, s),
              text: conditionText(t, { ...broken.condition, ok: false }),
            })
          : errorText(res.error);
      return toast(text, { icon: 'lock', bad: true });
    }
    toast(t('mac.access_shut', { name: sectionName(t, s) }), { icon: 'lock' });
  };

  const tabs: Record<Tab, number | null> = {
    sum: null,
    exp: null,
    ops: d?.counts.ops ?? 0,
    rep: d?.counts.reports ?? 0,
    task: d?.counts.tasks ?? 0,
    kpi: null,
    cp: d?.counts.contractors ?? 0,
  };
  const shownTabs: Tab[] = [
    'sum',
    ...CLOSING_TABS.filter((x) => (x === 'task' ? d?.can.tasks : x === 'kpi' ? d?.can.kpi : true)),
  ];

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="wide"
        title={d ? t('mac.doc', { n: d.number }) : t('tab.ma.close')}
        sub={d ? monthCap(d.month) : undefined}
        footer={
          <>
            {d ? (
              <button
                type="button"
                data-mac-more=""
                className={buttonClass('ghost')}
                onClick={(e) => setMenu({ anchor: e.currentTarget })}
              >
                <Icon name="more" size="sm" />
                {t('mac.more')}
              </button>
            ) : null}
            <div className="flex-1" />
            {d && !closed && d.can.close ? (
              <ReasonButton
                data-mac-close=""
                className={buttonClass('cta')}
                why={d.progress.ready ? null : t('mac.close_off')}
                onClick={() => actions.close(d)}
              >
                <Icon name="lock" size="sm" />
                {t('mac.close')}
              </ReasonButton>
            ) : (
              <button type="button" className={buttonClass('cta')} onClick={onClose}>
                {t('mac.done')}
              </button>
            )}
          </>
        }
      >
        {error && !d ? <Note tone="bad">{failText(error)}</Note> : null}
        {!d && !error ? <div aria-busy="true" className="min-h-60" /> : null}
        {d ? (
          <div className="flex flex-col gap-3.5" data-mac-doc={d.id}>
            <div className="rounded-xl border border-line bg-raised px-4 py-3">
              <KeyValues
                items={[
                  { id: 'month', label: t('mac.kv.month'), value: monthCap(d.month) },
                  {
                    id: 'state',
                    label: t('mac.kv.state'),
                    value: <StatePill t={t} state={d.state} />,
                  },
                  closed
                    ? { id: 'by', label: t('mac.kv.by'), value: d.closedBy ?? '—' }
                    : {
                        id: 'cond',
                        label: t('mac.kv.conditions'),
                        value: t('mac.of', { n: d.progress.done, total: d.progress.total }),
                      },
                  ...(closed && d.closedOn
                    ? [{ id: 'on', label: t('mac.kv.date'), value: formatDateRu(d.closedOn) }]
                    : []),
                  {
                    id: 'rep',
                    label: t('mac.sn.rep'),
                    value: t('mac.of', {
                      n: d.figures.reportsDone,
                      total: d.figures.reportsDone + d.figures.reportsOpen,
                    }),
                  },
                  { id: 'task', label: t('mac.sn.task'), value: String(d.figures.tasksDone) },
                  { id: 'cp', label: t('mac.sn.cp'), value: String(d.figures.contractors) },
                ]}
              />
            </div>
            {closed ? (
              <AccessBox
                d={d}
                busy={busy}
                onOpen={(s) => actions.access(d, s)}
                onShut={(s) => void shut(s)}
                onReopen={() =>
                  d.later
                    ? toast(t('mac.reopen_later_section', { month: monthLabel(d.later) }), {
                        icon: 'lock',
                        bad: true,
                      })
                    : actions.reopen(d)
                }
              />
            ) : null}
            {d.broken.length ? (
              <Note tone="warn">
                {t('mac.broken_note', {
                  text: d.broken
                    .map(
                      (x) =>
                        `${sectionName(t, x.section)}: ${conditionText(t, { ...x.condition, ok: false })}`,
                    )
                    .join('. '),
                })}
              </Note>
            ) : null}
            {d.diff.length ? <DiffBox d={d} onAccept={() => actions.accept(d)} /> : null}
            {d.status === 'reopened' ? (
              <Note icon="edit">{t('mac.reopened_note', { reason: d.reason })}</Note>
            ) : null}
            {closed ? null : (
              <Box
                title={t('mac.need')}
                actions={
                  <Pill tone={d.progress.ready ? 'ok' : 'warn'} size="sm">
                    {d.progress.ready
                      ? t('mac.need_ok')
                      : t('mac.need_left', { n: d.progress.total - d.progress.done })}
                  </Pill>
                }
              >
                <ul className="m-0 flex list-none flex-col p-0">
                  {d.conditions.map((c) => {
                    const act = conditionAction(c);
                    const look = c.ok
                      ? (['check', 'bg-ok-bg text-ok'] as const)
                      : c.warning
                        ? (['alert', 'bg-warn-bg text-warn'] as const)
                        : (['x', 'bg-danger-bg text-danger'] as const);
                    return (
                      <li
                        key={c.key}
                        data-mac-cond={c.key}
                        data-ok={c.ok ? '' : undefined}
                        className="flex items-center gap-3 border-b border-line py-2 last:border-b-0"
                      >
                        <span
                          className={`flex h-7 w-7 flex-none items-center justify-center rounded-lg ${look[1]}`}
                        >
                          <Icon name={look[0]} size="sm" />
                        </span>
                        <span className="min-w-0 grow">
                          <span className="block text-[13px] font-semibold">
                            {conditionTitle(t, c)}
                          </span>
                          {c.ok ? null : (
                            <span className="text-[12px] text-muted">{conditionText(t, c)}</span>
                          )}
                        </span>
                        {act ? (
                          <button
                            type="button"
                            data-mac-go={c.key}
                            className={buttonClass('default', 'sm')}
                            onClick={act.run}
                          >
                            {act.label}
                          </button>
                        ) : null}
                        {c.key === 'rep' && !c.ok ? (
                          <PastReportsButton dueMonth={d.month.slice(0, 7)} />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </Box>
            )}
            <div data-mac-tabs="" className="max-w-full overflow-x-auto">
              <Segments<Tab>
                label={t('mac.kv.month')}
                value={tab}
                onChange={setTab}
                options={shownTabs.map((x) => ({
                  value: x,
                  label: tabs[x] ? `${t(`mac.tab.${x}`)} ${tabs[x]}` : t(`mac.tab.${x}`),
                }))}
              />
            </div>
            {tab === 'sum' ? (
              <TotalsSection d={d} onTab={setTab} />
            ) : (
              <RowsSection
                key={tab}
                d={d}
                tab={tab}
                open={{
                  report: (x) => reports.openCard({ id: x }),
                  task: tasks.openById,
                  kpi: (x) => void kpi.open(x, d.month),
                  line: (x) => setLine(openSlot(x)),
                  op: windows.openOp,
                  move: () => actions.move(d),
                }}
              />
            )}
          </div>
        ) : null}
      </Modal>
      {menu && d ? (
        <ActionMenu
          items={actions.menu(d, true)}
          place={menu}
          label={t('mac.more')}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {line && d ? (
        <LineDialog
          key={`line-${line.n}`}
          open={line.open}
          onClose={() => setLine(closeSlot)}
          month={d.month}
          line={line.data}
        />
      ) : null}
      {reports.dialogs}
      {tasks.dialogs}
      {kpi.dialog}
      {windows.dialogs}
      {pay.dialogs}
    </>
  );
}

/** «Доступ к закрытому месяцу» (прототип `mcAccBox`): переключатель у раздела, весь месяц — кнопкой. */
function AccessBox({
  d,
  busy,
  onOpen,
  onShut,
  onReopen,
}: {
  d: ClosingCard;
  busy: boolean;
  onOpen: (s: Section) => void;
  onShut: (s: Section) => void;
  onReopen: () => void;
}) {
  const t = useT();
  const n = d.access.filter((x) => x.open).length;
  return (
    <Box
      title={t('mac.access')}
      actions={
        <Pill tone={n ? 'warn' : 'ok'} size="sm">
          {n ? t('mac.access_open', { n, total: d.access.length }) : t('mac.access_all')}
        </Pill>
      }
    >
      <div className="grid grid-cols-2 gap-x-6 max-md:grid-cols-1" data-mac-access="">
        {d.access.map(({ section, open }) => (
          <CheckRow
            key={section}
            checked={!!open}
            disabled={!d.can.open || busy}
            data-mac-section={section}
            onChange={(on) => (on ? onOpen(section) : onShut(section))}
            label={sectionName(t, section)}
          >
            <Hint>
              {open
                ? t('mac.access_by', {
                    name: open.by,
                    date: formatMomentRu(new Date(open.at)),
                    reason: open.reason,
                  })
                : t(`mac.sec.${section}_hint`)}
            </Hint>
          </CheckRow>
        ))}
      </div>
      {d.can.open ? (
        <div className="flex items-center gap-3 max-md:flex-col max-md:items-stretch">
          <div className="grow">
            <Hint>{t('mac.access_hint')}</Hint>
          </div>
          <button
            type="button"
            data-mac-reopen=""
            className={buttonClass('default', 'sm')}
            onClick={onReopen}
          >
            <Icon name="edit" size="sm" />
            {t('mac.reopen')}
          </button>
        </div>
      ) : (
        <Hint>{t('mac.access_owner')}</Hint>
      )}
    </Box>
  );
}

/** «Изменилось после закрытия»: итог при закрытии, сейчас и разница. */
function DiffBox({ d, onAccept }: { d: ClosingCard; onAccept: () => void }) {
  const t = useT();
  return (
    <Box
      title={t('mac.diff')}
      actions={
        d.can.open ? (
          <ReasonButton
            data-mac-accept=""
            className={buttonClass('default', 'sm')}
            why={d.broken.length ? t('mac.accept_off') : null}
            onClick={onAccept}
          >
            <Icon name="check" size="sm" />
            {t('mac.accept')}
          </ReasonButton>
        ) : null
      }
    >
      <MiniTable
        label={t('mac.diff')}
        empty="—"
        columns={[
          { key: 'name', label: t('mac.diff.total') },
          { key: 'from', label: t('mac.diff.from'), numeric: true },
          { key: 'to', label: t('mac.diff.to'), numeric: true },
          { key: 'delta', label: t('mac.diff.delta'), numeric: true },
        ]}
        rows={d.diff.map((x) => {
          const [label, money] = TOTAL_VIEW[x.key as keyof typeof TOTAL_VIEW];
          const f = (v: number) => (money ? formatSom(v) : String(v));
          const delta = x.to - x.from;
          return {
            key: x.key,
            cells: {
              name: t(label),
              from: f(x.from),
              to: <b>{f(x.to)}</b>,
              delta: `${delta > 0 ? '+' : '−'}${f(Math.abs(delta))}`,
            },
          };
        })}
      />
    </Box>
  );
}
