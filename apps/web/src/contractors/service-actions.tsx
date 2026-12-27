'use client';

import { formatSomWithUnit, monthLabel, monthLabelGen, type TariffPeriod } from '@buhuchet/domain';
import {
  ContractorServiceSaved,
  ToOneoffImpact,
  type ArchiveContractorsResult,
  type ArchiveRestItem,
  type ContractorService,
  type ContractorUnarchived,
  type TaxRegime,
} from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  ConfirmDialog,
  Pill,
  RollbackDialog,
  StatusPill,
  useToast,
  type ActionEntry,
} from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api, callApi } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { RestDialog } from '../finance/finance-dialogs';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import { rollbackLabels, rollbackTitle, statusPillView } from '../status/status-view';
import { useSeatGuard } from './seat-dialog';
import { activeRegimesQuery, serviceQuery, useServiceRefresh } from './service-data';
import {
  ArchiveDialog,
  PauseServiceDialog,
  ResumeServiceDialog,
  ToOneoffDialog,
  ToRegularDialog,
  UnarchiveDialog,
  type ArchiveTarget,
} from './service-dialogs';
import { serviceMenuEntries, servicePlanNote, type ServiceMenuAction } from './service-menu';
import { servicePeriodsText } from './service-periods-text';

/** Контрагент для окон обслуживания: название, режим и текущая ставка (если видна плата). */
export interface ServiceContractor {
  id: string;
  name: string;
  regimeCode: string | null;
  tariff: { amount: number; period: TariffPeriod } | null;
}

type Dialog =
  | { kind: 'pause' | 'resume'; contractor: ServiceContractor; service: ContractorService }
  | {
      kind: 'toRegular';
      contractor: ServiceContractor;
      service: ContractorService;
      regimes: readonly TaxRegime[];
    }
  | {
      kind: 'toOneoff';
      contractor: ServiceContractor;
      service: ContractorService;
      impact: ToOneoffImpact;
    };

/** Окно «В архив»: кого и что сделать после (снять галочки списка). */
interface ArchiveSlot {
  list: readonly ArchiveTarget[];
  done?: (() => void) | undefined;
}

/**
 * Действия обслуживания контрагента (задача 2.12; прототип cpActions, pauseDlg, resumeDlg, unpauseCp,
 * rollbackDlg('svc'), archiveDlg, unarchiveCp, toRegularDlg): пункты меню «…» (`actions`), окна
 * (`dialogs` — поставить в разметку экрана), «Вернуть из архива» по номеру (`unarchive` — его же
 * вызывает форма «Новый контрагент» при ИНН архивного, docs/decisions.md п. А-5) и «В архив»
 * выбранных в списке (`archive`). Окна открываются по свежему обслуживанию с сервера. Карточку (2.11)
 * и список (2.10) подключают их задачи; `onRegular` — после перевода в постоянное обслуживание
 * открыть выбор отчётов.
 */
export function useServiceActions(
  options: {
    onRegular?: (contractorId: string) => void;
    onUnarchived?: (card: ContractorUnarchived) => void;
  } = {},
): {
  actions: (contractor: ServiceContractor, service: ContractorService) => ActionEntry[];
  /** «В архив» выбранных: после вопроса; `done` — снять галочки, когда отправлено. */
  archive: (contractors: readonly ArchiveTarget[], done?: () => void) => void;
  unarchive: (contractor: { id: string; name: string }) => Promise<void>;
  dialogs: ReactNode;
} {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useServiceRefresh();
  const { access } = useShell();
  const rights = {
    createCp: access.can('createCp'),
    cpPause: access.can('cpPause'),
    cpArchive: access.can('cpArchive'),
    rollback: access.can('rollback'),
  };
  const feeVisible = access.can('fee');
  const [dialog, setDialog] = useState<DialogSlot<Dialog> | null>(null);
  const [askCancel, setAskCancel] = useState<ContractorService | null>(null);
  const [rest, setRest] = useState<DialogSlot<ArchiveRestItem[]> | null>(null);
  const [toArchive, setToArchive] = useState<DialogSlot<ArchiveSlot> | null>(null);
  const [fromArchive, setFromArchive] = useState<DialogSlot<{
    name: string;
    service: ContractorService;
  }> | null>(null);
  const [back, setBack] = useState<DialogSlot<{
    contractor: ServiceContractor;
    service: ContractorService;
  }> | null>(null);
  const [fill, setFill] = useState<ReadonlySet<string>>(() => new Set());
  const [backBusy, setBackBusy] = useState(false);
  const [backError, setBackError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const seat = useSeatGuard();

  const fresh = (id: string) => client.fetchQuery({ ...serviceQuery(id), staleTime: 0 });
  /** После действия: обслуживание — в кэш, карточка, списки и отчёты — перечитать. */
  const applied = (saved: ContractorServiceSaved) => {
    client.setQueryData(serviceQuery(saved.service.id).queryKey, saved.service);
    refresh();
  };
  /** Окно открывается по свежему обслуживанию: версия и запланированное — как на сервере. */
  const load = async <T,>(fetch: () => Promise<T>): Promise<T | null> => {
    if (pending) return null;
    setPending(true);
    try {
      return await fetch();
    } catch (e) {
      toast(failText(e), { bad: true });
      return null;
    } finally {
      setPending(false);
    }
  };

  /** «Что изменится» окна «Перевести в разовые» — по свежим отчётам и долгу. */
  const oneoffImpact = async (id: string): Promise<ToOneoffImpact> => {
    const res = await callApi(() =>
      api.api.contractors[':id']['to-oneoff'].$get({ param: { id } }),
    );
    if (!res.ok) throw new Error(errorText(res.error));
    return ToOneoffImpact.parse(res.data);
  };

  const open = async (
    kind: 'pause' | 'resume' | 'toRegular' | 'toOneoff',
    contractor: ServiceContractor,
  ) => {
    if (kind === 'toOneoff') {
      const data = await load(() =>
        Promise.all([fresh(contractor.id), oneoffImpact(contractor.id)]),
      );
      if (data) {
        setDialog(openSlot<Dialog>({ kind, contractor, service: data[0], impact: data[1] }));
      }
      return;
    }
    if (kind === 'toRegular') {
      const data = await load(() =>
        Promise.all([fresh(contractor.id), client.fetchQuery(activeRegimesQuery)]),
      );
      if (data) {
        setDialog(openSlot<Dialog>({ kind, contractor, service: data[0], regimes: data[1] }));
      }
      return;
    }
    const service = await load(() => fresh(contractor.id));
    if (service) setDialog(openSlot<Dialog>({ kind, contractor, service }));
  };

  const cancelPause = async (service: ContractorService) => {
    const res = await callApi(() =>
      api.api.contractors[':id'].pause.cancel.$post({
        param: { id: service.id },
        json: { version: service.version },
      }),
    );
    if (!res.ok) {
      refresh();
      return toast(errorText(res.error), { bad: true });
    }
    const saved = ContractorServiceSaved.safeParse(res.data);
    if (saved.success) applied(saved.data);
    else refresh();
    toast(t('svc.cancel.done'), { icon: 'check' });
  };

  const rollback = async (reason: string) => {
    if (!back) return;
    setBackBusy(true);
    const { service } = back.data;
    const res = await callApi(() =>
      api.api.contractors[':id'].pause.rollback.$post({
        param: { id: service.id },
        json: { reason, fill: [...fill], version: service.version },
      }),
    );
    setBackBusy(false);
    if (!res.ok) return setBackError(errorText(res.error));
    const saved = ContractorServiceSaved.safeParse(res.data);
    if (saved.success) applied(saved.data);
    else refresh();
    setBack(closeSlot);
    toast(t('svc.rollback.done'), { icon: 'history' });
  };

  const archived = ({ rest: left, debt }: ArchiveContractorsResult) => {
    refresh();
    // Остаток денег у отправленных в архив (задача 2.20; прототип archiveDlg и restDlg).
    if (left?.items) return setRest(openSlot(left.items));
    toast(
      left
        ? t('fin.rest.owner_decides', { amount: formatSomWithUnit(left.total) })
        : debt
          ? t('svc.archive.done_debt', { amount: formatSomWithUnit(debt) })
          : t('svc.archive.done'),
      { icon: 'archive' },
    );
  };

  const unarchive = async (contractor: { id: string; name: string }) => {
    // Возвращённый занимает место в пакете (прототип v152: unarchiveCp → seatOk).
    if (!(await seat.ask())) return;
    const service = await load(() => fresh(contractor.id));
    if (service) setFromArchive(openSlot({ name: contractor.name, service }));
  };
  const unarchived = (card: ContractorUnarchived) => {
    client.setQueryData(serviceQuery(card.id).queryKey, card.service);
    refresh();
    toast(
      card.kind === 'oneoff'
        ? t('svc.unarchive.done')
        : t('svc.unarchive.done_open', { n: card.effect.open }),
      { icon: 'refresh' },
    );
    if (card.nextCard) toast(t('rereg.unarchived', { name: card.nextCard }), { icon: 'info' });
    options.onUnarchived?.(card);
  };

  const actions = (contractor: ServiceContractor, service: ContractorService) => {
    const run: Record<ServiceMenuAction, (s: ContractorService) => void> = {
      toRegular: () => void open('toRegular', contractor),
      toOneoff: () => void open('toOneoff', contractor),
      cancelPause: setAskCancel,
      changeResume: () => void open('resume', contractor),
      pause: () => void open('pause', contractor),
      resume: () => void open('resume', contractor),
      rollback: (s) => {
        // Откат — по свежему обслуживанию: пропущенные месяцы отмечены «досоздать» все сразу.
        void load(() => fresh(s.id)).then((next) => {
          if (!next) return;
          setFill(new Set(next.skipped));
          setBackError(undefined);
          setBack(openSlot({ contractor, service: next }));
        });
      },
      archive: (s) =>
        setToArchive(
          openSlot<ArchiveSlot>({
            list: [
              {
                id: contractor.id,
                name: contractor.name,
                oneOff: s.kind === 'oneoff',
                start: s.periods[0]?.from,
              },
            ],
          }),
        ),
      unarchive: () => void unarchive(contractor),
    };
    return serviceMenuEntries({ service, rights, t, run });
  };

  const dialogKey = (d: DialogSlot<Dialog>) => `svc-${d.data.kind}-${d.n}`;
  const dialogProps = (d: DialogSlot<Dialog>) => ({
    name: d.data.contractor.name,
    service: d.data.service,
    open: d.open,
    onClose: () => setDialog(closeSlot),
    onDone: applied,
  });

  const skipped = back?.data.service.skipped ?? [];
  const dialogs = (
    <>
      {seat.node}
      {dialog?.data.kind === 'pause' ? (
        <PauseServiceDialog key={dialogKey(dialog)} {...dialogProps(dialog)} />
      ) : null}
      {dialog?.data.kind === 'resume' ? (
        <ResumeServiceDialog
          key={dialogKey(dialog)}
          {...dialogProps(dialog)}
          tariff={feeVisible ? dialog.data.contractor.tariff : null}
        />
      ) : null}
      {dialog?.data.kind === 'toRegular' ? (
        <ToRegularDialog
          key={dialogKey(dialog)}
          {...dialogProps(dialog)}
          regimeCode={dialog.data.contractor.regimeCode}
          regimes={dialog.data.regimes}
          feeVisible={feeVisible}
          canTariff={access.can('tariff')}
          tariff={feeVisible ? dialog.data.contractor.tariff : null}
          onDone={(saved) => {
            applied(saved);
            options.onRegular?.(saved.service.id);
          }}
        />
      ) : null}
      {dialog?.data.kind === 'toOneoff' ? (
        <ToOneoffDialog
          key={dialogKey(dialog)}
          {...dialogProps(dialog)}
          impact={dialog.data.impact}
        />
      ) : null}
      <ConfirmDialog
        open={askCancel !== null}
        onClose={() => setAskCancel(null)}
        title={t('svc.cancel.title')}
        text={
          askCancel?.plannedPause?.resume
            ? t('svc.cancel.text_resume', {
                month: monthLabelGen(askCancel.plannedPause.from),
                resume: monthLabelGen(askCancel.plannedPause.resume),
              })
            : t('svc.cancel.text', {
                month: askCancel?.plannedPause ? monthLabelGen(askCancel.plannedPause.from) : '',
              })
        }
        ok={t('svc.cancel.ok')}
        onConfirm={() => askCancel && void cancelPause(askCancel)}
      />
      {toArchive ? (
        <ArchiveDialog
          key={`svc-archive-${toArchive.n}`}
          targets={toArchive.data.list}
          open={toArchive.open}
          onClose={() => setToArchive(closeSlot)}
          onDone={(result) => {
            toArchive.data.done?.();
            archived(result);
          }}
        />
      ) : null}
      {fromArchive ? (
        <UnarchiveDialog
          key={`svc-unarchive-${fromArchive.n}`}
          name={fromArchive.data.name}
          service={fromArchive.data.service}
          open={fromArchive.open}
          onClose={() => setFromArchive(closeSlot)}
          onDone={unarchived}
          onFail={(error) => seat.fromError(error)}
        />
      ) : null}
      {back ? (
        <RollbackDialog
          key={`svc-back-${back.n}`}
          open={back.open}
          onClose={() => setBack(closeSlot)}
          title={rollbackTitle(t, 'service', 'paused', 'active')}
          sub={back.data.contractor.name}
          consequences={t('svc.rollback.note')}
          extra={
            skipped.length ? (
              <div className="flex flex-col gap-1">
                <div className="text-[12px] font-semibold text-muted">
                  {t('svc.rollback.skipped')}
                </div>
                {skipped.map((m) => (
                  <CheckRow
                    key={m}
                    kind="check"
                    data-service-fill={m}
                    checked={fill.has(m)}
                    onChange={(on) =>
                      setFill((f) => {
                        const next = new Set(f);
                        if (on) next.add(m);
                        else next.delete(m);
                        return next;
                      })
                    }
                    label={t('svc.rollback.month', { month: monthLabel(m) })}
                  />
                ))}
              </div>
            ) : null
          }
          busy={backBusy}
          error={backError}
          labels={rollbackLabels(t)}
          onConfirm={(reason) => void rollback(reason)}
        />
      ) : null}
      {rest ? (
        <RestDialog
          key={`svc-rest-${rest.n}`}
          items={rest.data}
          open={rest.open}
          onClose={() => setRest(closeSlot)}
        />
      ) : null}
    </>
  );

  return {
    actions,
    archive: (list, done) => setToArchive(openSlot<ArchiveSlot>({ list, done })),
    unarchive,
    dialogs,
  };
}

/**
 * Блок «Статус обслуживания» карточки контрагента (прототип contractor-card: метка статуса, «Периоды
 * обслуживания: 01.2026–10.2026, 05.2027–…»). Отметку запланированного карточка показывает под шкалой
 * (`ServicePlanNote`), поэтому здесь её можно выключить (`plan={false}`).
 */
export function ServiceStatusBlock({
  service,
  onCancelPause,
  plan = true,
}: {
  service: ContractorService;
  /** «Отменить приостановку» у отметки; null — кнопки нет (нет прав). */
  onCancelPause: (() => void) | null;
  plan?: boolean;
}) {
  const t = useT();
  const pill = statusPillView(t, 'service', service.status);
  return (
    <div data-service-block="" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill label={pill.label} tone={pill.tone} icon={pill.icon} />
        {service.kind === 'regular' ? (
          <span className="text-[12.5px] text-muted">
            {service.periodsText
              ? t('svc.periods', { text: servicePeriodsText(t, service) })
              : t('svc.periods.none')}
          </span>
        ) : null}
      </div>
      {plan ? <ServicePlanNote service={service} onCancelPause={onCancelPause} /> : null}
    </div>
  );
}

/**
 * Отметка запланированного (ui/status-scale.js `svcPlanNote`): приостановка — жёлтой меткой и кнопкой
 * «Отменить приостановку» (с правом «Откат статусов»), возобновление — синей.
 */
export function ServicePlanNote({
  service,
  onCancelPause,
}: {
  service: ContractorService;
  onCancelPause: (() => void) | null;
}) {
  const t = useT();
  const plan = servicePlanNote(t, service);
  if (!plan) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Pill
        size="sm"
        tone={plan.kind === 'pause' ? 'warn' : 'info'}
        icon={plan.kind === 'pause' ? 'pause' : 'play'}
      >
        {plan.text}
      </Pill>
      {plan.kind === 'pause' && onCancelPause ? (
        <button
          type="button"
          data-service-unpause=""
          className={buttonClass('default', 'sm')}
          onClick={onCancelPause}
        >
          {t('svc.menu.cancel_pause')}
        </button>
      ) : null}
    </div>
  );
}
