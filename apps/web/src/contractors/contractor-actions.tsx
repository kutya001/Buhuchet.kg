'use client';

import {
  bishkekDate,
  CP_FILL_MAX,
  scopeOf,
  type ContractorKind,
  type PhoneCode,
} from '@buhuchet/domain';
import type { PlannedChange, Contractor, ContractorFees, ContractorRow } from '@buhuchet/shared';
import {
  ConfirmDialog,
  useToast,
  type ActionEntry,
  type BoardValue,
  type GridBulkAction,
} from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api, ApiFailure, callApi } from '../api-client';
import { useEnablePages } from '../contractor-page/page-box';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useFinanceRefresh } from '../finance/finance-data';
import { FeeRefundDialog } from '../finance/refund-dialog';
import { useSinceNext } from './since';
import { ServiceDialog } from '../finance/service-dialogs';
import { useFeeDialogs } from '../fees/fee-dialogs';
import { feeMenuEntries, feeRefundEntries, type FeeMenuContractor } from '../fees/fee-menu';
import { useErrorText, useT } from '../l10n/provider';
import { useMoneyRefresh } from '../money/tax-data';
import { ReceiptDialog } from '../money/tax-dialogs';
import { useProjectActions } from '../projects/project-actions';
import { responsibleOptionsQuery } from '../reports/reports-data';
import { useShell } from '../shell/context';
import { phoneCodesQuery } from '../staff/staff-data';
import { BaseChangesDialog } from './base-changes';
import { BulkFillDialog, fillCurrent } from './bulk-fill-dialog';
import type { FillCurrentRow } from './bulk-fill-model';
import { BulkParamsDialog } from './bulk-params-dialog';
import { closeContractorCard, openContractorCard, useContractorCardRequest } from './card-store';
import { ContractorCardWindow, type ContractorCardProps } from './contractor-card';
import { contractorMove } from './contractor-board';
import { contractorQuery, formOptionsQuery, useContractorsRefresh } from './contractor-data';
import { EditContractorDialog, type BaseChanges } from './contractor-edit';
import { NewContractorDialog } from './contractor-form';
import { RegdocsDialog } from './contractor-regdocs';
import type { RegdocsPrefill } from './contractor-regdocs-model';
import type { ReregPrefill } from './contractor-rereg-model';
import {
  archivedReceiptEntries,
  contractorMenuEntries,
  menuContractorOf,
  newProjectMenuEntries,
  oneOffMenuEntries,
  rowService,
  type MenuContractor,
} from './contractor-menu';
import { ResponsibleDialog, type ResponsibleTarget } from './responsible-dialogs';
import { useSeatGuard } from './seat-dialog';
import { useServiceActions, type ServiceContractor } from './service-actions';

/** Пункты карточки, которые даёт `useContractorActions` (остальное карточка берёт сама). */
type CardActions = Pick<
  ContractorCardProps,
  'actions' | 'serviceActions' | 'onResponsible' | 'onEdit' | 'onCancelPause'
>;

/** Окно «Новый контрагент»: вид и, из «Из свидетельства и выписки», документы и итог распознавания. */
interface NewContractorSlot {
  kind: ContractorKind;
  pre?: RegdocsPrefill;
  rereg?: ReregPrefill;
}

/** «Изменить» карточку или её запланированную перемену. */
interface EditSlot {
  id: string;
  plan: PlannedChange | undefined;
}

/** «Сменить ответственного» одному или выбранным; `done` — снять галочки списка. */
interface RespTargets {
  targets: ResponsibleTarget[];
  done?: () => void;
}

const serviceOf = (c: Contractor): ServiceContractor => ({
  id: c.id,
  name: c.name,
  regimeCode: c.regime?.code ?? null,
  tariff: c.tariff ? { amount: c.tariff.amount, period: c.tariff.period } : null,
});

/** Плата за обслуживание карточки для пунктов меню: по вкладке «Обслуживание» (долг, начисления). */
const feeOfCard = (c: Contractor, f: ContractorFees | undefined): FeeMenuContractor | null =>
  f
    ? {
        archived: c.serviceStatus === 'archived',
        feeDebt: c.serviceStatus === 'archived' ? f.owed : f.debt,
        charged: f.months.some((m) => m.charge > 0),
      }
    : null;

/** Окно «Заполнить по списку»: текущие значения выбранных или, если выбрано больше предела, их число. */
interface FillSlot {
  rows: FillCurrentRow[];
  over?: number;
  codes: PhoneCode[];
  done: () => void;
}

/**
 * Действия с контрагентом (прототип modules/contractors.js — cpActions, respDlg, archiveDlg, массовые
 * действия списка; modules/contractor-card.js — кнопка «Действия» карточки): пункты меню «…» строки,
 * массовые «Назначить ответственного», «Включить страницу» и «В архив», окна «Новый контрагент» и
 * «Из свидетельства и выписки» (из него — «Новый контрагент», заполненный по документам),
 * пункты карточки и все их окна (`dialogs` — поставить в разметку). Карточка открывается через
 * `openContractorCard` — её рисует `ContractorCardHost` оболочки. Права — как в прототипе; сервер
 * проверяет их ещё раз.
 */

export function useContractorActions(): {
  actions: (r: ContractorRow) => ActionEntry[];
  bulk: GridBulkAction<ContractorRow>[] | undefined;
  /** Перенос карточки на доске (прототип `cpKanban.drop`): смена ответственного после вопроса. */
  drop: (r: ContractorRow, key: string, to: BoardValue) => void;
  newContractor: (kind?: ContractorKind) => void;
  regdocs: () => void;
  /** «Стоимость обслуживания: <контрагент>» из столбца списка (доработки 10.12.2026, блок 1, пункт 1). */
  setRate: (contractorId: string) => void;
  card: CardActions;
  dialogs: ReactNode;
} {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const finRefresh = useFinanceRefresh();
  const { access, editor, employeeId } = useShell();
  const rights = {
    createCp: access.can('createCp'),
    assign: access.can('assign'),
    cpArchive: access.can('cpArchive'),
    cpBulk: access.can('cpBulk'),
  };
  const people = rights.assign || rights.createCp;
  const pagesOn = access.feature('cppage') && access.can('cpPage');
  const service = useServiceActions({ onRegular: (id) => openContractorCard({ id }, 'pick') });
  const seat = useSeatGuard();
  const fee = useFeeDialogs();
  const feeRights = {
    fee: access.feature('fee') && access.can('fee'),
    tariff: access.can('tariff'),
  };
  const oneOffOn = access.can('projects') && access.feature('finops');
  const projectOn = access.can('projects') && access.feature('projects');
  const projectActions = useProjectActions();
  // Область группы «Проекты»: «Свои» — только контрагенты, за которых отвечает сам сотрудник.
  const projAll = !editor || scopeOf(editor.subject, 'projects') === 'all';
  const pages = useEnablePages();
  const [edit, setEdit] = useState<DialogSlot<EditSlot> | null>(null);
  const since = useSinceNext();
  const [bases, setBases] = useState<DialogSlot<BaseChanges> | null>(null);
  const [resp, setResp] = useState<DialogSlot<RespTargets> | null>(null);
  const [params, setParams] = useState<DialogSlot<{
    rows: { id: string; name: string }[];
    done: () => void;
  }> | null>(null);
  const [fillSlot, setFill] = useState<DialogSlot<FillSlot> | null>(null);
  const [receipt, setReceipt] = useState<DialogSlot<string> | null>(null);
  const [refund, setRefund] = useState<DialogSlot<string> | null>(null);
  const moneyRefresh = useMoneyRefresh();
  const [remove, setRemove] = useState<{ id: string; name: string } | null>(null);
  const [move, setMove] = useState<{
    id: string;
    name: string;
    from: string;
    to: BoardValue;
  } | null>(null);
  const client = useQueryClient();
  const [create, setCreate] = useState<DialogSlot<NewContractorSlot> | null>(null);
  const [regdocs, setRegdocs] = useState<DialogSlot<ReregPrefill | null> | null>(null);
  const [oneOff, setOneOff] = useState<DialogSlot<{ id: string; name: string }> | null>(null);

  // «Перерегистрация (новый ИНН)»: форма заполняется по свежей карточке; место в пакете у пары одно.
  const reregister = (id: string) =>
    client
      .fetchQuery({ ...contractorQuery(id), staleTime: 0 })
      .then((old) => setCreate(openSlot<NewContractorSlot>({ kind: old.kind, rereg: { old } })))
      .catch((e: unknown) =>
        toast(errorText(e instanceof ApiFailure ? e.error : { code: 'unknown', message: '' }), {
          icon: 'alert',
          bad: true,
        }),
      );

  const removeNow = async (c: { id: string; name: string }) => {
    const res = await callApi(() => api.api.contractors[':id'].$delete({ param: { id: c.id } }));
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    closeContractorCard();
    toast(t('cp.delete.done'), { icon: 'trash' });
  };

  const menu = (
    c: MenuContractor & { name: string; responsibleId: string | null },
    serviceEntries: readonly ActionEntry[],
    card: boolean,
    feeOf: FeeMenuContractor | null,
    money: { taxOwed?: number | null; advance?: number | null },
  ) =>
    contractorMenuEntries({
      c,
      rights,
      t,
      card,
      service: serviceEntries,
      fee: feeOf
        ? feeMenuEntries({
            c: feeOf,
            rights: feeRights,
            t,
            run: { accept: () => fee.accept(c.id), remind: () => fee.remind(c.id) },
          })
        : [],
      taxIn: archivedReceiptEntries(t, money.taxOwed, () => setReceipt(openSlot(c.id))),
      refund: feeRefundEntries({
        advance: money.advance,
        rights: feeRights,
        t,
        run: () => setRefund(openSlot(c.id)),
      }),
      projects: [
        ...oneOffMenuEntries({
          on: oneOffOn,
          inScope: projAll || c.responsibleId === employeeId,
          t,
          run: () => setOneOff(openSlot({ id: c.id, name: c.name })),
        }),
        ...newProjectMenuEntries({
          on: projectOn,
          inScope: projAll || c.responsibleId === employeeId,
          t,
          run: () => projectActions.newProject({ id: c.id, name: c.name }),
        }),
      ],
      run: {
        open: () => openContractorCard({ id: c.id }),
        edit: () => setEdit(openSlot<EditSlot>({ id: c.id, plan: undefined })),
        responsible: () =>
          setResp(
            openSlot({ targets: [{ id: c.id, name: c.name, responsibleId: c.responsibleId }] }),
          ),
        pick: () => openContractorCard({ id: c.id }, 'pick'),
        remove: () => setRemove({ id: c.id, name: c.name }),
        rereg: () => void reregister(c.id),
      },
    });

  /**
   * «Возобновить обслуживание» говорит о текущей ставке (прототип `curTariff`): у строки списка без действующей
   * ставки — ближайшая будущая, её окно не называет.
   */
  const currentTariff = (r: ContractorRow) =>
    r.tariff && r.tariff.from <= bishkekDate(new Date()).slice(0, 7) ? r.tariff : null;

  const actions = (r: ContractorRow) => {
    const entries = menu(
      { ...menuContractorOf(r), name: r.name, responsibleId: r.responsible?.id ?? null },
      service.actions(
        { id: r.id, name: r.name, regimeCode: r.regimeCode, tariff: currentTariff(r) },
        rowService(r),
      ),
      false,
      {
        archived: r.serviceStatus === 'archived',
        feeDebt: r.feeDebt,
        charged: r.feeCharged ?? false,
      },
      { taxOwed: r.taxOwed, advance: r.feeAdvance },
    );
    // «Открыть карточку» строки — со строкой: карточка сразу показывает название и ИНН.
    return entries.map((e) =>
      !('separator' in e) && e.id === 'open' ? { ...e, run: () => openContractorCard(r) } : e,
    );
  };

  const card: CardActions = {
    actions: (c, s, f, taxOwed) =>
      menu(
        {
          id: c.id,
          name: c.name,
          responsibleId: c.responsible?.id ?? null,
          archived: c.serviceStatus === 'archived',
          oneoff: c.kind === 'oneoff',
          hasReports: c.hasReports,
          reregistered: c.reregistered,
        },
        s ? service.actions(serviceOf(c), s) : [],
        true,
        feeOfCard(c, f),
        { taxOwed, advance: f?.canRefund ? f.advance : null },
      ),
    serviceActions: (c, s) => service.actions(serviceOf(c), s),
    onResponsible: people
      ? (c) =>
          setResp(
            openSlot({
              targets: [{ id: c.id, name: c.name, responsibleId: c.responsible?.id ?? null }],
            }),
          )
      : null,
    onEdit: rights.createCp ? (c, plan) => setEdit(openSlot({ id: c.id, plan })) : null,
    onCancelPause: access.can('rollback')
      ? (c, s) => {
          const entry = service
            .actions(serviceOf(c), s)
            .find((e) => !('separator' in e) && e.id === 'cancelPause');
          if (entry && !('separator' in entry)) entry.run?.();
        }
      : null,
  };

  const drop = (r: ContractorRow, key: string, to: BoardValue) => {
    // Действующие сотрудники известны, если их уже запрашивала форма или окно ответственного.
    const known = client.getQueryData(formOptionsQuery.queryKey)?.employees;
    const m = contractorMove(
      r,
      rights,
      key,
      to.key,
      known?.map((e) => e.id),
    );
    if (m.kind === 'refusal') return void toast(t(m.key), { bad: true });
    if (m.kind === 'none') return;
    setMove({
      id: r.id,
      name: r.name,
      from: r.responsible?.shortName ?? t('cp.board.confirm.none'),
      to,
    });
  };
  const moveNow = async (m: { id: string; to: BoardValue }) => {
    const res = await callApi(() =>
      api.api.contractors.assign.$post({
        json: { ids: [m.id], responsibleEmployeeId: m.to.key },
      }),
    );
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    toast(t('cp.resp.done_one'), { icon: 'user' });
  };

  const bulk: GridBulkAction<ContractorRow>[] = [
    // «Изменить параметры» (доработки 03.12.2026, часть Б, П2; прототип v189): первым, по праву
    // «Массово изменять параметры контрагентов»; у каждого параметра — ещё и своё право.
    ...(rights.cpBulk
      ? [
          {
            id: 'params',
            label: t('cp.bulk.params'),
            icon: 'sliders',
            run: (rows, done) =>
              // Окно с полями открывается, когда сотрудники для «Ответственного» загружены (apps/web,
              // `fetchQuery` до `openSlot`): тот же запрос, что берёт окно.
              void (
                rights.createCp
                  ? client.fetchQuery(formOptionsQuery)
                  : rights.assign
                    ? client.fetchQuery(responsibleOptionsQuery)
                    : Promise.resolve(null)
              )
                .catch(() => null)
                .then(() =>
                  setParams(
                    openSlot({ rows: rows.map((r) => ({ id: r.id, name: r.name })), done }),
                  ),
                ),
          } satisfies GridBulkAction<ContractorRow>,
          // «Заполнить по списку» (доработки 10.12.2026, блок 1, пункт 3; прототип v202): у каждого — своё
          // значение. Окно открывается, когда текущие значения выбранных и коды телефонов загружены.
          {
            id: 'fill',
            label: t('cp.bulk.fill'),
            icon: 'table',
            listOrder: true,
            run: (rows, done) =>
              // Больше, чем окно принимает, — окно с предупреждением, как «Изменить параметры».
              rows.length > CP_FILL_MAX
                ? setFill(
                    openSlot<FillSlot>({
                      rows: [],
                      over: rows.length,
                      codes: [],
                      done,
                    }),
                  )
                : void Promise.all([
                    fillCurrent(rows.map((r) => r.id)),
                    client.fetchQuery(phoneCodesQuery).catch((): PhoneCode[] => []),
                  ]).then(([cur, codes]) => {
                    if (!cur.ok) return toast(errorText(cur.error), { bad: true });
                    setFill(openSlot<FillSlot>({ rows: cur.data.rows, codes: [...codes], done }));
                  }),
          } satisfies GridBulkAction<ContractorRow>,
        ]
      : []),
    ...(people
      ? [
          {
            id: 'responsible',
            label: t('cp.bulk.responsible'),
            icon: 'user',
            run: (rows, done) =>
              setResp(
                openSlot<RespTargets>({
                  targets: rows.map((r) => ({
                    id: r.id,
                    name: r.name,
                    responsibleId: r.responsible?.id ?? null,
                  })),
                  done,
                }),
              ),
          } satisfies GridBulkAction<ContractorRow>,
        ]
      : []),
    ...(pagesOn
      ? [
          {
            id: 'page',
            label: t('cp.bulk.page'),
            icon: 'link',
            run: (rows, done) => {
              // Включена ли уже страница, список не знает: такие пропустит сервер (и скажет сколько).
              pages.open(
                rows.map((r) => ({
                  id: r.id,
                  pageOn: false,
                  archived: r.serviceStatus === 'archived',
                })),
              );
              done();
            },
          } satisfies GridBulkAction<ContractorRow>,
        ]
      : []),
    ...(rights.cpArchive
      ? [
          {
            id: 'archive',
            label: t('cp.bulk.archive'),
            icon: 'archive',
            danger: true,
            run: (rows, done) =>
              service.archive(
                rows.map((r) => ({ id: r.id, name: r.name, oneOff: r.kind === 'oneoff' })),
                done,
              ),
          } satisfies GridBulkAction<ContractorRow>,
        ]
      : []),
  ];

  const dialogs = (
    <>
      {service.dialogs}
      {since.dialogs}
      {seat.node}
      {fee.dialogs}
      {pages.dialog}
      {edit ? (
        <EditContractorDialog
          key={`edit-${edit.n}`}
          contractorId={edit.data.id}
          plan={edit.data.plan}
          open={edit.open}
          onClose={() => setEdit(closeSlot)}
          onBases={(diff) => setBases(openSlot(diff))}
          onSaved={(s) => since.next(s, s.since)}
        />
      ) : null}
      {bases ? (
        <BaseChangesDialog
          key={`bases-${bases.n}`}
          changes={bases.data}
          open={bases.open}
          onClose={() => setBases(closeSlot)}
        />
      ) : null}
      {params ? (
        <BulkParamsDialog
          key={`params-${params.n}`}
          rows={params.data.rows}
          open={params.open}
          onClose={() => setParams(closeSlot)}
          onDone={params.data.done}
        />
      ) : null}
      {fillSlot ? (
        <BulkFillDialog
          key={`fill-${fillSlot.n}`}
          rows={fillSlot.data.rows}
          {...(fillSlot.data.over ? { over: fillSlot.data.over } : {})}
          codes={fillSlot.data.codes}
          open={fillSlot.open}
          onClose={() => setFill(closeSlot)}
          onDone={fillSlot.data.done}
        />
      ) : null}
      {resp ? (
        <ResponsibleDialog
          key={`resp-${resp.n}`}
          targets={resp.data.targets}
          open={resp.open}
          onClose={() => setResp(closeSlot)}
          onDone={resp.data.done}
        />
      ) : null}
      <ConfirmDialog
        open={move !== null}
        onClose={() => setMove(null)}
        title={t('cp.board.confirm.title')}
        text={t('cp.board.confirm.text', {
          name: move?.name ?? '',
          from: move?.from ?? '',
          to: move?.to.label ?? '',
        })}
        ok={t('cp.board.confirm.ok')}
        onConfirm={() => move && void moveNow(move)}
      />
      <ConfirmDialog
        open={remove !== null}
        onClose={() => setRemove(null)}
        title={t('cp.delete.title', { name: remove?.name ?? '' })}
        text={t('cp.delete.text')}
        ok={t('cp.delete.ok')}
        danger
        onConfirm={() => remove && void removeNow(remove)}
      />
      {create ? (
        <NewContractorDialog
          key={`new-${create.n}`}
          open={create.open}
          kind={create.data.kind}
          pre={create.data.pre}
          rereg={create.data.rereg}
          onRegdocs={(state) => {
            const { rereg } = create.data;
            setCreate(closeSlot);
            if (rereg) setRegdocs(openSlot<ReregPrefill | null>({ old: rereg.old, state }));
          }}
          onClose={() => setCreate(closeSlot)}
          onCreated={(c) =>
            openContractorCard({ id: c.id }, c.rereg && c.kind === 'regular' ? 'pick' : undefined)
          }
          onUnarchived={(c) => openContractorCard({ id: c.id })}
        />
      ) : null}
      {receipt ? (
        <ReceiptDialog
          key={`receipt-${receipt.n}`}
          contractorId={receipt.data}
          preset={null}
          filesOn={access.feature('files')}
          canUpload={access.feature('files') && access.can('filesUpload')}
          open={receipt.open}
          onClose={() => setReceipt(closeSlot)}
          onDone={moneyRefresh}
        />
      ) : null}
      {refund ? (
        <FeeRefundDialog
          key={`refund-${refund.n}`}
          contractorId={refund.data}
          open={refund.open}
          onClose={() => setRefund(closeSlot)}
        />
      ) : null}
      {projectActions.dialogs}
      {oneOff ? (
        <ServiceDialog
          key={`one-off-${oneOff.n}`}
          contractor={oneOff.data}
          edit={null}
          open={oneOff.open}
          onClose={() => setOneOff(closeSlot)}
          onDone={() => {
            refresh();
            finRefresh();
          }}
        />
      ) : null}
      {regdocs ? (
        <RegdocsDialog
          key={`regdocs-${regdocs.n}`}
          open={regdocs.open}
          onClose={() => setRegdocs(closeSlot)}
          onFill={(pre) => {
            setRegdocs(closeSlot);
            const rereg = regdocs.data;
            setCreate(
              openSlot<NewContractorSlot>({
                kind: rereg?.old.kind ?? 'regular',
                pre,
                ...(rereg ? { rereg } : {}),
              }),
            );
          }}
          onOpen={(id) => {
            setRegdocs(closeSlot);
            openContractorCard({ id });
          }}
        />
      ) : null}
    </>
  );

  return {
    actions,
    bulk: bulk.length ? bulk : undefined,
    drop,
    // Пакет заполнен — вместо формы окно «В пакете нет свободных мест» (прототип v152: addCpDlg → seatOk).
    newContractor: (kind: ContractorKind = 'regular') =>
      void seat.ask().then((ok) => ok && setCreate(openSlot<NewContractorSlot>({ kind }))),
    regdocs: () =>
      void seat.ask().then((ok) => ok && setRegdocs(openSlot<ReregPrefill | null>(null))),
    setRate: fee.rate,
    card,
    dialogs,
  };
}

/**
 * Карточка контрагента для всего сайта (прототип `openCp`): одна в оболочке, открывается
 * `openContractorCard` из списка, «Показателей контрагентов», карточек отчёта и задачи. Без права
 * «Просматривать контрагентов» её нет — и ссылки на неё не показываются.
 */
export function ContractorCardHost() {
  const { access } = useShell();
  if (!access.can('cpView')) return null;
  return <CardHost />;
}

function CardHost() {
  const request = useContractorCardRequest();
  const cps = useContractorActions();
  return (
    <>
      {request ? (
        <ContractorCardWindow
          key={`cp-card-${request.n}`}
          id={request.id}
          initial={request.row}
          tab={request.tab}
          open={request.open}
          onClose={closeContractorCard}
          {...cps.card}
        />
      ) : null}
      {cps.dialogs}
    </>
  );
}
